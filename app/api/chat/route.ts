/**
 * Streams general workspace chat turns through the selected Blitz provider.
 *
 * Teach sessions run here too. Around each turn the route copies a branched
 * chat's runtime session instead of replaying its transcript, redoes a Teach
 * reply in place by rewinding its turn, compacts a long Teach session before
 * it overflows (and restates the unit material, outline, and plan after), and
 * finishes a reply cut off by a full context once compaction frees room. A
 * nearly full chat is compacted once its reply has finished. A lesson then
 * writes its next section ahead, which Next shows at once (`ahead`). Refusals,
 * denied tools, and safety checks are saved beside the reply. A lab the agent made or
 * changed is opened before the reply finishes.
 *
 * This file owns the request: its stream, stopping it, saving a failure and
 * cleaning up. The steps of a turn live in `lib/server/chat-turn/`, in the
 * order they run: `mentions` reads what the message names with `@`, `start`
 * saves the message and loads what it answers, `workspace` sets up the agent's
 * folder and access, `session` plans the prompt, `run` gets the reply, and
 * `finish` and `teach` save it.
 */

import type { Id } from "@/convex/_generated/dataModel"
import { effectiveChatAccess } from "@/lib/chat-access"
import { providerThreadFeatures } from "@/lib/provider-thread-features"
import { LAB_BUILD_TIMEOUT_MS } from "@/lib/labs/app"
import { createChatAgentSession } from "@/lib/server/chat-agent"
import type { ConvexHttpClient } from "convex/browser"
import { serverConvexClient } from "@/lib/server/convex"
import { createChatProgress } from "@/lib/server/chat-progress"
import {
  workspaceChatFailure,
  workspaceChatFailureDetail,
} from "@/lib/server/workspace-chat-failure"
import { prepareLabsFolder } from "@/lib/server/labs/app-folders"
import { watchLabs } from "@/lib/server/labs/app-watch"
import { isOpenThreadBusy } from "@/lib/server/providers/open-threads"
import { compactAfterReply } from "@/lib/server/providers/run-text-turn"
import { isTrustedBlitzOrigin } from "@/lib/server/request-origin"
import { compactFullLesson } from "@/lib/server/teach-compaction"
import { savedChatReplySelection } from "@/lib/server/teach-turn-settings"
import { countAfterReply, registerChatRun } from "@/lib/server/chat-run-registry"
import {
  combineWorkspaceChatContinuation,
  parseWorkspaceChatRequest,
  type WorkspaceChatRequest,
} from "@/lib/server/workspace-chat"
import {
  claimAhead,
  preparedReply,
  writeAhead,
  type ClaimedSection,
  type PreparedSession,
} from "@/lib/server/chat-turn/ahead"
import { fitTurnImages } from "@/lib/server/chat-turn/attachments"
import { citedProjects, turnCitations } from "@/lib/server/chat-turn/citations"
import { prepareCourseFiles } from "@/lib/server/chat-turn/course-files"
import {
  createActivityLog,
  createTurnEvents,
  type ActivityLog,
} from "@/lib/server/chat-turn/events"
import { completeTurn, syncTurnArtifacts } from "@/lib/server/chat-turn/finish"
import {
  failWorkspaceTurn,
  saveWorkspaceProgress,
} from "@/lib/server/chat-turn/functions"
import {
  forgetHeldPassages,
  holdPassages,
  takeHeldPassages,
} from "@/lib/server/chat-turn/held-passages"
import { createFoundCitations } from "@/lib/server/chat-turn/found-citations"
import { openTurnLabs } from "@/lib/server/chat-turn/labs"
import { withMentions } from "@/lib/server/chat-turn/mentions"
import { receivedReply } from "@/lib/server/chat-turn/received"
import { createAttemptRunner, firstPrompt, runReply } from "@/lib/server/chat-turn/run"
import {
  createTurnPrompts,
  planSession,
  withEarlierProjects,
} from "@/lib/server/chat-turn/session"
import {
  applySpokenModel,
  mayBuildLabs,
  restatedChatRules,
} from "@/lib/server/chat-turn/settings"
import {
  answeredRequest,
  loadLesson,
  loadTurnContext,
  startTurn,
} from "@/lib/server/chat-turn/start"
import { finishTeachTurn } from "@/lib/server/chat-turn/teach"
import { nameChat } from "@/lib/server/chat-turn/title"
import { prepareTurnWorkspace } from "@/lib/server/chat-turn/workspace"

/** Uses Node.js because each turn starts the selected local provider process. */
export const runtime = "nodejs"
/** Leaves cleanup time beyond the workspace chat's ten-minute turn and approval deadline. */
export const maxDuration = 620

/** Source lookups often need longer than the card-chat default deadline. */
const WORKSPACE_CHAT_TIMEOUT_MS = 600_000

/** Creates a server-side Convex client for resolving attached project context. */
function convexClient(): ConvexHttpClient {
  return serverConvexClient(() => new Error("Project context is unavailable"))
}

/** Reads a bounded JSON request without allowing attachments to exhaust route memory. */
async function readRequestJson(request: Request): Promise<unknown> {
  const maximumBytes = 140_000
  const declared = Number(request.headers.get("content-length") ?? 0)
  if (declared > maximumBytes) throw new Error("Chat request is too large")
  const bytes = await request.arrayBuffer()
  if (bytes.byteLength > maximumBytes)
    throw new Error("Chat request is too large")
  try {
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    throw new Error("Chat request must be valid JSON")
  }
}

/** Encodes one newline-delimited event for the browser stream. */
function eventLine(value: unknown): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(value)}\n`)
}

/** What a turn has open, kept outside it so a failure can save and close each part. */
type OpenTurn = {
  /** The reply being written, once the turn has started. */
  reply?: {
    chatId: Id<"workspaceChats">
    messageId: Id<"workspaceChatMessages">
  }
  unregisterRun?: () => void
  progress?: ReturnType<typeof createChatProgress>
  activity?: ActivityLog
  events?: ReturnType<typeof createTurnEvents>
  labs?: ReturnType<typeof watchLabs>
  agentSession?: ReturnType<typeof createChatAgentSession>
  /** Naming a new chat, which can outlast its first reply. */
  title?: Promise<void>
  /** The lesson section already being written, when the turn asks for it. */
  ahead?: ClaimedSection
}

/** What a turn is given by its request. */
type TurnRequest = {
  input: WorkspaceChatRequest
  /** Stops the turn; a pause reaches it through the run registry. */
  abort: AbortController
  /** Aborts when the turn is stopped or runs out of time. */
  signal: AbortSignal
  timeoutMs: number
  /** Writes one event to the browser. */
  send: (value: unknown) => void
}

/**
 * Runs one turn from the learner's message to the saved reply.
 *
 * @param open - Filled in as the turn opens each part, for the caller to close.
 * @throws Any failure, which the caller saves to the reply.
 */
async function runChatTurn(
  { input: submitted, abort, signal, timeoutMs, send }: TurnRequest,
  open: OpenTurn
): Promise<void> {
  const client = convexClient()
  const ahead = (open.ahead = await claimAhead(submitted))
  const received = ahead ? null : await receivedReply(client, submitted)
  const prepared = ahead || received ? null : await preparedReply(client, submitted)
  const shown = received ?? prepared
  if (shown) {
    const { chatId, messageId } = shown
    send({ type: "started", chatId, messageId })
    send({ type: "complete", chatId })
    if (prepared)
      countAfterReply(afterSection(client, chatId, prepared.session, submitted.spoken === true))
    return
  }
  const input = await withMentions(client, submitted)
  const context = await loadTurnContext(client, input)
  const { ownerProjectId, native, card } = context
  const turn = await startTurn(client, input, context)
  const { chatId, assistantMessageId: messageId } = turn
  const reply = { chatId, messageId }
  // Straight after the reply is saved, so a pause or a failure always reaches it.
  open.reply = reply
  open.unregisterRun = registerChatRun(chatId, messageId, abort, Date.now() + timeoutMs)
  const answered = await answeredRequest(client, input, turn, context)
  const lesson = await loadLesson(client, input, turn, answered.request)
  const { teach } = lesson
  const found = createFoundCitations(client, reply)
  const progress = (open.progress = createChatProgress(
    async (text, thought) => {
      // First, so a citation is never shown before it can be opened.
      await found.check(text)
      await client.mutation(saveWorkspaceProgress, {
        ...reply,
        reply: text,
        ...(thought ? { thought } : {}),
      })
    },
    turn.replyPrefix
  ))
  send({ type: "started", ...reply })
  if (turn.initialTitle !== undefined)
    open.title = nameChat(
      client,
      turn,
      turn.initialTitle,
      input.message,
      context.attachments,
      ownerProjectId !== undefined || input.workingProjectId !== undefined
    )

  const ownership = ownerProjectId ? { ownerProjectId } : {}
  const workspace = await prepareTurnWorkspace(client, input, turn, teach, {
    ...ownership,
    chatId,
  })
  const { access, workingProjectId, workspaceDirectory } = workspace
  // A lesson never has a working project, so it never builds labs.
  if (mayBuildLabs(access, workingProjectId)) {
    // An unwritable folder must not stop a chat that isn't about labs.
    // Labs aren't made in calls, so those don't wait for it.
    if (!input.spoken)
      await prepareLabsFolder(client, workingProjectId).catch((error: unknown) =>
        console.warn("A project's Labs folder could not be prepared", error)
      )
    open.labs = watchLabs(client, workingProjectId, reply)
  }
  const selection = savedChatReplySelection(context.configuredSelection, turn)
  if (input.spoken && !teach) await applySpokenModel(selection)
  const { providerId } = selection
  const agentSession = (open.agentSession = createChatAgentSession({
    client,
    ...reply,
    access: teach ? "none" : effectiveChatAccess(providerId, access),
    workspaceDirectory,
    allowedCommands: workspace.allowedCommands,
    signal,
    send,
  }))
  const features = providerThreadFeatures(providerId)
  const activity = (open.activity = createActivityLog(client, reply, send))
  const events = (open.events = createTurnEvents({
    client,
    reply,
    providerId,
    teach: Boolean(teach),
    redo: turn.redo,
    send,
    progress,
    activity,
  }))

  const prompts = createTurnPrompts({
    client,
    turn,
    answered,
    lesson,
    card,
    projects: await withEarlierProjects(
      client,
      context.projects,
      turn.replayContext.projectIds
    ),
    native,
    owners: { ...ownership, ...(input.chatId ? { chatId: input.chatId } : {}) },
    signal,
  })
  await fitTurnImages(native, signal)
  const plan = await planSession({
    turn,
    teach: Boolean(teach),
    prompts,
    native,
    features,
    resetContext: workspace.resetContext,
    workspaceDirectory,
  })
  // Taken out even when it can't be used, so a turn that then fails leaves no
  // record behind. A branch leaves its source's session, and record, alone.
  const recorded =
    plan.threadId && !plan.fork ? takeHeldPassages(plan.threadId) : new Set<string>()
  // Only a conversation that carries on holds earlier passages. One that is
  // being compacted soon won't, and a redo takes back what its turn was sent.
  const carriesOn =
    !plan.seed &&
    !plan.restated &&
    !plan.rewindBeforeTurnId &&
    !isOpenThreadBusy(workspace.chatFolderId)
  const held = carriesOn ? recorded : new Set<string>()
  const projectIds = citedProjects([
    ownerProjectId,
    ...input.projectIds,
    ...turn.replayContext.projectIds,
    answered.card?.projectId,
  ])
  // A call can't wait while its agent opens files, and a lesson brings its own material.
  const opensFiles = !teach && !input.spoken
  const files = opensFiles
    ? await prepareCourseFiles(client, { projectIds, workspaceDirectory, workingProjectId })
    : undefined
  const citations = await turnCitations(client, {
    reply,
    teach,
    held,
    projectIds,
    searches: answered.searches,
    chunkIds: input.attachments.flatMap(({ chunkIds }) => chunkIds ?? []),
    opensFiles,
    ...(files ? { files } : {}),
  })
  if (opensFiles) found.expect(citations.ids, files?.sources ?? new Map())
  const run = createAttemptRunner({
    input,
    selection,
    features,
    workspace,
    teach: Boolean(teach),
    native,
    agentSession,
    events,
    signal,
    timeoutMs,
  })
  // A copy, as an edited message makes, may be cut before they were restated.
  const rules =
    providerId === "codex" &&
    !teach &&
    !plan.seed &&
    (plan.fork || (plan.threadId && workspace.rulesChanged))
      ? restatedChatRules(input.spoken === true)
      : undefined
  // Only while it is word for word what this turn would ask for.
  const followed = await ahead?.follow(
    {
      sessionId: turn.providerSessionId,
      selection,
      prompt: firstPrompt({ plan, citations, rules }),
    },
    events,
    signal
  )
  const { result: replied, carriedText } = await runReply({
    run,
    turn,
    plan,
    prompts,
    citations,
    rules,
    ...(followed ? { ahead: followed } : {}),
    native,
    attempt: events.state,
    teach: Boolean(teach),
    features,
    signal,
  })
  const opened = open.labs
    ? await openTurnLabs({
        labs: open.labs,
        result: replied,
        signal,
        carryOn: (message, threadId) =>
          run(message, { threadId, images: [], carryOn: true }),
        partial: () => events.state.text,
        write: (text) => {
          progress.append(text)
          send({ type: "delta", text })
        },
        activity: activity.append,
      })
    : undefined
  const result = opened?.result ?? replied

  if (workingProjectId)
    await syncTurnArtifacts(client, workingProjectId, workspaceDirectory)
  // Before the reply is marked finished, so a lab it made is listed by then.
  await open.labs?.finish(opened?.failing)
  await progress.finish()
  await activity.flush()
  await events.settle()
  const text = combineWorkspaceChatContinuation(
    turn.replyPrefix,
    `${carriedText}${result.text}`
  )
  // A rewound redo whose section marker only came together across
  // retries removes the reply it replaces now, before progress is read.
  await events.confirmReplacement(text)
  const { requestedCompacted, runtimeCompacted, compactionOrigin } = events.state
  const restated = (plan.restated || requestedCompacted) && !runtimeCompacted
  // Teach progress (section, plan) is saved before the chat goes idle,
  // so a `Next section` sent the moment it does sees where the lesson is.
  if (teach)
    await finishTeachTurn(client, {
      ...reply,
      teach,
      reply: text,
      planning: lesson.planning,
      contextUsage: result.contextUsage,
      restated,
    })
  await found.check(text)
  await completeTurn(client, reply, providerId, text, result, workspace.rulesVersion)
  const { threadId } = result
  // A compaction on the way may have summarised the passages, so then they are all sent again.
  if (!runtimeCompacted && compactionOrigin !== "overflow") {
    // A section written ahead is on a copy of the session, which holds what it held.
    const startedOver = requestedCompacted || (threadId !== plan.threadId && !followed)
    holdPassages(threadId, [
      ...(startedOver ? [] : held),
      ...(startedOver || plan.restated ? citations.material : []),
      ...citations.ids,
    ])
  }
  send({
    type: "complete",
    chatId,
    threadId: result.threadId,
    durationMs: result.durationMs,
  })
  // In the background, while the learner reads the reply. The lesson goes on to
  // its first section by itself once it is planned.
  if (teach) {
    if (!lesson.planning)
      countAfterReply(
        afterSection(
          client,
          chatId,
          {
            usage: result.contextUsage,
            canCompact: features.compact,
            restatedLastTurn: restated,
          },
          input.spoken === true
        )
      )
  }
  // In a call the next words come straight away and would only wait for it.
  else if (!input.spoken)
    countAfterReply(compactAfterReply(workspace.chatFolderId, forgetHeldPassages))
}

/**
 * Gets a lesson ready for Next once a reply is in it: compacts a session that
 * is nearly full, then writes the next section.
 *
 * @param session - How full the reply left the lesson's session.
 * @param spoken - Whether this is a voice lesson, where compacting would only
 *   keep the learner's next words waiting.
 * @returns Once both are done. Never throws.
 */
async function afterSection(
  client: ConvexHttpClient,
  chatId: Id<"workspaceChats">,
  { usage, ...options }: PreparedSession,
  spoken: boolean
): Promise<void> {
  if (!spoken) await compactFullLesson(client, chatId, usage, options)
  await writeAhead(client, chatId, spoken)
}

/** Saves what a failed turn had written, then its failure, and tells the browser. */
async function saveTurnFailure(
  error: unknown,
  open: OpenTurn,
  send: TurnRequest["send"]
): Promise<void> {
  await open.events?.state.binding
  await open.progress?.finish().catch(() => undefined)
  await open.events?.settle()
  await open.activity?.flush()
  const failure = workspaceChatFailure(error, Boolean(open.reply))
  const detail = workspaceChatFailureDetail(error)
  console.error("Workspace chat turn failed", {
    reason: failure.reason,
    message: detail ?? "Unknown error",
  })
  if (open.reply)
    await convexClient()
      .mutation(failWorkspaceTurn, {
        ...open.reply,
        error: failure.message,
        // Saved beside the recovery copy so a failed chat can be
        // diagnosed from its record, not only from server logs.
        reason: failure.reason,
        ...(detail ? { detail } : {}),
      })
      .catch(() => undefined)
  send({ type: "error", message: failure.message })
}

/** Closes everything a turn opened, waiting briefly for a new chat's title. */
async function closeTurn(open: OpenTurn): Promise<void> {
  open.unregisterRun?.()
  open.ahead?.release()
  await open.labs?.finish()
  await open.agentSession?.close()
  if (open.title)
    await Promise.race([
      open.title,
      new Promise((resolve) => setTimeout(resolve, 2_000)),
    ]).catch(() => undefined)
}

/** Starts or resumes one Blitz conversation with optional source context. */
export async function POST(request: Request): Promise<Response> {
  let input: WorkspaceChatRequest
  try {
    if (!isTrustedBlitzOrigin(request))
      throw new Error("Open Blitz to send a chat message")
    input = parseWorkspaceChatRequest(await readRequestJson(request))
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof Error ? error.message : "Chat request is invalid",
      },
      { status: 400 }
    )
  }

  // An agent with full access to a project's folder can build labs there, which takes far longer than an answer.
  const timeoutMs = mayBuildLabs(input.access, input.workingProjectId) ? LAB_BUILD_TIMEOUT_MS : WORKSPACE_CHAT_TIMEOUT_MS
  const abort = new AbortController()
  const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(timeoutMs)])
  let deliveryCancelled = false
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false
      const open: OpenTurn = {}
      /** Writes one event while tolerating a browser that has left the page. */
      const send = (value: unknown): void => {
        if (closed || deliveryCancelled) return
        try {
          controller.enqueue(eventLine(value))
        } catch {
          closed = true
        }
      }
      try {
        await runChatTurn({ input, abort, signal, timeoutMs, send }, open)
      } catch (error) {
        await saveTurnFailure(error, open, send)
      } finally {
        await closeTurn(open)
        if (!closed) controller.close()
        closed = true
      }
    },
    cancel() {
      deliveryCancelled = true
    },
  })
  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  })
}
