/**
 * Writes a lesson's next section while the learner reads the one before it.
 *
 * It starts once a section has finished, stays one section ahead, and runs on a
 * copy of the lesson's session. So a section nobody ends up reading is thrown
 * away with its copy, and the lesson's own conversation never had it.
 *
 * A finished section waits in the database (`convex/preparedSections.ts`) and
 * Next shows it with no wait (`preparedReply`). When Next comes while the
 * section is still being written, an ordinary turn takes it over: it follows
 * the writing already under way instead of asking the provider again
 * (`claimAhead`). Any other message in the lesson stops the writing.
 *
 * Nothing here is ever shown as a failure. If the next section can't be written
 * ahead, for a usage limit or anything else, Next asks for it as it always did,
 * and says what is wrong if it still is.
 *
 * A restart of Blitz loses only a section still being written. The updater
 * waits for those (`countAfterReply`).
 */

import type { ConvexHttpClient } from "convex/browser"
import type { FunctionReturnType } from "convex/server"

import { api } from "../../../convex/_generated/api.js"
import type { Id } from "../../../convex/_generated/dataModel.js"
import type { AiProviderId } from "../../ai-model-settings.ts"
import { providerThreadFeatures } from "../../provider-thread-features.ts"
import { TEACH_QUICK_REPLIES } from "../../teach.ts"
import { loadSavedAiModelSettings } from "../ai-model-settings.ts"
import {
  CardChatError,
  type CardChatEvent,
  type CardChatResult,
  type CardChatTurnStartedEvent,
} from "../card-chat.ts"
import { chatCodexThread } from "../chat-agent.ts"
import { prepareProjectAgentWorkspace } from "../project-agent.ts"
import { getCodexModelCatalog } from "../providers/codex-models.ts"
import { deleteProviderThread, runProviderTextTurn } from "../providers/run-text-turn.ts"
import {
  chatReplySelection,
  savedChatReplySelection,
  teachTurnSettings,
} from "../teach-turn-settings.ts"
import type { WorkspaceChatRequest } from "../workspace-chat.ts"
import { turnCitations } from "./citations.ts"
import type { createTurnEvents } from "./events.ts"
import { holdPassages, readHeldPassages } from "./held-passages.ts"
import { asksForSection, shownSection, type ShownSection } from "./received.ts"
import { firstPrompt } from "./run.ts"
import { spokenPrompt } from "./settings.ts"
import { loadLessonContext } from "./start.ts"
import { teachTurnPrompt } from "./teach.ts"

/** How long one section may take, as long as an ordinary reply. */
const AHEAD_TIMEOUT_MS = 600_000

/** What the provider is asked for, which must match for a turn to take the writing over. */
type Asked = {
  /** The lesson's session, as it was before this turn. */
  sessionId: string | null | undefined
  selection: ReturnType<typeof savedChatReplySelection>
  /** The whole prompt, with its citations. */
  prompt: string
}

/** One section being written ahead. */
type AheadRun = {
  /** The reply it follows. */
  after: Id<"workspaceChatMessages">
  /** Written to be read aloud. */
  spoken: boolean
  abort: AbortController
  /** Set once a turn has asked for it, so it isn't kept for later. Settles with whether that turn followed it. */
  claim?: Promise<boolean>
  /** The provider has answered or failed, so there is nothing left to follow. */
  ended: boolean
  /** Everything the provider has sent, for a turn that takes over part way. */
  events: CardChatEvent[]
  /** The turn that took it over, told of each event as it comes. */
  listener?: (event: CardChatEvent) => void
  /** What was asked and the reply on its way, once the runtime has taken the turn; undefined if it never did. */
  accepted: Promise<{ asked: Asked; result: Promise<CardChatResult> } | undefined>
  /** Settles once it has been kept, thrown away or handed over. */
  done: Promise<void>
}

const RUNS_KEY = Symbol.for("blitz.sections-ahead")
type GlobalWithRuns = typeof globalThis & { [RUNS_KEY]?: Map<string, AheadRun> }

/** Returns the sections being written in this process, by chat, across hot reloads. */
function runs(): Map<string, AheadRun> {
  const target = globalThis as GlobalWithRuns
  return (target[RUNS_KEY] ??= new Map())
}

/** Says why a section wasn't written ahead, which only the server log is told. */
function logFailure(error: unknown): void {
  console.warn("The next section could not be written ahead", {
    reason: error instanceof CardChatError ? error.reason : "unknown",
    message: error instanceof Error ? error.message : "Unknown error",
  })
}

/** What to write a section from; see `preparedSections.due`. */
type DueSection = NonNullable<FunctionReturnType<typeof api.preparedSections.due>>

/**
 * Asks the provider for the section that is due, and keeps the reply unless a
 * turn has taken it over by then.
 *
 * @param run - Told about the writing as it goes.
 * @param accept - Called when the runtime has taken the turn, or with nothing if it never did.
 */
async function writeSection(
  client: ConvexHttpClient,
  chatId: Id<"workspaceChats">,
  due: DueSection,
  run: AheadRun,
  accept: (writing?: { asked: Asked; result: Promise<CardChatResult> }) => void
): Promise<void> {
  const { teach, precheck } = await loadLessonContext(client, chatId, TEACH_QUICK_REPLIES.next)
  if (!teach?.turnInstruction) return
  const { sessionId } = due.basis
  const held = due.restate ? new Set<string>() : readHeldPassages(sessionId)
  const citations = await turnCitations(client, {
    reply: { chatId },
    teach,
    held,
    projectIds: [],
    searches: [],
    opensFiles: false,
  })
  const prompt = firstPrompt({
    plan: {
      prompt: teachTurnPrompt(teach, {
        message: teach.turnInstruction,
        includeContext: due.restate,
        ...(due.restate ? { afterCompaction: true } : {}),
        history: [],
        ...(precheck ? { precheckContext: precheck } : {}),
      }),
      restated: due.restate,
    },
    citations,
    rules: undefined,
  })
  const providerId = due.providerId as AiProviderId
  const selection = savedChatReplySelection(
    chatReplySelection(await loadSavedAiModelSettings(client)),
    due
  )
  const workspaceDirectory = (await prepareProjectAgentWorkspace(due.projectId)).projectDirectory
  const codexModelCatalog =
    providerId === "codex"
      ? await getCodexModelCatalog({ requestTimeoutMs: 5_000 }).catch(() => undefined)
      : undefined
  run.abort.signal.throwIfAborted()

  let started: CardChatTurnStartedEvent | undefined
  /** Something went on in the turn that only a turn the learner is watching can deal with. */
  let unusual = false
  /** Whether the copied session is somebody else's now, so it isn't deleted here. */
  let kept = false
  /** The copied session, which can be there before its turn starts, or after the writing was stopped. */
  let copy: string | undefined
  /** The writing came to nothing, so its session goes too. */
  let dropped = false
  /** Deletes the copied session. */
  const drop = (threadId: string): Promise<void> => deleteProviderThread({ providerId, workspaceDirectory, threadId })
  const result = runProviderTextTurn(
    {
      providerId,
      workspaceDirectory,
      prompt: run.spoken ? spokenPrompt(prompt, true, undefined) : prompt,
      model: selection.model,
      effort: selection.effort,
      ...teachTurnSettings(providerId, workspaceDirectory),
      fork: {
        threadId: sessionId,
        throughTurnId: due.throughTurnId,
        onCopied: (threadId) => {
          copy = threadId
          if (dropped) void drop(threadId)
        },
      },
      readContextUsage: true,
      // As for the lesson's own turns.
      separateNotes: !run.spoken,
      signal: run.abort.signal,
      timeoutMs: AHEAD_TIMEOUT_MS,
    },
    {
      // The same thread settings as the lesson's own turns, which carry on in this session.
      ...(providerId === "codex"
        ? {
            codex: {
              thread: chatCodexThread("ask"),
              // Nobody is there to answer a question.
              onToolCall: async () => ({ text: JSON.stringify({ accepted: false }), success: true }),
            },
          }
        : {}),
      ...(codexModelCatalog ? { codexModelCatalog } : {}),
      onEvent: (event) => {
        run.events.push(event)
        run.listener?.(event)
        if (event.type === "notice" || event.type === "compacted") unusual = true
        if (event.type !== "turn-started" || started) return
        started = event
        // Later, as an event can come before the call that starts the turn has returned.
        queueMicrotask(() => accept({ asked: { sessionId, selection, prompt }, result }))
      },
    }
  )
  try {
    const reply = await result
    run.ended = true
    if (run.claim || unusual) return
    kept = await client.mutation(api.preparedSections.save, {
      chatId,
      sectionId: due.sectionId,
      after: due.after,
      basis: due.basis,
      content: reply.text,
      ...(reply.thought ? { thought: reply.thought } : {}),
      citations: citations.passages,
      ...(reply.durationMs === undefined ? {} : { durationMs: reply.durationMs }),
      ...(run.spoken ? { spoken: true } : {}),
      providerId,
      providerSessionId: reply.threadId,
      providerTurnId: reply.turnId,
      ...(started?.copiedTurns ? { copiedTurns: [...started.copiedTurns] } : {}),
      ...(reply.contextUsage
        ? { contextUsage: { ...reply.contextUsage, updatedAt: Date.now() } }
        : {}),
      restated: due.restate,
      updateDelivered: Boolean(teach.update),
    })
    if (kept)
      holdPassages(reply.threadId, [
        ...held,
        ...(due.restate ? citations.material : []),
        ...citations.ids,
      ])
  } finally {
    run.ended = true
    // A turn that follows it, even just after the last word, carries on in its session.
    // One that never started can't be followed, and a turn may be waiting to hear so:
    // it is told before the copy is deleted, which can take a while.
    if (!started) accept()
    const followed = started ? await run.claim : false
    if (!kept && !followed) {
      dropped = true
      if (copy) await drop(copy)
    }
  }
}

/**
 * Writes a lesson's next section, if it is due one. Call it once a section is
 * in the lesson and its session is free, without waiting for it.
 *
 * @param spoken - Whether the learner is in a voice lesson, whose sections are
 *   written to be read aloud.
 * @returns Once the section has been kept, or won't be. Never throws.
 */
export async function writeAhead(
  client: ConvexHttpClient,
  chatId: Id<"workspaceChats">,
  spoken: boolean
): Promise<void> {
  try {
    const due = await client.query(api.preparedSections.due, { chatId })
    // Two tabs can both have asked, and one section is enough.
    if (!due || runs().get(chatId)?.after === due.after) return
    runs().get(chatId)?.abort.abort()
    let accept: (writing?: Awaited<AheadRun["accepted"]>) => void = () => {}
    let finish: () => void = () => {}
    const run: AheadRun = {
      after: due.after,
      spoken,
      abort: new AbortController(),
      ended: false,
      events: [],
      accepted: new Promise((resolve) => (accept = resolve)),
      done: new Promise((resolve) => (finish = resolve)),
    }
    runs().set(chatId, run)
    try {
      await writeSection(client, chatId, due, run, accept)
    } catch (error) {
      // Stopping it because the lesson went elsewhere isn't worth a line.
      if (!run.abort.signal.aborted) throw error
    } finally {
      run.ended = true
      accept()
      if (runs().get(chatId) === run) runs().delete(chatId)
      finish()
    }
  } catch (error) {
    logFailure(error)
  }
}

/** A section being written that a turn may take over. */
export type ClaimedSection = {
  /**
   * Takes the writing over in place of the turn's first attempt, if it is what
   * the turn would have asked for. What has been written so far is replayed to
   * `events`, then the rest as it comes.
   *
   * @param asked - What the turn is about to ask the provider.
   * @returns The reply on its way; undefined when the turn has to ask for itself.
   */
  follow: (
    asked: Asked,
    events: Pick<ReturnType<typeof createTurnEvents>, "startAttempt" | "onEvent">,
    signal: AbortSignal
  ) => Promise<{ result: Promise<CardChatResult> } | undefined>
  /** Stops the writing, unless the turn followed it. */
  release: () => void
}

/**
 * Looks for a section being written that this message asks for. A message that
 * takes the lesson anywhere else stops the writing.
 *
 * Next can come in the moment between the last word and the section being kept,
 * so this waits for that, after which `preparedReply` finds it.
 *
 * @returns The section, for the turn to `follow` or `release`; undefined when
 *   none is being written, or it isn't what was asked for.
 */
export async function claimAhead(input: WorkspaceChatRequest): Promise<ClaimedSection | undefined> {
  const run = input.chatId && runs().get(input.chatId)
  // A message from a tab the lesson has moved past is refused, so it changes nothing.
  if (!run || (input.after && input.after !== run.after)) return undefined
  const wanted =
    asksForSection(input) &&
    input.message.trim().toLowerCase() === TEACH_QUICK_REPLIES.next.toLowerCase() &&
    (!run.spoken || input.spoken === true)
  if (run.ended && wanted) {
    await run.done
    return undefined
  }
  // The first press has it, and one is enough.
  if (run.claim) return undefined
  if (!wanted) {
    run.abort.abort()
    return undefined
  }
  let settle: (followed: boolean) => void = () => {}
  run.claim = new Promise((resolve) => (settle = resolve))
  /** Stops the writing, unless a turn follows it. */
  const release = (): void => {
    if (run.listener) return
    run.abort.abort()
    settle(false)
  }
  return {
    async follow(asked, events, signal) {
      /** Resolves with nothing when the learner stops the turn first. */
      const stopped = new Promise<undefined>((resolve) => {
        if (signal.aborted) resolve(undefined)
        else signal.addEventListener("abort", () => resolve(undefined), { once: true })
      })
      const writing = await Promise.race([run.accepted, stopped])
      if (!writing || signal.aborted || JSON.stringify(writing.asked) !== JSON.stringify(asked)) {
        release()
        return undefined
      }
      events.startAttempt({ writtenAhead: true })
      for (const event of run.events) events.onEvent(event)
      run.listener = events.onEvent
      settle(true)
      signal.addEventListener("abort", () => run.abort.abort(signal.reason), { once: true })
      return { result: writing.result }
    },
    release,
  }
}

/** How full a reply left its lesson's session, and whether it can be compacted. */
export type PreparedSession = {
  usage: CardChatResult["contextUsage"]
  canCompact: boolean
  /** Whether the reply was sent the unit's material again. */
  restatedLastTurn: boolean
}

/**
 * Shows the next section when it has been written already.
 * @returns The new reply; null when the tutor should answer.
 */
export async function preparedReply(
  client: ConvexHttpClient,
  input: WorkspaceChatRequest
): Promise<(ShownSection & { session: PreparedSession }) | null> {
  const { chatId } = input
  if (!chatId || !asksForSection(input)) return null
  const reply = await client.mutation(api.preparedSections.take, {
    chatId,
    clientMessageId: input.clientMessageId,
    message: input.message,
    ...(input.after ? { after: input.after } : {}),
    spoken: input.spoken === true,
  })
  if (!reply) return null
  return {
    ...shownSection(chatId, reply),
    session: {
      usage: reply.contextUsage ?? undefined,
      canCompact: providerThreadFeatures(reply.providerId).compact,
      restatedLastTurn: reply.restated,
    },
  }
}
