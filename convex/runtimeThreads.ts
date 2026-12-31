/**
 * Keeps the Codex and Claude Code threads behind Blitz's chats in step with the
 * chats: which thread a chat runs on, and the queued renames and deletions the
 * background worker carries out (`runtimeThreadJobs` in `convex/workspaceChats.ts`).
 */

import type { MutationCtx } from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import { boundedText, persistedChatProvider } from "./chatFields"

/** Runtimes whose threads can be renamed and deleted from here. OpenCode cannot. */
export const TIDY_PROVIDERS = new Set(["codex", "claude-code"])

/** Longest title given to a runtime thread. */
const RUNTIME_TITLE_CHARS = 120

/** Returns the Codex or Claude Code thread a chat runs on, if it has one. */
export function runtimeThreadOf(
  chat: Partial<Doc<"workspaceChats">>
): { providerId: string; threadId: string } | undefined {
  const providerId = persistedChatProvider(chat)
  const threadId = chat.providerSessionId || chat.codexThreadId
  return providerId && threadId && TIDY_PROVIDERS.has(providerId)
    ? { providerId, threadId }
    : undefined
}

/** Removes every queued job for one runtime thread. */
async function clearRuntimeThreadJobs(
  ctx: MutationCtx,
  threadId: string,
  kind?: "rename" | "delete"
): Promise<void> {
  const jobs = await ctx.db
    .query("runtimeThreadJobs")
    .withIndex("by_thread", (index) => index.eq("threadId", threadId))
    .take(50)
  for (const job of jobs)
    if (!kind || job.kind === kind) await ctx.db.delete(job._id)
}

/**
 * Queues giving a chat's runtime thread the chat's title, so the Codex and
 * Claude apps show it instead of the first prompt. A newer title replaces a
 * queued one. Does nothing for a chat without a Codex or Claude Code thread.
 */
export async function queueRuntimeThreadRename(
  ctx: MutationCtx,
  chat: Doc<"workspaceChats">
): Promise<void> {
  const thread = runtimeThreadOf(chat)
  if (!thread || !chat.title.trim()) return
  await clearRuntimeThreadJobs(ctx, thread.threadId, "rename")
  // A Teach session and a project agent run in the project's folder, and a
  // branch in the folder of the chat it was branched from.
  const projectId =
    chat.purpose === "teach" ? chat.projectId : chat.workingProjectId
  await ctx.db.insert("runtimeThreadJobs", {
    kind: "rename",
    ...thread,
    chatId: chat.workspaceFolderId ?? chat._id,
    ...(projectId ? { projectId } : {}),
    title: chat.title.trim().slice(0, RUNTIME_TITLE_CHARS),
    attempts: 0,
    createdAt: Date.now(),
  })
}

/**
 * Queues deleting a removed chat's runtime threads, so its sessions do not
 * stay behind in the Codex or Claude app: the chat's own thread, the one a
 * usage-limit handoff left waiting to be carried over, and the one an edited
 * message left behind. Pending renames are dropped. Shared with project
 * deletion in `convex/projects.ts`.
 */
export async function queueRuntimeThreadDeletion(
  ctx: MutationCtx,
  chat: Partial<Doc<"workspaceChats">>
): Promise<void> {
  const handoff = chat.providerHandoff
  const threads = [
    runtimeThreadOf(chat),
    handoff?.fromSessionId && TIDY_PROVIDERS.has(handoff.fromProviderId)
      ? { providerId: handoff.fromProviderId, threadId: handoff.fromSessionId }
      : undefined,
    chat.replacedThread,
  ]
  for (const thread of threads) {
    if (!thread) continue
    await clearRuntimeThreadJobs(ctx, thread.threadId)
    await ctx.db.insert("runtimeThreadJobs", {
      kind: "delete",
      ...thread,
      attempts: 0,
      createdAt: Date.now(),
    })
  }
}

/**
 * Throws away the section written ahead for a lesson, with the session it was
 * written in. Does nothing for a chat without one.
 */
export async function dropPreparedSection(
  ctx: MutationCtx,
  chatId: Id<"workspaceChats">
): Promise<void> {
  const sections = await ctx.db
    .query("preparedSections")
    .withIndex("by_chat", (index) => index.eq("chatId", chatId))
    .take(10)
  for (const { _id, providerId, providerSessionId } of sections) {
    await queueRuntimeThreadDeletion(ctx, { providerId, providerSessionId })
    await ctx.db.delete(_id)
  }
}

/**
 * Queues deleting a thread a chat has left behind. A branch that hasn't run yet
 * may still have to copy it; it is then handed to that branch, which does the
 * same once it has run.
 */
export async function releaseThread(
  ctx: MutationCtx,
  chatId: Id<"workspaceChats">,
  thread: NonNullable<Doc<"workspaceChats">["replacedThread"]>
): Promise<void> {
  const waiting = await ctx.db
    .query("workspaceChats")
    .withIndex("by_fork_session", (index) => index.eq("forkSource.sessionId", thread.threadId))
    .collect()
  const branch = waiting.find(({ _id }) => _id !== chatId)
  if (branch) await ctx.db.patch(branch._id, { replacedThread: thread })
  else await queueRuntimeThreadDeletion(ctx, { replacedThread: thread })
}

/**
 * Gives the replies a copied session came with their new turn IDs. Claude Code
 * renames a copy's turns, so the saved ones would find nothing in it.
 */
export async function renameCopiedTurns(
  ctx: MutationCtx,
  chatId: Id<"workspaceChats">,
  copiedTurns: readonly { from: string; to: string }[]
): Promise<void> {
  const copies = new Map(copiedTurns.map(({ from, to }) => [from, to]))
  const earlier = await ctx.db
    .query("workspaceChatMessages")
    .withIndex("by_chat_createdAt", (index) => index.eq("chatId", chatId))
    .collect()
  for (const { _id, providerTurnId: saved, codexTurnId } of earlier) {
    const copy = copies.get(saved ?? codexTurnId ?? "")
    if (copy)
      await ctx.db.patch(_id, { providerTurnId: boundedText(copy, "Provider turn ID", 200) })
  }
}

/**
 * Moves a lesson into the copy of its session that its next section was written
 * in: the session it leaves is deleted, and the copy takes the chat's title.
 * The caller saves the new session's ID.
 */
export async function adoptThread(
  ctx: MutationCtx,
  chat: Doc<"workspaceChats">,
  providerId: string,
  providerSessionId: string
): Promise<void> {
  const left = runtimeThreadOf(chat)
  if (left && left.threadId !== providerSessionId) await releaseThread(ctx, chat._id, left)
  await queueRuntimeThreadRename(ctx, { ...chat, providerId, providerSessionId })
}
