/**
 * Starts a workspace chat turn: `startTurn` in `workspaceChats.ts` runs this.
 *
 * A turn is one of three things. It continues the latest interrupted reply,
 * with or without steering notes; it teaches a finished Teach reply again; or
 * it answers a new message. Each saves its own messages, then `startReply`
 * marks the chat as replying and says how to run the turn.
 */

import type { Infer } from "convex/values"

import type { MutationCtx } from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import { replayedAnnotationsText } from "../lib/annotation-links"
import { chatAutonomy } from "../lib/chat-access"
import { isChatFolderId } from "../lib/chat-folder"
import { MAX_REPLAY_ATTACHMENTS } from "../lib/chat-replay"
import { shouldCompactBeforeTurn } from "../lib/context-usage"
import { cutText } from "../lib/cut-text"
import { providerThreadFeatures } from "../lib/provider-thread-features"
import { requestText } from "../lib/chat-request-text"
import { stoppedRequestToResend } from "../lib/stopped-reply"
import { parseTeachSectionMarker, type TeachRedoStyle } from "../lib/teach"
import { TEACH_MOVED_ON } from "../lib/teach-focus"
import {
  isTeachUpdateRunning,
  teachRedoRequest,
  teachSectionAgainRequest,
} from "../lib/teach-updates"
import { recalledAttachments } from "../lib/viz-pages"
import { newChatAccess } from "./ai_provider_settings"
import {
  boundedText,
  COMPACTION_LEASE_MS,
  persistedChatProvider,
  providerSelection,
  recentAttachments,
  startTurnFields,
  titleForMessage,
  turnIsStale,
} from "./chatFields"

/** Maximum earlier transcript text returned when a Codex thread needs recovery. */
const MAX_REPLAY_MESSAGE_CHARACTERS = 32_000
/** Maximum earlier messages returned when a Codex thread needs recovery. */
const MAX_REPLAY_MESSAGES = 24
/** Maximum inline context text returned when a Codex thread needs recovery. */
const MAX_REPLAY_ATTACHMENT_CHARACTERS = 96_000
/** Maximum text saved for one attachment. */
const MAX_ATTACHMENT_CHARACTERS = 48_000

type Chat = Doc<"workspaceChats">
type Message = Doc<"workspaceChatMessages">
type MessageId = Id<"workspaceChatMessages">
type StartTurnArgs = Infer<typeof startTurnFields>

/** One message of a rebuilt conversation. */
type ReplayMessage = Pick<Message, "role" | "content" | "status" | "annotations">

/** A file or link of a rebuilt conversation. */
type ReplayAttachment = {
  documentId?: Id<"chatDocuments">
  kind: "file" | "link"
  label: string
  mimeType?: "image/png" | "image/jpeg" | "image/webp" | "image/gif"
  text: string
  url?: string
  mention?: Doc<"workspaceChatAttachments">["mention"]
}

/** A turn that has been allowed to start, before anything is saved for it. */
type OpenedTurn = {
  args: StartTurnArgs
  clientMessageId: string
  /** Null for a new chat. */
  chat: Chat | null
  now: number
  /** The model the turn runs on: the chat's own, else the one asked for. */
  selection: {
    providerId: string
    providerInstanceId?: string
    providerModel?: string
    providerEffort?: string
  }
  /** The chat's latest messages, newest first. */
  priorMessages: Message[]
  /** The chat's latest attachments, newest first. */
  priorAttachments: Doc<"workspaceChatAttachments">[]
}

/** How a Teach reply is taught again. */
type TurnRedo = {
  /** The runtime turn to rewind to before; absent when nothing is rewound. */
  beforeTurnId?: string
  replacedMessageIds: MessageId[]
  originalMessage: string
  tutorMessage?: string
  /** The earlier reply the new one is shown in place of, if any. */
  replacesMessageId?: MessageId
  /** The section the redone reply teaches, which its citations follow. */
  sectionId?: string
  /** How the tutor is asked to explain it this time. */
  style: TeachRedoStyle
}

/**
 * Returns a replayed message's text. The learner's annotations are spelled out
 * with their links, so a reply after the rebuild can still link to them.
 */
function replayText(message: ReplayMessage): string {
  if (message.role !== "user" || !message.annotations?.length) return requestText(message)
  const notes = replayedAnnotationsText(message.annotations)
  return message.content.trim() ? `${message.content}\n\n${notes}` : notes
}

/** Selects the newest bounded transcript slice and restores chronological order. */
function replayMessages(messages: readonly ReplayMessage[]): ReplayMessage[] {
  let remaining = MAX_REPLAY_MESSAGE_CHARACTERS
  const selected: ReplayMessage[] = []
  for (const message of messages) {
    if (remaining <= 0) break
    const content = cutText(replayText(message), Math.min(8_000, remaining))
    if (!content) continue
    selected.push({
      role: message.role,
      content,
      status: message.status,
    })
    remaining -= content.length
  }
  return selected.reverse()
}

/** Selects bounded project, card, file, and link context for thread recovery. */
function replayAttachments(attachments: Doc<"workspaceChatAttachments">[]): {
  card?: { projectId: Id<"projects">; itemId: Id<"learningItems"> }
  projectIds: Id<"projects">[]
  attachments: ReplayAttachment[]
} {
  let remaining = MAX_REPLAY_ATTACHMENT_CHARACTERS
  let card:
    { projectId: Id<"projects">; itemId: Id<"learningItems"> } | undefined
  const projectIds: Id<"projects">[] = []
  const inline: ReplayAttachment[] = []
  for (const attachment of attachments) {
    if (
      attachment.kind === "card" &&
      attachment.projectId &&
      attachment.itemId
    ) {
      card ??= {
        projectId: attachment.projectId,
        itemId: attachment.itemId,
      }
      continue
    }
    if (attachment.kind === "project" && attachment.projectId) {
      if (!projectIds.includes(attachment.projectId))
        projectIds.push(attachment.projectId)
      continue
    }
    if (
      (attachment.kind !== "file" && attachment.kind !== "link") ||
      !attachment.text ||
      remaining <= 0
    )
      continue
    const text = cutText(attachment.text, Math.min(24_000, remaining))
    // The last code unit of room can be too little for a whole character.
    if (!text) continue
    inline.push({
      ...(attachment.documentId ? { documentId: attachment.documentId } : {}),
      kind: attachment.kind,
      label: attachment.label,
      ...(attachment.mimeType ? { mimeType: attachment.mimeType } : {}),
      text,
      ...(attachment.url ? { url: attachment.url } : {}),
      ...(attachment.mention ? { mention: attachment.mention } : {}),
    })
    remaining -= text.length
  }
  return {
    ...(card ? { card } : {}),
    projectIds: projectIds.slice(0, 3),
    attachments: inline.reverse(),
  }
}

/** Marks a stranded assistant placeholder failed before accepting a new turn. */
async function recoverStaleTurn(
  ctx: Pick<MutationCtx, "db">,
  chat: Chat,
  now: number
): Promise<void> {
  if (chat.status !== "running" || !chat.activeMessageId) return
  const active = await ctx.db.get(chat.activeMessageId)
  if (!turnIsStale(chat, active, now)) return
  if (active && active.status === "running") {
    const approval = active.agentApproval
    const terminal = approval
      ? {
          ...approval,
          ...(approval.status === "pending"
            ? { status: "cancelled" as const }
            : {}),
        }
      : undefined
    await ctx.db.patch(active._id, {
      status: "failed",
      ...(terminal ? { agentApproval: terminal } : {}),
      ...(active.agentRequests
        ? {
            agentRequests: active.agentRequests.map((request) =>
              request.status === "pending"
                ? { ...request, status: "cancelled" as const, completedAt: now }
                : request
            ),
          }
        : {}),
      updatedAt: now,
    })
  }
  await ctx.db.patch(chat._id, {
    status: "failed",
    activeMessageId: undefined,
    lastError: "The previous reply was interrupted.",
    lastErrorReason: "interrupted",
    lastErrorDetail: undefined,
    updatedAt: now,
  })
}

/**
 * Decides whether a Teach turn compacts first and whether it restates the
 * unit material, outline, and plan. Ordinary chats leave both to the runtime.
 *
 * @param chat - The chat about to run a turn.
 * @param provider - The chat's provider.
 * @param priorMessages - The chat's messages, newest first.
 */
function teachContextPlan(
  chat: Chat | null,
  provider: string,
  priorMessages: Message[]
): { compactFirst: boolean; restate: boolean } {
  if (chat?.purpose !== "teach") return { compactFirst: false, restate: false }
  const lastReply = priorMessages.find((message) => message.role === "assistant")
  const hasSession =
    Boolean(chat.providerSessionId ?? chat.codexThreadId) &&
    chat.codexContextReady === true
  const compactFirst =
    hasSession &&
    shouldCompactBeforeTurn(chat.contextUsage, {
      canCompact: providerThreadFeatures(provider).compact,
      restatedLastTurn: Boolean(
        lastReply && chat.contextRestatedMessageId === lastReply._id
      ),
    })
  return {
    compactFirst,
    restate: compactFirst || chat.contextRestatePending === true,
  }
}

/** Rejects a request that asks for more than one kind of turn, or for nothing. */
function checkRequest(args: StartTurnArgs): void {
  const hasAnnotations = (args.annotations?.length ?? 0) > 0
  const message = args.message.trim()
  // What is attached can be the whole message, except a project, which only says where to look.
  const needsNoText =
    hasAnnotations || args.attachments.some(({ kind }) => kind !== "project")
  if (!message && !needsNoText && !args.continuationOf && !args.redoOf)
    throw new Error("Message is required")
  if (args.redoOf && (args.continuationOf || args.attachments.length || hasAnnotations))
    throw new Error("A redone reply cannot add context")
  if (args.redoOf && !args.redoStyle)
    throw new Error("Choose how to explain it again")
  if (args.editOf && (!args.chatId || args.continuationOf || args.redoOf))
    throw new Error("An edited message must be sent to its own chat")
  if (message.length > 4_000) throw new Error("Message is too long")
  if (args.folderId !== undefined && (args.chatId || !isChatFolderId(args.folderId)))
    throw new Error("Chat folder is invalid")
  if (args.continuationOf && args.attachments.length)
    throw new Error("A continued response cannot add context")
  const cards = args.attachments.filter((attachment) => attachment.kind === "card")
  if (cards.length > 1) throw new Error("Attach one study card at a time")
  if (cards.length && args.chatId)
    throw new Error("Card chats must start a new chat")
}

/**
 * Checks that the chat can take this turn and loads what the turn builds on.
 * A reply stranded by a crash is marked failed first, so it can't block one.
 *
 * @throws `TEACH_MOVED_ON` when the message answers a reply that is no longer the latest.
 */
async function openTurn(
  ctx: Pick<MutationCtx, "db">,
  args: StartTurnArgs
): Promise<OpenedTurn> {
  const clientMessageId = boundedText(args.clientMessageId, "Client message ID", 200)
  checkRequest(args)
  if (
    await ctx.db
      .query("workspaceChatMessages")
      .withIndex("by_clientMessageId", (index) =>
        index.eq("clientMessageId", clientMessageId)
      )
      .first()
  )
    throw new Error("This message was already sent")
  const now = Date.now()
  const requestedProvider = providerSelection(args.providerId)
  const requestedInstance = args.providerInstanceId
    ? boundedText(args.providerInstanceId, "Provider instance", 200)
    : undefined
  const requestedModel = args.providerModel
    ? boundedText(args.providerModel, "Provider model", 200)
    : undefined
  const requestedEffort = args.providerEffort
    ? boundedText(args.providerEffort, "Provider reasoning", 80)
    : undefined
  let chat = args.chatId ? await ctx.db.get(args.chatId) : null
  if (args.chatId && !chat) throw new Error("Chat not found")
  if (chat?.projectId && args.projectId && chat.projectId !== args.projectId)
    throw new Error("Chat project cannot be changed")
  if (args.projectId && !(await ctx.db.get(args.projectId)))
    throw new Error("Project not found")
  if (args.continuationOf && !chat)
    throw new Error("Continuing a response requires a chat")
  if (chat) {
    await recoverStaleTurn(ctx, chat, now)
    chat = await ctx.db.get(chat._id)
  }
  if (chat?.compactingSince && chat.compactingSince > now - COMPACTION_LEASE_MS)
    throw new Error("Blitz is compacting this session. Try again in a moment.")
  if (isTeachUpdateRunning(chat?.teachUpdateRun, now))
    throw new Error("Blitz is updating this lesson. Try again in a moment.")
  const storedProvider = chat ? persistedChatProvider(chat) : undefined
  if (
    storedProvider &&
    requestedProvider !== undefined &&
    storedProvider !== requestedProvider
  )
    throw new Error("Start a new chat to change its provider")
  const providerId = storedProvider ?? requestedProvider ?? "codex"
  if (chat?.codexThreadId && providerId !== "codex")
    throw new Error("This saved Codex chat cannot resume through another provider")
  // A running turn means a newer reply exists, so a send tied to a reply has moved on.
  if (chat?.status === "running" && !args.continuationOf)
    throw new Error(args.after ? TEACH_MOVED_ON : "Wait for the active reply to finish")
  const chatId = chat?._id
  const priorMessages = chatId
    ? await ctx.db
        .query("workspaceChatMessages")
        .withIndex("by_chat_createdAt", (index) => index.eq("chatId", chatId))
        .order("desc")
        .take(MAX_REPLAY_MESSAGES)
    : []
  if (args.after && priorMessages[0]?._id !== args.after)
    throw new Error(TEACH_MOVED_ON)
  // A failed reply may not have saved its progress, so moving on from it
  // could repeat its section. It is resumed instead.
  if (args.after && priorMessages[0]?.status === "failed")
    throw new Error("Resume the last reply before moving on.")
  const priorAttachments = chatId
    ? recalledAttachments(
        await recentAttachments(ctx, chatId, MAX_REPLAY_ATTACHMENTS),
        MAX_REPLAY_ATTACHMENTS
      )
    : []
  const providerInstanceId = chat?.providerInstanceId ?? requestedInstance
  const providerModel = chat?.providerModel ?? requestedModel
  const providerEffort = chat?.providerEffort ?? requestedEffort
  return {
    args,
    clientMessageId,
    chat,
    now,
    selection: {
      providerId,
      ...(providerInstanceId ? { providerInstanceId } : {}),
      ...(providerModel ? { providerModel } : {}),
      ...(providerEffort ? { providerEffort } : {}),
    },
    priorMessages,
    priorAttachments,
  }
}

/** Saves a turn's learner message and the empty reply that will answer it. */
async function saveMessages(
  ctx: Pick<MutationCtx, "db">,
  { clientMessageId, now }: OpenedTurn,
  chatId: Id<"workspaceChats">,
  content: string,
  extra: {
    annotations?: Message["annotations"]
    redo?: TurnRedo
  } = {}
): Promise<MessageId> {
  const { annotations, redo } = extra
  await ctx.db.insert("workspaceChatMessages", {
    chatId,
    clientMessageId,
    role: "user",
    content,
    ...(annotations?.length ? { annotations } : {}),
    status: "completed",
    createdAt: now,
    updatedAt: now,
  })
  return ctx.db.insert("workspaceChatMessages", {
    chatId,
    clientMessageId,
    role: "assistant",
    content: "",
    ...(redo ? { redoStyle: redo.style } : {}),
    ...(redo?.replacesMessageId ? { replacesMessageId: redo.replacesMessageId } : {}),
    ...(redo?.sectionId ? { redoSectionId: redo.sectionId } : {}),
    status: "running",
    createdAt: now + 1,
    updatedAt: now,
  })
}

/**
 * Marks the chat as replying and says how to run the turn.
 *
 * @param reply.chatId - The chat, which a new one has only just been given.
 * @param reply.resumes - Whether the chat's saved session still fits the reply.
 * @param reply.replay - The conversation, newest first, for when it doesn't.
 */
async function startReply(
  ctx: Pick<MutationCtx, "db">,
  { args, chat, now, selection, priorAttachments }: OpenedTurn,
  reply: {
    chatId: Id<"workspaceChats">
    assistantMessageId: MessageId
    resumes: boolean
    /** Whether the turn compacts first and restates its context. */
    context: { compactFirst: boolean; restate: boolean }
    replay: readonly ReplayMessage[]
    redo?: TurnRedo
    /** Runtime session to copy, for a branch's first turn or an edited message. */
    fork?: Chat["forkSource"]
    /** Text the reply already has. */
    replyPrefix?: string
  }
) {
  const { chatId, assistantMessageId, resumes } = reply
  await ctx.db.patch(chatId, {
    status: "running",
    activeMessageId: assistantMessageId,
    // The chat's own choices, or the first ones it is given.
    ...selection,
    lastError: undefined,
    lastErrorReason: undefined,
    lastErrorDetail: undefined,
    updatedAt: now,
  })
  const providerSessionId = resumes
    ? (chat?.providerSessionId ?? chat?.codexThreadId ?? null)
    : null
  return {
    chatId,
    assistantMessageId,
    ...selection,
    providerSessionId,
    codexThreadId: resumes ? (chat?.codexThreadId ?? null) : null,
    shouldReplayContext:
      Boolean(chat) && (!providerSessionId || chat?.codexContextReady !== true),
    workspaceFolderId: chat?.workspaceFolderId ?? args.folderId ?? null,
    fork: reply.fork ?? null,
    context: reply.context,
    redo: reply.redo ?? null,
    providerHandoff: chat?.providerHandoff ?? null,
    replyPrefix: reply.replyPrefix ?? "",
    replayContext: {
      messages: replayMessages(reply.replay),
      ...replayAttachments(priorAttachments),
    },
  }
}

/**
 * Asks again for a Teach redo that stopped before writing anything. Its
 * request alone (often `Next section`) would move the lesson on and teach the
 * wrong section in this one's place.
 *
 * @param reply - The stopped reply.
 * @param request - The request it was answering.
 */
async function redoStoppedReply(
  ctx: Pick<MutationCtx, "db">,
  chat: Chat,
  reply: Message,
  request: string
): Promise<TurnRedo | undefined> {
  if (!reply.redoStyle) return undefined
  // An earlier section taught again keeps its original in the lesson; a
  // rewound redo's original is gone and its request is the learner's own.
  const original = reply.replacesMessageId
    ? await ctx.db.get(reply.replacesMessageId)
    : null
  const { teachOutline: outline, teachSectionPlan: plan } = chat
  const sectionId = outline ? reply.redoSectionId : undefined
  let tutorMessage: string | undefined
  if (outline && sectionId) {
    const asked = original
      ? undefined
      : teachRedoRequest(request, { kind: "section", id: sectionId }, outline, plan)
    tutorMessage =
      asked ?? teachSectionAgainRequest(sectionId, outline, plan)?.instruction
  }
  return {
    replacedMessageIds: [],
    originalMessage: request,
    ...(sectionId ? { sectionId } : {}),
    ...(tutorMessage ? { tutorMessage } : {}),
    ...(reply.replacesMessageId ? { replacesMessageId: reply.replacesMessageId } : {}),
    style: reply.redoStyle,
  }
}

/**
 * Continues the latest interrupted reply. With steering notes, the reply is
 * kept as it stopped and the notes are answered as a message of their own.
 */
async function continueReply(
  ctx: Pick<MutationCtx, "db">,
  turn: OpenedTurn,
  chat: Chat,
  replyId: MessageId
) {
  const { args, now, priorMessages } = turn
  const reply = await ctx.db.get(replyId)
  if (
    !reply ||
    reply.chatId !== chat._id ||
    reply.role !== "assistant" ||
    (reply.status !== "failed" && reply.status !== "running") ||
    priorMessages[0]?._id !== reply._id
  )
    throw new Error("Only the latest interrupted response can continue")
  const steeringPrompt = args.steeringPrompt?.trim()
    ? boundedText(args.steeringPrompt.trim(), "Steering notes", 2_000)
    : undefined
  // An unavailable model stops a reply before its request reaches the
  // session, which is left as it was, so the request is sent there again.
  // Steering notes would go without that request, and files and links that
  // came with it are only sent by the replay, so both take the replay.
  const stoppedBeforeSession =
    chat.lastErrorReason === "model-unavailable" &&
    !reply.content.trim() &&
    !steeringPrompt &&
    !turn.priorAttachments.some(
      (attachment) =>
        attachment.kind !== "project" &&
        attachment.clientMessageId === reply.clientMessageId
    )
  const shared = {
    chatId: chat._id,
    resumes:
      Boolean(reply.providerTurnId ?? reply.codexTurnId) || stoppedBeforeSession,
    context: {
      compactFirst: false,
      restate: chat.purpose === "teach" && chat.contextRestatePending === true,
    },
  }

  if (steeringPrompt) {
    await ctx.db.patch(reply._id, { status: "completed", updatedAt: now })
    const started = await startReply(ctx, turn, {
      ...shared,
      assistantMessageId: await saveMessages(ctx, turn, chat._id, steeringPrompt),
      replay: [
        { role: "user", content: steeringPrompt, status: "completed" },
        ...priorMessages,
      ],
    })
    return { ...started, steeringPrompt }
  }

  await ctx.db.patch(reply._id, { status: "running", updatedAt: now })
  // A reply that stopped before any text has nothing to continue, so the
  // turn sends its request again. The replay leaves that request out, so
  // the model does not read it twice.
  const resentMessage = stoppedRequestToResend(
    priorMessages.map((message) => ({ role: message.role, content: requestText(message) }))
  )
  const started = await startReply(ctx, turn, {
    ...shared,
    assistantMessageId: reply._id,
    redo:
      resentMessage === undefined
        ? undefined
        : await redoStoppedReply(ctx, chat, reply, resentMessage),
    replyPrefix: reply.content,
    replay: resentMessage === undefined ? priorMessages : priorMessages.slice(2),
  })
  return { ...started, ...(resentMessage === undefined ? {} : { resentMessage }) }
}

/**
 * Plans how a finished Teach reply is replaced where it stands in the lesson.
 * The latest reply is replaced by rewinding the runtime thread before its
 * turn and asking again, when the runtime can rewind. Any other reply is
 * taught again as a new turn, so the tutor keeps what came after it, and
 * the lesson shows the new reply in the old one's place.
 *
 * @param targetId - The reply to teach again.
 * @throws When it isn't a finished Teach reply, or has no section to teach again.
 */
async function planRedo(
  ctx: Pick<MutationCtx, "db">,
  { chat, selection, priorMessages }: OpenedTurn,
  targetId: MessageId,
  style: TeachRedoStyle
): Promise<TurnRedo> {
  if (!chat || chat.purpose !== "teach")
    throw new Error("Only Teach replies can be redone")
  const [latest, request] = priorMessages
  const target = latest?._id === targetId ? latest : await ctx.db.get(targetId)
  // A reply that stopped part-way can be taught again too, so a section
  // whose reply was stopped and then left behind is never stuck.
  if (
    !target ||
    target.chatId !== chat._id ||
    target.role !== "assistant" ||
    target.status === "running" ||
    (target.status !== "completed" && !target.content.trim())
  )
    throw new Error("Only a finished reply can be taught again")
  const { teachOutline: outline, teachSectionPlan: plan } = chat
  const marker = parseTeachSectionMarker(target.content)
  const sectionId = marker?.kind === "section" ? marker.id : undefined
  /** How the reply's own section is asked for again, when it taught one. */
  const again =
    sectionId && outline
      ? teachSectionAgainRequest(sectionId, outline, plan)
      : undefined
  const beforeTurnId = target.providerTurnId ?? target.codexTurnId
  // The place the target is shown in: the earlier reply it was taught in
  // place of, while that one still exists, or its own.
  const original = target.replacesMessageId
    ? await ctx.db.get(target.replacesMessageId)
    : null
  const slotId = original?.chatId === chat._id ? original._id : target._id
  // A lesson update's new files reach the runtime with the first turn
  // after it, and are not sent again. When an update finished since the
  // reply before the target, the target's turn (or its continuation)
  // carried them, so rewinding it would lose them. Only a completed reply
  // proves the runtime took a turn; one that stopped may have consumed
  // the update without delivering it, so it doesn't count.
  const lastUpdateAt = chat.teachUpdates?.at(-1)?.at
  const previousReply = priorMessages
    .slice(2)
    .find((message) => message.role === "assistant" && message.status === "completed")
  const deliveredUpdate =
    lastUpdateAt !== undefined && lastUpdateAt > (previousReply?.createdAt ?? 0)
  // A reply shown in an earlier one's place is never rewound: rewinding
  // removes it before its successor has written anything, so a successor
  // that then fails would lose the last good version.
  if (
    target === latest &&
    slotId === target._id &&
    !deliveredUpdate &&
    beforeTurnId &&
    Boolean(chat.providerSessionId ?? chat.codexThreadId) &&
    providerThreadFeatures(selection.providerId).rewind &&
    request?.role === "user" &&
    request.clientMessageId === latest.clientMessageId &&
    request.content.trim()
  ) {
    // `Next section` already moved on, so ask for the section the reply
    // taught; a reply that was itself a section taught again, whose
    // request names that section, asks for that section again.
    const tutorMessage =
      teachRedoRequest(request.content, marker, outline, plan) ??
      (target.redoStyle ? again?.instruction : undefined)
    // The new reply points at the one it redoes. Once the runtime rewinds,
    // that reply is removed and the pointer leads nowhere, so the new one
    // is simply the latest reply; if the runtime keeps the old turn
    // instead, the new one is still shown in its place, never beside it.
    return {
      beforeTurnId,
      replacedMessageIds: [request._id, latest._id],
      originalMessage: request.content,
      ...(tutorMessage ? { tutorMessage } : {}),
      replacesMessageId: target._id,
      ...(sectionId ? { sectionId } : {}),
      style,
    }
  }
  // Without a rewind, only a section can be taught again: the recap and
  // replies without a section have no place in the outline to keep.
  if (!again) throw new Error("This reply can't be taught again")
  // A reply already shown in an earlier reply's place keeps that place.
  return {
    replacedMessageIds: [],
    originalMessage: again.request,
    tutorMessage: again.instruction,
    replacesMessageId: slotId,
    sectionId,
    style,
  }
}

/** Saves what the learner attached, after checking that it belongs to them and this chat. */
async function saveAttachments(
  ctx: Pick<MutationCtx, "db">,
  { args, chat, clientMessageId, now }: OpenedTurn,
  chatId: Id<"workspaceChats">
): Promise<void> {
  const expectedProjectId = chat?.projectId ?? args.projectId
  for (const attachment of args.attachments) {
    const document = attachment.documentId
      ? await ctx.db.get(attachment.documentId)
      : null
    if (attachment.documentId) {
      if (!document) throw new Error("File attachment was not found")
      const projectOwned =
        Boolean(expectedProjectId) && document.projectId === expectedProjectId
      const chatOwned = Boolean(chat) && document.chatId === chat!._id
      const draftOwned =
        !document.projectId &&
        !document.chatId &&
        Boolean(attachment.ownerToken) &&
        document.ownerToken === attachment.ownerToken
      if (!projectOwned && !chatOwned && !draftOwned)
        throw new Error("File does not belong to this chat")
      if (attachment.kind !== "file" && attachment.kind !== "link")
        throw new Error("Invalid file attachment")
      if (draftOwned) await ctx.db.patch(document._id, { chatId })
    }
    const label = boundedText(attachment.label, "Attachment label", 255)
    const text =
      cutText(
        attachment.text?.trim() || document?.text.trim() || "",
        MAX_ATTACHMENT_CHARACTERS
      ) || undefined
    const mimeType =
      attachment.mimeType ??
      (document?.mimeType === "image/png" ||
      document?.mimeType === "image/jpeg" ||
      document?.mimeType === "image/webp" ||
      document?.mimeType === "image/gif"
        ? document.mimeType
        : undefined)
    if (attachment.kind === "project" && !attachment.projectId)
      throw new Error("Project attachment is invalid")
    if (attachment.kind === "card") {
      if (!attachment.projectId || !attachment.itemId)
        throw new Error("Card attachment is invalid")
      const item = await ctx.db.get(attachment.itemId)
      if (!item || item.projectId !== attachment.projectId)
        throw new Error("Card attachment does not belong to its project")
      if (!chat && args.projectId && attachment.projectId !== args.projectId)
        throw new Error("Card attachment does not belong to the chat project")
      if (text) throw new Error("Card attachment text is not allowed")
    }
    if (attachment.kind !== "project" && attachment.kind !== "card" && !text)
      throw new Error("Attachment text is required")
    await ctx.db.insert("workspaceChatAttachments", {
      ...(attachment.documentId ? { documentId: attachment.documentId } : {}),
      chatId,
      clientMessageId,
      kind: attachment.kind,
      label,
      ...(mimeType ? { mimeType } : {}),
      ...(attachment.projectId ? { projectId: attachment.projectId } : {}),
      ...(attachment.itemId ? { itemId: attachment.itemId } : {}),
      ...(text ? { text } : {}),
      ...(attachment.url ? { url: attachment.url } : {}),
      ...(attachment.mention ? { mention: attachment.mention } : {}),
      createdAt: now,
    })
  }
}

/**
 * Answers a new message, creating its chat when it has none, or teaches a
 * reply again.
 *
 * @param redo - How the reply is taught again, if that is what was asked.
 */
async function answerMessage(
  ctx: Pick<MutationCtx, "db">,
  turn: OpenedTurn,
  redo: TurnRedo | undefined
) {
  const { args, chat, now, selection, priorMessages } = turn
  const message = args.message.trim()
  const initialTitle = chat ? undefined : titleForMessage(message, args.attachments)
  const access = args.access ?? (await newChatAccess(ctx))
  const chatId =
    chat?._id ??
    (await ctx.db.insert("workspaceChats", {
      ...(args.projectId ? { projectId: args.projectId } : {}),
      title: initialTitle!,
      isUnread: false,
      isPinned: false,
      ...(args.folderId ? { workspaceFolderId: args.folderId } : {}),
      agentAccess: access,
      agentAutonomy: chatAutonomy(access),
      status: "idle",
      ...selection,
      createdAt: now,
      updatedAt: now,
    }))
  await saveAttachments(ctx, turn, chatId)
  const annotations = args.annotations?.map((annotation) => ({
    id: boundedText(annotation.id, "Annotation ID", 200),
    ...(annotation.number !== undefined ? { number: annotation.number } : {}),
    messageId: boundedText(annotation.messageId, "Annotated message ID", 200),
    selectedText: boundedText(annotation.selectedText, "Quoted text", 4_000),
    note: boundedText(annotation.note, "Annotation note", 4_000),
    createdAt: annotation.createdAt ?? now,
  }))
  const assistantMessageId = await saveMessages(
    ctx,
    turn,
    chatId,
    redo?.originalMessage ?? message,
    { annotations, redo }
  )
  const started = await startReply(ctx, turn, {
    chatId,
    assistantMessageId,
    resumes: true,
    // A branch copies its source's runtime session on its first turn, and a
    // chat with an edited message copies its own from before that message.
    fork:
      chat && !(chat.providerSessionId ?? chat.codexThreadId)
        ? chat.forkSource
        : undefined,
    context: teachContextPlan(chat, selection.providerId, priorMessages),
    redo,
    replay: priorMessages,
  })
  return { ...started, ...(initialTitle !== undefined ? { initialTitle } : {}) }
}

/**
 * Creates or resumes a chat and saves the learner's message and an empty
 * reply, before the provider starts.
 *
 * @returns The reply to write to, and how to run its turn.
 * @throws When the chat can't take the turn; nothing is saved then.
 */
export async function startChatTurn(
  ctx: Pick<MutationCtx, "db">,
  args: StartTurnArgs
) {
  const turn = await openTurn(ctx, args)
  if (args.continuationOf && turn.chat)
    return continueReply(ctx, turn, turn.chat, args.continuationOf)
  const redo = args.redoOf
    ? await planRedo(ctx, turn, args.redoOf, args.redoStyle!)
    : undefined
  return answerMessage(ctx, turn, redo)
}
