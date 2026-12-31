/**
 * Starts a conversation again from an earlier point: a branch copies a chat up
 * to one of its replies, and an edited message takes its chat back to before the
 * original. Both carry on in a copy of the runtime session when they can.
 */

import type { MutationCtx } from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import { chatAutonomy } from "../lib/chat-access"
import { cutText } from "../lib/cut-text"
import { providerThreadFeatures } from "../lib/provider-thread-features"
import { branchedVizVersions, vizAttachmentPage, vizPages } from "../lib/viz-pages"
import { chatAccessFor, newChatAccess } from "./ai_provider_settings"
import { persistedChatProvider, titleForMessage } from "./chatFields"
import { queueRuntimeThreadDeletion, runtimeThreadOf } from "./runtimeThreads"
import { chatVizStates } from "./vizStates"

/** Maximum messages copied into a user-created chat branch. */
const MAX_BRANCH_MESSAGES = 200
/** Maximum attachments copied into a user-created chat branch. */
const MAX_BRANCH_ATTACHMENTS = 100

/** Adds a compact branch marker without exceeding the chat title bound. */
function titleForBranch(title: string): string {
  const suffix = " · branch"
  return `${cutText(title, 64 - suffix.length).trimEnd()}${suffix}`
}

/** Finds the interactive pages in saved messages. */
function pagesOf(messages: readonly Doc<"workspaceChatMessages">[]) {
  return vizPages(messages.map(({ _id, role, content, status }) => ({ id: _id, role, content, status })))
}

/**
 * Finds the runtime session to copy so that a conversation carries on from one
 * of its replies, instead of replaying the transcript.
 *
 * @param sessionId - The session that reply was written in.
 * @param reply - The last reply to keep; one that stopped early can't be copied through.
 * @returns The copy to make, or undefined when the transcript has to be replayed.
 */
function forkThrough(
  chat: Doc<"workspaceChats">,
  sessionId: string | undefined,
  reply: Doc<"workspaceChatMessages"> | undefined
): Doc<"workspaceChats">["forkSource"] {
  const provider = persistedChatProvider(chat)
  const throughTurnId = reply?.providerTurnId ?? reply?.codexTurnId
  return provider &&
    sessionId &&
    throughTurnId &&
    reply?.status === "completed" &&
    providerThreadFeatures(provider).fork
    ? { sessionId, throughTurnId }
    : undefined
}

/**
 * Takes a chat back to just before one of the learner's messages, which an
 * edited version is about to replace. The message and everything after it go,
 * with what was attached to them and what later replies did to interactive
 * pages. Files, links, cards and projects sent with the message stay with its
 * edited version. The browser sends its mentions again, and its pages if it
 * still knows of any use of them; a page it doesn't send stays as it was. Quiz
 * answers, saved questions and labs from the replies that go are kept.
 *
 * The next turn copies the chat's runtime session from before the message, or
 * replays what is left of the transcript, so the model doesn't remember what
 * was removed.
 *
 * @param edited - The edited message: its ID, which the kept attachments move to, and what it brings.
 * @returns Whether the message was the first, and the chat still had its words for a title.
 * @throws When there is no such message, it isn't the learner's, or it is in a lesson.
 */
export async function takeBackForEdit(
  ctx: MutationCtx,
  chatId: Id<"workspaceChats">,
  messageId: Id<"workspaceChatMessages">,
  edited: { clientMessageId: string; attachments: readonly { text?: string }[] }
): Promise<{ titled: boolean }> {
  const chat = await ctx.db.get(chatId)
  const messages = await ctx.db
    .query("workspaceChatMessages")
    .withIndex("by_chat_createdAt", (index) => index.eq("chatId", chatId))
    .order("asc")
    .collect()
  const targetIndex = messages.findIndex((message) => message._id === messageId)
  const target = messages[targetIndex]
  if (!chat || !target) throw new Error("That message is no longer in this chat")
  if (target.role !== "user") throw new Error("Only your own messages can be edited")
  if (chat.purpose === "teach") throw new Error("Messages in a lesson can't be edited")
  const kept = messages.slice(0, targetIndex)
  const removed = messages.slice(targetIndex)

  const removedIds = new Set(removed.map((message) => message.clientMessageId))
  const attachments = await ctx.db
    .query("workspaceChatAttachments")
    .withIndex("by_chat_createdAt", (index) => index.eq("chatId", chatId))
    .collect()
  const sentWithIt = attachments.filter(
    (attachment) => attachment.clientMessageId === target.clientMessageId
  )
  const titled = targetIndex === 0 && chat.title === titleForMessage(target.content, sentWithIt)
  /** Whether the edited message brings anything that only a replayed transcript sends. */
  let bringsContext = false
  const sentAgain = new Set(edited.attachments.map(({ text }) => vizAttachmentPage(text)))
  for (const attachment of attachments) {
    if (!removedIds.has(attachment.clientMessageId)) continue
    const page = vizAttachmentPage(attachment.text)
    if (
      attachment.clientMessageId === target.clientMessageId &&
      !attachment.mention &&
      !(page !== undefined && sentAgain.has(page))
    ) {
      await ctx.db.patch(attachment._id, {
        clientMessageId: edited.clientMessageId,
        createdAt: Date.now(),
      })
      // An attached project is searched again on every turn.
      if (attachment.kind !== "project") bringsContext = true
    } else await ctx.db.delete(attachment._id)
  }

  // Pages go back to how the replies that are left made them, keeping the learner's place.
  const states = await chatVizStates(ctx, chatId)
  if (states.length) {
    const versions = branchedVizVersions(pagesOf(messages), pagesOf(kept))
    for (const { _id, key, version: saved } of states) {
      const version = versions(key, saved)
      if (version === undefined) await ctx.db.delete(_id)
      else if (version !== saved) await ctx.db.patch(_id, { version })
    }
  }
  for (const message of removed) await ctx.db.delete(message._id)

  const provider = persistedChatProvider(chat)
  // An edit whose turn never reached the runtime leaves the thread from before it, which still fits.
  const thread = runtimeThreadOf(chat) ?? chat.replacedThread
  const forkSource =
    bringsContext || thread?.providerId !== provider
      ? undefined
      : forkThrough(
          chat,
          thread?.threadId,
          kept.findLast((message) => message.role === "assistant")
        )
  // A provider handoff that hasn't run yet would carry over what was just removed.
  if (chat.providerHandoff)
    await queueRuntimeThreadDeletion(ctx, { providerHandoff: chat.providerHandoff })
  await ctx.db.patch(chat._id, {
    // An older Codex chat is only known as one by the thread it is about to lose.
    ...(provider ? { providerId: provider } : {}),
    providerSessionId: undefined,
    codexThreadId: undefined,
    codexContextReady: false,
    providerHandoff: undefined,
    forkSource,
    replacedThread: thread,
  })
  return { titled }
}

/**
 * Copies a chat into a new one, up to and including one of its replies, without
 * altering it: messages, attachments, uploads and interactive pages.
 *
 * @throws When the chat is replying or too long, or the message isn't a finished reply in it.
 */
export async function branchChat(
  ctx: MutationCtx,
  args: { chatId: Id<"workspaceChats">; messageId: Id<"workspaceChatMessages"> }
): Promise<{ chatId: Id<"workspaceChats"> }> {
  const chat = await ctx.db.get(args.chatId)
  const target = await ctx.db.get(args.messageId)
  if (!chat || !target || target.chatId !== chat._id)
    throw new Error("Chat message was not found")
  if (chat.status === "running")
    throw new Error("Pause the active reply before branching")
  if (target.role !== "assistant")
    throw new Error("A response branch must end with an assistant message")
  if (target.status === "running")
    throw new Error("Wait for the message to finish")

  const sourceMessages = await ctx.db
    .query("workspaceChatMessages")
    .withIndex("by_chat_createdAt", (index) => index.eq("chatId", chat._id))
    .order("asc")
    .take(MAX_BRANCH_MESSAGES + 1)
  if (sourceMessages.length > MAX_BRANCH_MESSAGES)
    throw new Error("This chat is too long to branch")
  const targetIndex = sourceMessages.findIndex(
    (message) => message._id === target._id
  )
  if (targetIndex < 0) throw new Error("Chat message was not found")
  const selectedMessages = sourceMessages.slice(0, targetIndex + 1)
  const sourceAttachments = await ctx.db
    .query("workspaceChatAttachments")
    .withIndex("by_chat_createdAt", (index) => index.eq("chatId", chat._id))
    .order("asc")
    // A message can also carry the state of a page, which is small and isn't counted, and what it
    // mentions, which only the limit on everything together holds back.
    .take(MAX_BRANCH_ATTACHMENTS + MAX_BRANCH_MESSAGES)
  if (
    sourceAttachments.filter(({ text, mention }) => !mention && !vizAttachmentPage(text)).length >
      MAX_BRANCH_ATTACHMENTS ||
    sourceAttachments.length === MAX_BRANCH_ATTACHMENTS + MAX_BRANCH_MESSAGES
  )
    throw new Error("This chat has too much context to branch")

  // The branch copies the source's runtime session through the last kept
  // reply when it can, instead of replaying the transcript. Claude Code keeps
  // sessions per folder, so it forks only where the branch shares the
  // source's folder; Codex resumes a copied thread from any folder.
  const sharesFolder = !chat.workingProjectId && chat.purpose !== "teach"
  const forkSource =
    chat.codexContextReady === true &&
    (persistedChatProvider(chat) === "codex" || sharesFolder)
      ? forkThrough(chat, chat.providerSessionId ?? chat.codexThreadId, target)
      : undefined
  const now = Date.now()
  // A branch of a lesson is an ordinary chat, which starts as a new one does.
  const agentAccess =
    chat.purpose === "teach"
      ? await newChatAccess(ctx)
      : await chatAccessFor(ctx, chat)
  const branchId = await ctx.db.insert("workspaceChats", {
    ...(chat.projectId ? { projectId: chat.projectId } : {}),
    ...(chat.isAutoFiled ? { isAutoFiled: true } : {}),
    ...(chat.isTakenOut ? { isTakenOut: true } : {}),
    ...(chat.workingProjectId ? { workingProjectId: chat.workingProjectId } : {}),
    agentAccess,
    agentAutonomy: chatAutonomy(agentAccess),
    // Its session is a copy of this chat's, so it was told the same.
    agentSessionFull: chat.agentSessionFull ?? chat.agentAutonomy === "full",
    title: titleForBranch(chat.title),
    isUnread: false,
    isPinned: false,
    branchedFromChatId: chat._id,
    branchedFromMessageId: target._id,
    ...(chat.providerId ? { providerId: chat.providerId } : {}),
    ...(chat.providerInstanceId
      ? { providerInstanceId: chat.providerInstanceId }
      : {}),
    ...(chat.providerModel ? { providerModel: chat.providerModel } : {}),
    ...(chat.providerEffort ? { providerEffort: chat.providerEffort } : {}),
    codexContextReady: false,
    workspaceFolderId: chat.workspaceFolderId ?? chat._id,
    ...(forkSource ? { forkSource } : {}),
    status: "idle",
    createdAt: now,
    updatedAt: now,
  })
  const clientMessageIds = new Map<string, string>()
  for (const [index, message] of selectedMessages.entries()) {
    const branchClientMessageId =
      clientMessageIds.get(message.clientMessageId) ??
      `branch:${branchId}:${clientMessageIds.size}`
    clientMessageIds.set(message.clientMessageId, branchClientMessageId)
    await ctx.db.insert("workspaceChatMessages", {
      chatId: branchId,
      clientMessageId: branchClientMessageId,
      role: message.role,
      content: message.content,
      ...(message.thought ? { thought: message.thought } : {}),
      ...(message.providerEvents
        ? { providerEvents: message.providerEvents }
        : {}),
      ...(message.agentRequests
        ? { agentRequests: message.agentRequests.filter((request) => request.status !== "pending") }
        : {}),
      ...(message.durationMs !== undefined
        ? { durationMs: message.durationMs }
        : {}),
      ...(message.citations ? { citations: message.citations } : {}),
      ...(message.annotations ? { annotations: message.annotations } : {}),
      ...(message.steeringNotes ? { steeringNotes: message.steeringNotes } : {}),
      status: message.status === "running" ? "failed" : message.status,
      createdAt: now + index,
      updatedAt: now,
    })
  }
  const branchDocuments = new Map<Id<"chatDocuments">, Id<"chatDocuments">>()
  for (const attachment of sourceAttachments) {
    const branchClientMessageId = clientMessageIds.get(
      attachment.clientMessageId
    )
    if (!branchClientMessageId) continue
    let documentId = attachment.documentId
    if (documentId) {
      const sourceDocumentId = documentId
      const existing = branchDocuments.get(sourceDocumentId)
      if (existing) documentId = existing
      else {
        const document = await ctx.db.get(documentId)
        if (!document) continue
        documentId = await ctx.db.insert("chatDocuments", {
          ...(document.projectId ? { projectId: document.projectId } : {}),
          ...(document.ownerToken ? { ownerToken: document.ownerToken } : {}),
          chatId: branchId,
          filename: document.filename,
          relativeKey: document.relativeKey,
          ...(document.textKey ? { textKey: document.textKey } : {}),
          mimeType: document.mimeType,
          text: document.text,
          sizeBytes: document.sizeBytes,
          createdAt: now,
        })
        branchDocuments.set(sourceDocumentId, documentId)
      }
    }
    await ctx.db.insert("workspaceChatAttachments", {
      ...(documentId ? { documentId } : {}),
      chatId: branchId,
      clientMessageId: branchClientMessageId,
      kind: attachment.kind,
      label: attachment.label,
      ...(attachment.mimeType ? { mimeType: attachment.mimeType } : {}),
      ...(attachment.projectId ? { projectId: attachment.projectId } : {}),
      ...(attachment.itemId ? { itemId: attachment.itemId } : {}),
      ...(attachment.text ? { text: attachment.text } : {}),
      ...(attachment.url ? { url: attachment.url } : {}),
      ...(attachment.mention ? { mention: attachment.mention } : {}),
      createdAt: now,
    })
  }
  // Pages open in the branch as the learner left them here.
  const versions = branchedVizVersions(
    pagesOf(sourceMessages),
    pagesOf(selectedMessages)
  )
  const lastAskedAt =
    selectedMessages.findLast(({ role }) => role === "user")?.createdAt ?? 0
  for (const { key, version: saved, state, note, updatedAt } of await chatVizStates(ctx, chat._id)) {
    const version = versions(key, saved)
    if (version)
      await ctx.db.insert("vizStates", {
        chatId: branchId,
        key,
        version,
        state,
        ...(note ? { note } : {}),
        // Before or after the copied messages, as it was, so what the tutor hasn't been told about
        // still goes with the next message.
        updatedAt: updatedAt > lastAskedAt ? now + selectedMessages.length : now - 1,
      })
  }
  return { chatId: branchId }
}
