/**
 * Writes practice questions for a unit through the configured provider.
 *
 * Shared by the Practice route (on request) and the chat route (the automatic
 * first bank once a unit is under way). Runs are tracked in Convex so the
 * Practice screen can follow them and only one runs per unit at a time.
 */

import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { api } from "../../convex/_generated/api.js"
import type { Id } from "../../convex/_generated/dataModel.js"
import { resolveAiTaskSelection } from "../ai-model-settings.ts"
import { quizPayload, type QuizBlock } from "../interactive-blocks.ts"
import {
  bankBatchSize,
  buildQuestionBankPrompt,
  createQuestionCollector,
  DEFAULT_BANK_BATCH,
  parseQuestionBank,
  parseRecaps,
  questionBankSchema,
  questionKey,
  type ConceptRecap,
  type ParsedQuestionBank,
} from "../practice.ts"
import { createBankArrayReader } from "../question-stream.ts"
import { loadSavedAiModelSettings } from "./ai-model-settings.ts"
import { CardChatError, type CardChatEvent } from "./card-chat.ts"
import { serverConvexClient } from "./convex.ts"
import {
  runProviderTextTurn,
  type ProviderTextTurnOptions,
} from "./providers/run-text-turn.ts"

/** Longest a single provider turn may take. */
const GENERATION_TIMEOUT_MS = 540_000

/** Returns a short learner-facing reason for a failed run. */
function failureMessage(error: unknown): string {
  if (error instanceof CardChatError && error.reason === "spend-limit") return error.message
  const message = error instanceof Error ? error.message : ""
  if (/usage limit|rate limit|quota/i.test(message))
    return "Your AI subscription's usage limit was reached. Try again later."
  if (/timed? ?out/i.test(message)) return "Writing questions took too long. Try again."
  if (/no JSON|questions list|JSON/i.test(message))
    return "The questions came back in the wrong format. Try again."
  return "Questions could not be written. Try again."
}

/** A concept name as the database matches it, to pair a question with its recap. */
function conceptName(name: string): string {
  return name.replace(/\s+/g, " ").trim().slice(0, 120)
}

/**
 * Saves a run's questions while the reply is still being written, so Practice
 * can use them before the turn ends. Only one write is in flight; questions
 * completed meanwhile go together in the next. Each write takes the recaps of
 * its questions' concepts, which the reply holds before its questions, so a run
 * that fails part way has a recap for what it kept. A failed write stops early
 * saving and keeps its questions for the save at the end, so it never fails a
 * run.
 * @param persist Writes questions and recaps to the run, throwing when they were
 * not saved.
 */
function createEarlySaver(
  persist: (questions: QuizBlock[], recaps: ConceptRecap[]) => Promise<unknown>
) {
  const read = createBankArrayReader()
  const readRecaps = createBankArrayReader("recaps")
  const collector = createQuestionCollector()
  const rawRecaps: unknown[] = []
  const waiting: QuizBlock[] = []
  /** Writes a batch with the recaps its concepts have. */
  const save = (batch: QuizBlock[]) => {
    const concepts = new Set(batch.map((question) => conceptName(question.concept)))
    return persist(
      batch,
      parseRecaps(rawRecaps).filter((recap) => concepts.has(conceptName(recap.concept)))
    )
  }
  const saved = new Set<string>()
  let writing: Promise<void> | undefined
  let stopped = false

  /** Writes everything waiting, one batch after another. */
  async function write(): Promise<void> {
    while (!stopped && waiting.length) {
      const batch = waiting.splice(0)
      try {
        await save(batch)
        for (const question of batch) saved.add(questionKey(question))
      } catch (error) {
        stopped = true
        waiting.unshift(...batch)
        console.warn("Practice questions could not be saved early", {
          message: error instanceof Error ? error.message : "Unknown error",
        })
      }
    }
    writing = undefined
  }

  return {
    /** Takes one turn event; reply text may complete questions. */
    onEvent(event: CardChatEvent): void {
      if (event.type !== "text-delta") return
      rawRecaps.push(...readRecaps(event.delta))
      for (const raw of read(event.delta)) {
        const question = collector.add(raw)
        if (question) waiting.push(question)
      }
      if (!stopped && waiting.length) writing ??= write()
    },
    /** Valid questions the streamed reply has completed so far. */
    count: (): number => collector.accepted(),
    /** Waits for the write in flight. */
    async settle(): Promise<void> {
      await writing
    },
    /** Whether this question has already been saved. */
    has: (question: QuizBlock): boolean => saved.has(questionKey(question)),
    /** After a failed turn, saves what was completed but not yet written. Never throws. */
    async rescue(): Promise<void> {
      await writing
      if (waiting.length) await save(waiting.splice(0)).catch(() => undefined)
    },
  }
}

/** Stand-ins for Convex and the provider turn, for tests. */
export type QuestionBankOptions = {
  client?: Pick<ReturnType<typeof serverConvexClient>, "query" | "mutation">
  turn?: ProviderTextTurnOptions
  /** Shortens the turn's deadline. */
  timeoutMs?: number
}

/**
 * Validates a finished reply, throwing when it gives nothing to save: no
 * readable JSON, or no valid question.
 */
function readBank(reply: Parameters<typeof parseQuestionBank>[0]): ParsedQuestionBank {
  const bank = parseQuestionBank(reply)
  // Say whether the reply was empty or every question failed validation, so
  // the server log tells a model shortcut apart from a parser mismatch.
  if (!bank.questions.length)
    throw new Error(
      bank.rejected
        ? `No valid questions in JSON: all ${bank.rejected} failed validation`
        : "No valid questions in JSON: the reply held none"
    )
  return bank
}

/**
 * Writes one batch of practice questions and concept recaps for a unit and
 * saves the valid ones: each question, with its concept's recap, as soon as the
 * streamed reply completes it, then the rest from the finished reply. Providers that
 * send no reply text while working save everything at the end. Claude Code
 * writes without a reply schema so that its text streams; if that reply
 * finishes but can't be read, it is asked once more, with the schema, for the
 * questions still missing. A turn that fails is never repeated. Never throws:
 * failures are recorded on the run with a learner-facing message, and
 * questions saved before a failure stay.
 * @param unitId Unit whose material the questions cover.
 * @param generationId Run started by `practice.startGeneration`.
 * @param count Questions to request.
 * @param options Test seams.
 */
export async function runQuestionBank(
  unitId: Id<"units">,
  generationId: Id<"questionGenerations">,
  count: number,
  options: QuestionBankOptions = {}
): Promise<void> {
  const client = (options.client ?? serverConvexClient()) as ReturnType<typeof serverConvexClient>
  const early = createEarlySaver((questions, recaps) =>
    client.mutation(api.practice.saveGeneratedQuestions, {
      generationId,
      rejectedCount: 0,
      recaps,
      questions: questions.map(quizPayload),
    })
  )
  const directory = await mkdtemp(join(tmpdir(), "blitz-practice-"))
  try {
    const context = await client.query(api.practice.generationContext, { unitId })
    if (!context) throw new Error("Unit not found")
    if (!context.sources.length) throw new Error("This unit has no readable material yet")
    const settings = await loadSavedAiModelSettings(client)
    const selection = resolveAiTaskSelection(settings, "cardGeneration", {
      providerEnvironmentFallback: process.env.BLITZ_REPLY_PROVIDER,
      modelEnvironmentFallback: process.env.BLITZ_CODEX_MODEL,
      effortEnvironmentFallback: process.env.BLITZ_CODEX_EFFORT,
    })
    const claude = selection.providerId === "claude-code"
    // One deadline for the run, kept inside the lease `practice.ts` gives it.
    const deadline = Date.now() + (options.timeoutMs ?? GENERATION_TIMEOUT_MS)
    /** Runs one provider turn asking for `wanted` questions, under the background caps. */
    const ask = (
      material: typeof context,
      wanted: number,
      { schema, onEvent }: { schema: boolean; onEvent?: (event: CardChatEvent) => void }
    ) =>
      runProviderTextTurn(
        {
          providerId: selection.providerId,
          model: selection.model,
          ...(selection.effort === undefined ? {} : { effort: selection.effort }),
          workspaceDirectory: directory,
          prompt: buildQuestionBankPrompt({ ...material, count: wanted }),
          ephemeral: true,
          webSearchMode: "disabled",
          sandbox: "read-only",
          approvalPolicy: "never",
          timeoutMs: Math.max(1, deadline - Date.now()),
          ...(schema
            ? {
                outputSchema: questionBankSchema(wanted, {
                  fullBatch: selection.providerId === "codex",
                }),
              }
            : {}),
        },
        { ...options.turn, onEvent }
      )
    // Claude Code returns a schema-checked reply through a tool call, whose text
    // does not stream here, so nothing could be saved until the end. Without a
    // schema it writes the JSON as text, as OpenCode and Antigravity do.
    const result = await ask(context, count, { schema: !claude, onEvent: early.onEvent })
    await early.settle()
    let bank: ParsedQuestionBank
    try {
      bank = readBank(result)
    } catch (error) {
      if (!claude) throw error
      await early.rescue()
      const missing = bankBatchSize(count) - early.count()
      console.warn("Practice reply could not be read; asking again with the schema", {
        message: error instanceof Error ? error.message : "Unknown error",
        missing,
      })
      // Nothing missing means only the end of the reply was spoiled.
      if (missing <= 0) bank = { questions: [], recaps: [], rejected: 0 }
      else {
        // Read again, so the prompt lists what this run has already saved.
        const again = await client.query(api.practice.generationContext, { unitId })
        if (!again) throw error
        bank = readBank(await ask(again, missing, { schema: true }))
      }
    }
    const { questions, recaps, rejected } = bank
    await client.mutation(api.practice.saveGeneratedQuestions, {
      generationId,
      rejectedCount: rejected,
      recaps,
      questions: questions.filter((question) => !early.has(question)).map(quizPayload),
    })
    await client.mutation(api.practice.finishGeneration, { generationId })
  } catch (error) {
    // A dropped or timed-out turn keeps every question it had finished writing.
    await early.rescue()
    console.error("Practice questions could not be written", {
      message: error instanceof Error ? error.message : "Unknown error",
    })
    await client
      .mutation(api.practice.finishGeneration, { generationId, error: failureMessage(error) })
      .catch(() => undefined)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

/**
 * Starts a unit's first question bank in the background unless it already
 * has one or a run is under way. Used as soon as a Teach session has its
 * outline, so Practice and Review have material without being asked.
 */
export async function startFirstQuestionBank(unitId: Id<"units">): Promise<void> {
  const { generationId, alreadyRunning } = await serverConvexClient().mutation(
    api.practice.startGeneration,
    { unitId, count: DEFAULT_BANK_BATCH, onlyIfEmpty: true }
  )
  if (!alreadyRunning) void runQuestionBank(unitId, generationId, DEFAULT_BANK_BATCH)
}
