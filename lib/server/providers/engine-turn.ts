/**
 * Runs one bounded Codex, Claude Code, OpenCode or Antigravity turn through agent-engines
 * and reports it in Blitz's card-chat event and result shapes.
 *
 * The library owns the runtime mechanics: starting or resuming the thread,
 * streaming, approvals, interrupts, and process lifetime. This adapter owns
 * Blitz's turn policy around it: the wall-clock deadline, caller cancellation,
 * output bounds, which text counts as the reply and which as thought, how
 * failures map to recovery copy, and that the engine is closed on every exit
 * unless the caller keeps a healthy thread open for its next turn.
 *
 * Around the turn itself it can also fork the thread from a saved one (a
 * branched or edited chat), compact the context before the turn, rewind the
 * latest turn so a reply is redone in place, and read how full the context is
 * once the turn ends. Refusals, denied tools, and safety checks are forwarded
 * as notices; every other runtime notice is logged on the server only.
 */

import { randomUUID } from "node:crypto"
import { isAbsolute } from "node:path"
import {
  RuntimeAuthError,
  RuntimeCompatibilityError,
  RuntimeModelSubstitutionError,
  RuntimeModelUnavailableError,
  type AgentEvent,
  type AgentRequest,
  type ApprovalRequest,
  type Engine,
  type Thread,
  type ThreadOptions,
  type Turn,
  type TurnError,
  type TurnInput,
  type TurnLimits,
  type TurnOptions,
  type TurnResult,
} from "agent-engines"

import {
  CardChatError,
  DEFAULT_CARD_CHAT_TIMEOUT_MS,
  MAX_CARD_CHAT_STREAM_TEXT_LENGTH,
  type CardChatEvent,
  type CardChatResult,
  type CopiedTurn,
} from "../card-chat.ts"
import { PLAN_STOPPED_MESSAGE, refuseAgentRequest } from "../agent-request.ts"
import {
  normalizeContextUsage,
  shouldCompactAfterReply,
  type TurnContextUsage,
} from "../../context-usage.ts"
import { formatUsd } from "../../spending-limits.ts"
import { shownTurnNotice } from "../../turn-notices.ts"
import type { AcpProviderId } from "./acp-providers.ts"
import type { EngineProviderId } from "./engines.ts"
import { createNoteHold } from "./working-notes.ts"

/** How long cleanup waits for an interrupt or engine shutdown before moving on. */
const CLEANUP_TIMEOUT_MS = 1_000

/** How long reading context usage may take before the turn completes without it. */
const CONTEXT_USAGE_TIMEOUT_MS = 2_000

/** How long matching a copied thread's turns to the original's may hold up the turn. */
const COPIED_TURNS_TIMEOUT_MS = 3_000

/** Longest runtime notice text written to the server log. */
const MAX_LOGGED_NOTICE_LENGTH = 300

/**
 * Plan reviews one Codex turn may go through: a first plan and revisions
 * after the learner sends it back with a note.
 */
const MAX_PLAN_ROUNDS = 4

/** What Codex is told once the learner approves its plan. */
const PLAN_APPROVED_PROMPT =
  "The learner approved the plan. Carry it out now, exactly as proposed."

/** Blitz providers whose turns run on an agent-engines engine. */
export type TurnProviderId = EngineProviderId | AcpProviderId

/** Events that are the runtime's own output for a turn, confirming a resumed session. */
const CONFIRMING_EVENTS: ReadonlySet<AgentEvent["type"]> = new Set([
  "text.delta",
  "text.done",
  "reasoning.delta",
  "reasoning.done",
  "tool.started",
  "tool.progress",
  "tool.completed",
  "file.changed",
  "request",
])

/** One turn to run on a freshly created engine, which this adapter closes. */
export interface EngineTurnRequest {
  /** Blitz provider the engine belongs to; decides which text is the reply. */
  readonly providerId: TurnProviderId
  /** The turn's engine. It is closed when the turn ends, unless `keepOpen` takes it. */
  readonly engine: Engine
  /** Thread settings, applied on start and again on resume. */
  readonly thread: ThreadOptions
  /** Thread already open on `engine` with these settings, used instead of starting or resuming one. */
  readonly openThread?: Thread
  /**
   * Takes over the thread and engine, still open, once the turn has a reply or
   * the learner stopped it. After any other failure both are closed as usual.
   */
  readonly keepOpen?: (thread: Thread) => void
  /** Saved thread to resume; omitted starts a new one. */
  readonly threadId?: string
  /**
   * Saved thread to copy instead of starting or resuming one: the new thread
   * carries the original's conversation through `throughTurnId` (inclusive),
   * or all of it. Takes precedence over `threadId`. A failed copy throws a
   * `transport` error before the turn is accepted, so callers can fall back.
   * `onCopied` is told the new thread's ID as soon as there is one, even if the
   * turn was stopped meanwhile, for a caller that clears up after itself.
   */
  readonly fork?: {
    readonly threadId: string
    readonly throughTurnId?: string
    readonly onCopied?: (threadId: string) => void
  }
  /**
   * Compacts the thread before the turn runs. A compaction that fails is
   * logged and the turn runs anyway, since the runtime may still have room.
   */
  readonly compactFirst?: boolean
  /**
   * Input sent instead of `input` when `compactFirst` compacted the thread,
   * such as a prompt that restates what the compaction summarised away.
   */
  readonly compactedInput?: TurnInput
  /**
   * Drops this turn and every later one before the new turn runs, so the reply
   * is redone in place. Reported with a `rewound` event; a rewind that fails is
   * logged and the turn runs on top of the existing conversation instead.
   */
  readonly rewindBeforeTurnId?: string
  /** Reads how full the context window is after a completed turn. */
  readonly readContextUsage?: boolean
  /**
   * Moves the notes Claude Code and the ACP agents write between tools out of
   * the reply and into the thought, where Codex's already go. The start of the
   * reply then streams a moment later, once it can't be a note.
   */
  readonly separateNotes?: boolean
  /** Prompt text and native images. */
  readonly input: TurnInput
  /** Per-turn model and effort, when they differ from the thread's. */
  readonly turnOptions?: TurnOptions
  /** Caller cancellation signal. */
  readonly signal?: AbortSignal
  /** Wall-clock deadline for the whole turn, thread start included. */
  readonly timeoutMs?: number
  /**
   * Holds back `turn-started` on a resumed thread until the runtime sends
   * something for the turn. ACP agents report a turn as started before they
   * have checked the reloaded session, so a resume they reject would otherwise
   * look like an accepted turn. A resumed turn that fails before any output
   * becomes a `transport` failure with no `turn-started`, which is how the
   * chat knows to replay its history into a new session.
   */
  readonly confirmResume?: boolean
}

/** Callbacks for one engine turn. */
export interface EngineTurnOptions {
  /** Receives turn, text, thought, activity, completion, and error events in order. */
  readonly onEvent?: (event: CardChatEvent) => void
  /**
   * Answers one approval, question, or elicitation by calling its `respond`.
   * Omitted, every request is refused. A handler that throws refuses it too.
   */
  readonly onRequest?: (request: AgentRequest) => Promise<void>
}

/** Returns the text of a turn input, for validation. */
function inputText(input: TurnInput): string {
  return typeof input === "string" ? input : input.text
}

/**
 * Maps a failed turn's classified error to the app's recovery reasons and copy.
 * @param error Classified failure from the runtime.
 * @param limits The thread's own caps, so a `limit` failure can name the one it hit.
 */
export function turnFailure(
  error: TurnError | undefined,
  limits?: TurnLimits
): CardChatError {
  switch (error?.kind) {
    case "limit": {
      // Claude Code reports which cap ended the turn; budget is the usual one.
      const steps = /turn/i.test(error.message) && !/budget/i.test(error.message)
      const which =
        steps && limits?.maxTurns
          ? `Stopped after ${limits.maxTurns} steps, your limit for one task.`
          : limits?.maxBudgetUsd
            ? `Stopped at your ${formatUsd(limits.maxBudgetUsd)} limit for one task.`
            : "Stopped at your spending limit for one task."
      return new CardChatError(
        "spend-limit",
        `${which} Nothing was saved. Raise the limit in Settings, or try again with less material.`,
        error
      )
    }
    case "usage-limit":
      return new CardChatError(
        "usage-limit",
        "You've reached the selected provider's usage limit. Wait for it to reset or choose another provider in Settings.",
        error
      )
    case "rate-limit":
      // Codex reports a model at capacity as a rate limit with its own message.
      return /overload|capacity/i.test(error.message)
        ? new CardChatError(
            "provider-overloaded",
            "The selected model is at capacity. Try again shortly or choose another model in Settings.",
            error
          )
        : new CardChatError(
            "rate-limit",
            "Too many requests to the selected provider. Wait a moment, then try again.",
            error
          )
    case "model":
      return new CardChatError(
        "model-unavailable",
        "The selected model isn't available on your account.",
        error
      )
    case "connection":
      return new CardChatError(
        "transport",
        "The provider stopped before finishing this turn",
        error
      )
    case "context-window":
      return new CardChatError(
        "context-window",
        "This conversation ran out of room for the reply.",
        error
      )
    case "auth":
      return new CardChatError(
        "transport",
        "The selected provider is signed out. Connect it in Settings.",
        error
      )
    default:
      return new CardChatError("turn-failed", "Blitz turn failed", error)
  }
}

/** Maps an error thrown while starting a thread to Blitz's recovery reasons. */
function startFailure(error: unknown): CardChatError {
  if (error instanceof CardChatError) return error
  // The runtime raises the same error for a reasoning level the model doesn't
  // have, and only the message says which. That needs a different level, not
  // another provider.
  if (error instanceof RuntimeModelUnavailableError)
    return new CardChatError(
      / with \S+ effort\b/.test(error.message)
        ? "invalid-input"
        : "model-unavailable",
      error.message,
      error
    )
  if (error instanceof RuntimeModelSubstitutionError)
    return new CardChatError(
      "invalid-input",
      "The provider would answer with a different model than the one selected. Choose another model in Settings.",
      error
    )
  if (error instanceof RuntimeAuthError)
    return new CardChatError(
      "transport",
      "The selected provider is not signed in. Connect it in Settings.",
      error
    )
  if (error instanceof RuntimeCompatibilityError)
    return new CardChatError(
      "transport",
      "The selected provider needs an update before Blitz can use it.",
      error
    )
  return new CardChatError(
    "transport",
    "The selected provider could not start this turn",
    error
  )
}

/** Writes a runtime notice Blitz does not show to the server log, bounded. */
function logNotice(kind: string, message: string): void {
  console.info("Provider notice", {
    kind,
    message: message.replace(/\s+/g, " ").slice(0, MAX_LOGGED_NOTICE_LENGTH),
  })
}

/** Reads a thread's context usage within a short bound; undefined when unknown. */
async function readContextUsage(
  thread: Thread
): Promise<TurnContextUsage | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const usage = await Promise.race([
      thread.contextUsage(),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), CONTEXT_USAGE_TIMEOUT_MS)
      }),
    ])
    return usage ? normalizeContextUsage(usage) : undefined
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Copies a saved thread into a new one, and says so once it exists.
 *
 * @param stopped - Whether the turn has been stopped. It doesn't wait for the
 *   copy to open, so one that opens later is closed here, as nothing else would.
 */
async function copyThread(
  engine: Engine,
  { threadId, throughTurnId, onCopied }: NonNullable<EngineTurnRequest["fork"]>,
  thread: ThreadOptions,
  stopped: () => boolean
): Promise<Thread> {
  const copy = await engine.forkThread(threadId, { ...thread, ...(throughTurnId ? { throughTurnId } : {}) })
  if (stopped()) await bounded(copy.close())
  onCopied?.(copy.id)
  return copy
}

/**
 * Matches the turns of a copied thread to the ones they were copied from. Claude
 * Code gives a copy's turns new IDs, so an ID saved from the original finds
 * nothing in it. The copy ends with the last turn it was made through, so the two
 * are lined up from there back.
 *
 * @returns The IDs that changed. Undefined when none did, or when they can't be
 *   read in time; copying this thread again then fails, and the transcript is replayed.
 */
async function copiedTurnsOf(
  engine: Engine,
  copy: Thread,
  fork: NonNullable<EngineTurnRequest["fork"]>,
  cwd: string
): Promise<readonly CopiedTurn[] | undefined> {
  const { threadId, throughTurnId } = fork
  if (!throughTurnId) return undefined
  /** Reads both threads and pairs their turns. */
  const match = async (): Promise<readonly CopiedTurn[] | undefined> => {
    const copied = (await copy.history()).map(({ id }) => id)
    if (!copied.length || copied.includes(throughTurnId)) return undefined
    const original = (await engine.readThread(threadId, { cwd })).turns.map(({ id }) => id)
    const kept = original.slice(0, original.indexOf(throughTurnId) + 1)
    const length = Math.min(kept.length, copied.length)
    if (!length) return undefined
    const to = copied.slice(-length)
    return kept.slice(-length).map((from, index) => ({ from, to: to[index]! }))
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      match(),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), COPIED_TURNS_TIMEOUT_MS)
      }),
    ])
  } catch (error) {
    console.warn("Provider could not match a copied thread's turns", {
      message: error instanceof Error ? error.message : "Unknown error",
    })
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

/** Resolves after a bounded wait, so cleanup never hangs on a stuck runtime. */
function bounded(operation: Promise<unknown>): Promise<void> {
  return Promise.race([
    operation.then(
      () => undefined,
      () => undefined
    ),
    new Promise<void>((resolve) => setTimeout(resolve, CLEANUP_TIMEOUT_MS)),
  ])
}

/** Whether an operation settles without failing within the cleanup bound. */
function settles(operation: Promise<unknown>): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    operation.then(
      () => true,
      () => false
    ),
    new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), CLEANUP_TIMEOUT_MS)
    }),
  ]).finally(() => clearTimeout(timer))
}

/**
 * Runs one turn and returns its reply.
 *
 * Text from Codex progress notes and reasoning becomes thought; the reply is
 * Codex's answer messages, or everything another agent streamed, less its notes
 * between tools with `separateNotes`. Subagent text stays out of both; subagent
 * tool activity is still reported.
 *
 * @throws CardChatError for invalid input, cancellation, the deadline, a
 *   failed or interrupted turn, a reply over the size bound, or an empty reply.
 */
export async function runEngineTurn(
  request: EngineTurnRequest,
  options: EngineTurnOptions = {}
): Promise<CardChatResult> {
  const { engine } = request
  /** Whether the caller took over the open thread, and with it the engine. */
  let kept = false
  try {
    if (!request.thread.cwd || !isAbsolute(request.thread.cwd))
      throw new CardChatError(
        "invalid-input",
        "Provider workspace must be an absolute path"
      )
    if (request.threadId !== undefined && !request.threadId.trim())
      throw new CardChatError("invalid-input", "threadId must not be empty")
    if (!inputText(request.input).trim())
      throw new CardChatError(
        "invalid-input",
        "Blitz text turn prompt must not be empty"
      )
    const timeoutMs = request.timeoutMs ?? DEFAULT_CARD_CHAT_TIMEOUT_MS
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0)
      throw new CardChatError(
        "invalid-input",
        "Provider timeout must be a positive integer"
      )
    const keepOpen = request.keepOpen
    return await runTurn(
      keepOpen
        ? {
            ...request,
            keepOpen: (thread) => {
              kept = true
              keepOpen(thread)
            },
          }
        : request,
      options,
      timeoutMs
    )
  } finally {
    if (!kept) await bounded(engine.close())
  }
}

/** Runs a validated turn; the caller closes the engine afterwards, unless the thread was kept open. */
async function runTurn(
  request: EngineTurnRequest,
  options: EngineTurnOptions,
  timeoutMs: number
): Promise<CardChatResult> {
  const startedAt = Date.now()
  let thread: Thread | undefined
  let turn: Turn | undefined
  let turnId: string | undefined
  let copiedTurns: readonly CopiedTurn[] | undefined
  /** A turn ID held back until the runtime confirms a resumed session. */
  let pendingTurnId: string | undefined
  const awaitingConfirmation = Boolean(
    request.confirmResume && request.threadId
  )
  let confirmed = !awaitingConfirmation
  let text = ""
  /** Whether a tool has run since the last reply text. */
  let usedTool = false
  let thought = ""
  const answers: string[] = []
  const thoughts: string[] = []
  // Codex says which of its messages are notes, so only the others need telling apart.
  const hold =
    request.separateNotes && request.providerId !== "codex"
      ? createNoteHold()
      : undefined
  /** The latest note, which is the reply if the turn ends on a tool with nothing else said. */
  let lastNote = ""
  // The latest plan proposed in plan mode, and whether it still awaits review.
  let lastPlan: string | undefined
  let pendingPlan: string | undefined
  // Runtime turns this reply took: more than one after a reviewed Codex plan.
  let rounds = 0
  // Whether the runtime asked for an approval during the turn.
  let approvalAsked = false
  let finished = false
  // Whether the turn ended with a reply, so its thread can take another.
  let completed = false
  let cancelReason: CardChatError | undefined
  let rejectCancellation: ((error: CardChatError) => void) | undefined
  const cancellation = new Promise<never>((_, reject) => {
    rejectCancellation = reject
  })
  void cancellation.catch(() => undefined)

  /** Delivers one event, isolating consumer failures from the turn. */
  const emit = (event: CardChatEvent): void => {
    try {
      options.onEvent?.(event)
    } catch {
      // Event consumers cannot corrupt cleanup or completion state.
    }
  }

  /** Fails the turn once and wakes every pending race. */
  const cancel = (error: CardChatError): void => {
    if (finished || cancelReason) return
    cancelReason = error
    rejectCancellation?.(error)
  }

  /** Races one runtime operation against cancellation. */
  const race = <T>(operation: Promise<T>): Promise<T> =>
    Promise.race([operation, cancellation])

  /**
   * Reports the thread and turn IDs once, as soon as either source knows them,
   * or holds them until {@link confirm} when the resume is unconfirmed.
   */
  const started = (id: string): void => {
    if (turnId || !thread || !id) return
    if (!confirmed) {
      pendingTurnId ??= id
      return
    }
    turnId = id
    emit({
      type: "turn-started",
      threadId: thread.id,
      turnId: id,
      ...(copiedTurns ? { copiedTurns } : {}),
    })
  }

  /** Marks a resumed session as working and reports any held-back start. */
  const confirm = (): void => {
    if (confirmed) return
    confirmed = true
    if (pendingTurnId) started(pendingTurnId)
  }

  /** Appends streamed reply or thought text within the output bound. */
  const stream = (delta: string, isThought: boolean): void => {
    if (!thread || !delta) return
    const id = turnId ?? ""
    if (isThought) {
      if (thought.length + delta.length > MAX_CARD_CHAT_STREAM_TEXT_LENGTH)
        return
      thought += delta
      emit({ type: "thought-delta", threadId: thread.id, turnId: id, delta })
      return
    }
    if (text.length + delta.length > MAX_CARD_CHAT_STREAM_TEXT_LENGTH) {
      cancel(
        new CardChatError(
          "transport",
          "Blitz assistant output exceeded the configured limit"
        )
      )
      return
    }
    // Claude writes a note between tools as a message of its own, with nothing to separate it from the last.
    const apart = usedTool && text && !text.endsWith("\n\n") ? `\n\n${delta}` : delta
    usedTool = false
    text += apart
    emit({ type: "text-delta", threadId: thread.id, turnId: id, delta: apart })
  }

  /** Moves the text a tool has just followed into the thought, as a paragraph of its own. */
  const noteBeforeTool = (): void => {
    const note = hold?.toolStarted()
    if (!note) return
    lastNote = note
    thoughts.push(note)
    const gap = thought && !thought.endsWith("\n\n") ? "\n\n" : ""
    stream(`${gap}${note}\n\n`, true)
  }

  /** Puts text still held into the reply, once no tool can follow it. */
  const streamHeld = (): void => stream(hold?.end() ?? "", false)

  /** Routes one engine event into Blitz's event shapes. */
  const handle = (event: AgentEvent): void => {
    // Output for the turn shows the resumed session works; housekeeping
    // updates an agent sends after a reload (its command list) do not.
    if (CONFIRMING_EVENTS.has(event.type)) confirm()
    if (event.type === "notice") {
      // A subagent's denied tool still explains a short reply, so it is kept.
      const notice = shownTurnNotice(event.kind, event.message, event.details)
      if (notice) emit({ type: "notice", notice })
      else logNotice(event.kind, event.message)
      return
    }
    if (event.type === "request") {
      if (event.request.kind === "approval") approvalAsked = true
      const answer = options.onRequest
        ? options.onRequest(event.request)
        : refuseAgentRequest(event.request)
      void answer.catch(() => refuseAgentRequest(event.request))
      return
    }
    if (
      event.type === "tool.started" ||
      event.type === "tool.progress" ||
      event.type === "tool.completed" ||
      event.type === "file.changed"
    ) {
      // Only a start: one that was running can finish in the middle of a sentence.
      if (event.type === "tool.started" && !event.agentId) {
        noteBeforeTool()
        usedTool = true
      }
      emit({
        type: "activity",
        notification: {
          method:
            event.type === "file.changed"
              ? "file/changed"
              : `tool/${event.type.slice(5)}`,
          params: event,
        },
      })
      return
    }
    // Subagent text and thinking are theirs, not this turn's reply or thought.
    if (event.agentId) return
    switch (event.type) {
      case "turn.started":
        started(event.turnId)
        return
      case "text.delta":
        if (event.phase === "commentary") stream(event.delta, true)
        else stream(hold ? hold.push(event.delta) : event.delta, false)
        return
      case "reasoning.delta":
        stream(event.delta, true)
        return
      case "text.done":
        if (!event.text.trim()) return
        if (event.phase === "commentary") thoughts.push(event.text.trim())
        else answers.push(event.text)
        return
      case "reasoning.done":
        if (event.text.trim()) thoughts.push(event.text.trim())
        return
      case "status":
        if (event.status.state === "compacting") emit({ type: "compacting" })
        return
      case "compacted":
        // The runtime compacted by itself mid-turn.
        emit({
          type: "compacted",
          origin: "runtime",
          ...(event.beforeTokens !== undefined
            ? { beforeTokens: event.beforeTokens }
            : {}),
          ...(event.afterTokens !== undefined
            ? { afterTokens: event.afterTokens }
            : {}),
        })
        return
      case "plan.proposal.done":
        if (event.text.trim()) lastPlan = pendingPlan = event.text.trim()
        return
    }
  }

  /**
   * Compacts the opened thread as a turn of its own. Its events stay out of
   * the reply: only the compaction itself is reported. A failed or refused
   * compaction is logged and left for the runtime's own handling.
   */
  const compact = async (opened: Thread): Promise<boolean> => {
    let compacted = false
    try {
      const compaction = opened.compact()
      turn = compaction
      const consumed = (async () => {
        for await (const event of compaction) {
          if (event.type !== "compacted" || event.agentId || compacted) continue
          compacted = true
          emit({
            type: "compacted",
            origin: "requested",
            ...(event.beforeTokens !== undefined
              ? { beforeTokens: event.beforeTokens }
              : {}),
            ...(event.afterTokens !== undefined
              ? { afterTokens: event.afterTokens }
              : {}),
          })
        }
      })()
      const result = await race(compaction.result)
      await race(consumed)
      if (result.status === "completed" && !compacted) {
        compacted = true
        emit({ type: "compacted", origin: "requested" })
      }
      if (result.status !== "completed")
        console.warn("Provider could not compact the thread", {
          status: result.status,
          kind: result.error?.kind ?? "unknown",
        })
      turn = undefined
      return result.status === "completed"
    } catch (error) {
      // A cancelled compaction stays the active turn, so cleanup interrupts it.
      if (cancelReason) throw cancelReason
      turn = undefined
      console.warn("Provider could not compact the thread", {
        message: error instanceof Error ? error.message : "Unknown error",
      })
      return false
    }
  }

  /** Rewinds the opened thread before `turnId`, reporting how many turns went. */
  const rewind = async (opened: Thread, turnId: string): Promise<void> => {
    try {
      const result = await race(opened.rewind(turnId))
      emit({ type: "rewound", droppedTurns: result.droppedTurns })
    } catch (error) {
      if (cancelReason) throw cancelReason
      console.warn("Provider could not rewind the thread", {
        message: error instanceof Error ? error.message : "Unknown error",
      })
    }
  }

  /** Runs one turn on the open thread and waits for it and its events. */
  const runOnce = async (
    input: TurnInput,
    turnOptions?: TurnOptions
  ): Promise<TurnResult> => {
    const running = thread!.run(input, turnOptions)
    turn = running
    rounds += 1
    void running.id.then(started, () => undefined)
    const consumed = (async () => {
      for await (const event of running) handle(event)
    })()
    const result: TurnResult = await race(running.result)
    await race(consumed)
    streamHeld()
    return result
  }

  /**
   * Shows a Codex plan for review the way Claude Code asks for one: as a
   * `plan` approval through `onRequest`, so both providers use one card.
   * Resolves with the learner's decision; a failed or missing handler declines.
   */
  const reviewPlan = (
    plan: string
  ): Promise<{ decision: string; message?: string }> =>
    new Promise((resolve) => {
      const review: ApprovalRequest = {
        kind: "approval",
        id: `plan-${randomUUID()}`,
        action: "plan",
        plan,
        title: "Approve the plan",
        raw: { plan },
        respond: async (decision) => resolve(decision),
      }
      const answer = options.onRequest
        ? options.onRequest(review)
        : refuseAgentRequest(review)
      void answer.catch(() => resolve({ decision: "deny" }))
    })

  /**
   * Codex ends a plan-mode turn with its proposal instead of asking. Each
   * proposal goes to review: approval runs the plan as a new turn in default
   * mode, a note runs another planning turn with it, and a plain decline ends
   * here with the plan as the reply.
   */
  const followPlans = async (first: TurnResult): Promise<TurnResult> => {
    let current = first
    for (let round = 0; round < MAX_PLAN_ROUNDS; round += 1) {
      const plan = pendingPlan
      if (current.status !== "completed" || !plan) return current
      pendingPlan = undefined
      const decision = await race(reviewPlan(plan))
      if (decision.decision === "allow" || decision.decision === "allow-session") {
        lastPlan = undefined
        // Planning is read-only, so carrying it out needs the next level's access.
        return runOnce(PLAN_APPROVED_PROMPT, { mode: "default", access: "accept-edits" })
      }
      if (!decision.message?.trim() || decision.message === PLAN_STOPPED_MESSAGE)
        return current
      current = await runOnce(decision.message, { mode: "plan" })
    }
    return current
  }

  const timer = setTimeout(
    () =>
      cancel(
        new CardChatError(
          "timeout",
          `Provider turn timed out after ${timeoutMs}ms`
        )
      ),
    timeoutMs
  )
  const onAbort = (): void =>
    cancel(new CardChatError("aborted", "Provider turn was interrupted"))
  if (request.signal?.aborted) onAbort()
  else request.signal?.addEventListener("abort", onAbort, { once: true })

  try {
    if (cancelReason) throw cancelReason
    try {
      thread = request.openThread ?? await race(
        request.fork
          ? copyThread(request.engine, request.fork, request.thread, () => cancelReason !== undefined)
          : request.threadId
            ? request.engine.resumeThread(request.threadId, request.thread)
            : request.engine.startThread(request.thread)
      )
    } catch (error) {
      throw (
        cancelReason ??
        (request.fork
          ? new CardChatError(
              "transport",
              "The saved conversation could not be copied",
              error
            )
          : startFailure(error))
      )
    }
    if (request.fork && !request.openThread)
      copiedTurns = await race(
        copiedTurnsOf(request.engine, thread, request.fork, request.thread.cwd)
      )
    // Rewind first: rewinding to before a compaction would undo it.
    if (request.rewindBeforeTurnId)
      await rewind(thread, request.rewindBeforeTurnId)
    const compacted = request.compactFirst ? await compact(thread) : false
    let result = await runOnce(
      compacted && request.compactedInput ? request.compactedInput : request.input,
      request.turnOptions
    )
    if (request.providerId === "codex" && request.turnOptions?.mode === "plan")
      result = await followPlans(result)
    if (cancelReason) throw cancelReason
    const contextUsage =
      request.readContextUsage && result.status === "completed"
        ? await readContextUsage(thread)
        : undefined
    return complete(result, contextUsage)
  } catch (error) {
    const failure =
      cancelReason ??
      (error instanceof CardChatError
        ? error
        : new CardChatError(
            "transport",
            "Provider turn could not complete",
            error
          ))
    // A stopped reply keeps everything written so far.
    streamHeld()
    finished = true
    emit({ type: "error", error: failure })
    throw failure
  } finally {
    finished = true
    clearTimeout(timer)
    request.signal?.removeEventListener("abort", onAbort)
    if (cancelReason && turn) await bounded(turn.interrupt())
    if (thread) {
      // A finished turn leaves its thread ready for the next one, and so does
      // one the learner cut off, once the runtime has stopped writing it.
      const ready =
        completed ||
        (cancelReason?.reason === "aborted" &&
          turn !== undefined &&
          (await settles(turn.result)))
      if (request.keepOpen && ready) request.keepOpen(thread)
      else await bounded(thread.close())
    }
  }

  /** Builds the result of a settled turn, or throws its mapped failure. */
  function complete(
    result: TurnResult,
    contextUsage: TurnContextUsage | undefined
  ): CardChatResult {
    if (result.status === "failed") {
      if (!confirmed)
        throw new CardChatError(
          "transport",
          "The provider could not resume this session",
          result.error
        )
      throw turnFailure(result.error, request.thread.limits)
    }
    confirm()
    if (result.status === "interrupted")
      throw new CardChatError("turn-interrupted", "Blitz turn interrupted")
    // A schema-checked reply may arrive only as parsed output (Claude Code
    // returns it through a tool call), so its JSON stands in as the text.
    const reply =
      (request.providerId === "codex"
        ? answers.join("\n") || text || result.text
        : text || result.text || lastNote) ||
      (result.output === undefined ? "" : JSON.stringify(result.output)) ||
      // A plan that was not approved is the whole reply.
      (lastPlan ?? "")
    if (reply.length > MAX_CARD_CHAT_STREAM_TEXT_LENGTH)
      throw new CardChatError(
        "transport",
        "Blitz assistant output exceeded the configured limit"
      )
    // Antigravity ends a turn without a word once an approval is declined,
    // where OpenCode reports it interrupted; both are the learner stopping it.
    if (
      !reply.trim() &&
      approvalAsked &&
      (request.providerId === "opencode" || request.providerId === "antigravity")
    )
      throw new CardChatError("turn-interrupted", "Blitz turn interrupted")
    if (!reply.trim())
      throw new CardChatError(
        "turn-failed",
        "Blitz completed without assistant text"
      )
    const finalThought = thoughts.join("\n\n") || thought.trim() || undefined
    const value: CardChatResult = {
      threadId: thread!.id,
      // A reply that carried out an approved plan ends on the runtime turn
      // that did the work, so a branch forked through it keeps that work.
      turnId: (rounds > 1 ? result.turnId : turnId) || result.turnId,
      text: reply,
      ...(finalThought ? { thought: finalThought } : {}),
      durationMs: Math.max(0, Date.now() - startedAt),
      ...(contextUsage ? { contextUsage } : {}),
      ...(result.output === undefined ? {} : { output: result.output }),
    }
    finished = true
    completed = true
    emit({ ...value, type: "completed", status: "completed" })
    return value
  }
}

/**
 * Compacts an open thread as a turn of its own, stopping it at the deadline.
 * Never throws; a compaction that doesn't complete is logged.
 *
 * @returns `failed` when the runtime declined or couldn't, which leaves the
 *   thread as it was; `stopped` when it ran over, so its state is unknown.
 */
async function compactThread(
  thread: Thread,
  timeoutMs: number
): Promise<"compacted" | "failed" | "stopped"> {
  let running: Turn | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), timeoutMs)
  })
  try {
    const compaction = (running = thread.compact())
    // Drain events so the turn can settle; only its result matters here.
    const drained = (async () => {
      for await (const event of compaction) void event
    })()
    const result = await Promise.race([compaction.result, deadline])
    if (result === "timeout") {
      console.warn("Provider took too long to compact the thread")
      return "stopped"
    }
    running = undefined
    await Promise.race([drained, deadline])
    if (result.status === "completed") return "compacted"
    console.warn("Provider could not compact the thread", {
      status: result.status,
      kind: result.error?.kind ?? "unknown",
    })
    return "failed"
  } catch (error) {
    console.warn("Provider could not compact the thread", {
      message: error instanceof Error ? error.message : "Unknown error",
    })
    return running ? "stopped" : "failed"
  } finally {
    clearTimeout(timer)
    if (running) await bounded(running.interrupt())
  }
}

/** Longest a chat's compaction after a reply may run; real ones took 31 to 57 seconds (December 2026). */
const AFTER_REPLY_COMPACTION_TIMEOUT_MS = 2 * 60 * 1_000

/**
 * Compacts a chat's open thread after a reply when its next message might not
 * fit. Skipped when that message has already come, because the runtime still
 * has some room and compacts by itself once it doesn't.
 *
 * @param thread - The chat's thread, with no turn running.
 * @param wanted - Whether a turn is waiting for the thread.
 * @returns How it went; `skipped` when there was no need. A `stopped` thread
 *   can't be used again. Never throws.
 */
export async function compactThreadIfFull(
  thread: Thread,
  wanted: () => boolean
): Promise<"skipped" | "compacted" | "failed" | "stopped"> {
  const usage = await readContextUsage(thread)
  if (!shouldCompactAfterReply(usage) || wanted()) return "skipped"
  return compactThread(thread, AFTER_REPLY_COMPACTION_TIMEOUT_MS)
}

/** A compaction of a saved thread, outside any turn (Compact now). */
export interface EngineCompactionRequest {
  /** Engine created for this compaction alone. It is closed when it ends. */
  readonly engine: Engine
  /** Thread settings, as the thread's turns use them. */
  readonly thread: ThreadOptions
  /** Saved thread to compact. */
  readonly threadId: string
  /** Wall-clock deadline for resuming and compacting. */
  readonly timeoutMs: number
}

/** How a compaction outside a turn went. */
export interface EngineCompactionResult {
  /** Whether the runtime compacted the thread. */
  readonly compacted: boolean
  /** How full the context is afterwards, when the runtime says. */
  readonly contextUsage?: TurnContextUsage
}

/**
 * Resumes a saved thread, compacts it, and reads its context usage, then
 * closes the thread and engine. Never throws: a thread that cannot be resumed
 * or compacted reports `compacted: false`, and a stuck runtime is abandoned
 * at the deadline.
 */
export async function runEngineCompaction(
  request: EngineCompactionRequest
): Promise<EngineCompactionResult> {
  const startedAt = Date.now()
  let thread: Thread | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), request.timeoutMs)
  })
  try {
    const opened = await Promise.race([
      request.engine.resumeThread(request.threadId, request.thread),
      deadline,
    ])
    if (opened === "timeout") return { compacted: false }
    thread = opened
    const remainingMs = Math.max(0, startedAt + request.timeoutMs - Date.now())
    if ((await compactThread(opened, remainingMs)) !== "compacted")
      return { compacted: false }
    const contextUsage = await readContextUsage(opened)
    return { compacted: true, ...(contextUsage ? { contextUsage } : {}) }
  } catch (error) {
    console.warn("Provider could not compact the thread", {
      message: error instanceof Error ? error.message : "Unknown error",
    })
    return { compacted: false }
  } finally {
    clearTimeout(timer)
    if (thread) await bounded(thread.close())
    await bounded(request.engine.close())
  }
}
