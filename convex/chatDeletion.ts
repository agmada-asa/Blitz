/**
 * Deletes chats whole or not at all: gathers every row a chat owns before
 * anything is written, refuses one that is too large or still opening its
 * runtime thread, then deletes the rows and queues the cleanup. Shared by chat,
 * project and share deletion.
 */

import { ConvexError } from "convex/values"

import { internal } from "./_generated/api"
import type { MutationCtx } from "./_generated/server"
import type { Doc, Id, TableNames } from "./_generated/dataModel"
import { turnIsStale } from "./chatFields"
import { dropPreparedSection, queueRuntimeThreadDeletion, TIDY_PROVIDERS } from "./runtimeThreads"

/** Most rows a deletion reads from one index; a larger group refuses the whole deletion. */
const DELETE_GROUP_LIMIT = 2_000
/** Most rows one deletion removes, kept well inside Convex's per-transaction limits. */
const DELETE_TOTAL_LIMIT = 8_000

/**
 * Rows one atomic deletion will remove, gathered before anything is written so
 * an oversized chat or project is refused whole instead of deleted in part.
 * Shared with project deletion in `convex/projects.ts`.
 */
export type DeletionPlan = {
  /** Learner-facing reason given when the deletion is over a limit. */
  refusal: string
  /** Learner-facing reason given when a planned chat's reply is still starting. */
  starting: string
  /** Every planned row; a set, so a row reached twice is deleted once. */
  rows: Set<Id<TableNames>>
  /** Planned chats, whose runtime threads are queued for deletion. */
  chats: Doc<"workspaceChats">[]
}

/**
 * Starts an empty deletion plan that refuses with `refusal` when it grows too
 * large, and with `starting` when a chat it plans is still opening its
 * runtime thread (see `awaitingThreadBind`).
 */
export function deletionPlan(
  refusal: string,
  starting = "This chat's reply is still starting. Try again in a few seconds."
): DeletionPlan {
  return { refusal, starting, rows: new Set(), chats: [] }
}

/**
 * Whether a chat's live turn may have opened a Codex or Claude Code thread
 * whose ID `bindTurn` has not saved yet. Deletion can only clean up the
 * threads a chat records, and a bind that arrives after the chat is gone is
 * rejected, so deleting now would leave that thread behind in the runtime's
 * app. Provider IDs from the turn handler are never trusted for cleanup on
 * their own, so the deletion waits for the bind instead.
 *
 * A turn counts as unbound until its reply records a provider turn ID, and
 * while the chat has no saved thread or still waits on a branch's fork or a
 * handoff, which `bindTurn` clears. A turn that `turnIsStale` is
 * treated as dead, so a chat stranded before its bind can still be deleted.
 */
async function awaitingThreadBind(
  ctx: Pick<MutationCtx, "db">,
  chat: Doc<"workspaceChats">,
  now: number
): Promise<boolean> {
  if (
    chat.status !== "running" ||
    !chat.activeMessageId ||
    // Other runtimes' threads are never tidied, so there is nothing to wait for.
    (chat.providerId !== undefined && !TIDY_PROVIDERS.has(chat.providerId))
  )
    return false
  const active = await ctx.db.get(chat.activeMessageId)
  if (!active || active.status !== "running" || turnIsStale(chat, active, now))
    return false
  const turnBound =
    active.providerTurnId !== undefined || active.codexTurnId !== undefined
  const threadSaved = Boolean(chat.providerSessionId || chat.codexThreadId)
  return (
    !turnBound ||
    !threadSaved ||
    chat.forkSource !== undefined ||
    chat.providerHandoff !== undefined
  )
}

/**
 * Reads one indexed group and plans all of it.
 *
 * @returns The planned rows, so callers can follow what they own.
 * @throws ConvexError with the plan's refusal when the group or the plan is
 *   over its limit. Nothing has been written yet, so the mutation rolls back.
 */
export async function planRows<Row extends { _id: Id<TableNames> }>(
  plan: DeletionPlan,
  query: { take(count: number): Promise<Row[]> }
): Promise<Row[]> {
  const group = await query.take(DELETE_GROUP_LIMIT + 1)
  const added = group.filter((row) => !plan.rows.has(row._id)).length
  if (
    group.length > DELETE_GROUP_LIMIT ||
    plan.rows.size + added > DELETE_TOTAL_LIMIT
  )
    throw new ConvexError(plan.refusal)
  for (const row of group) plan.rows.add(row._id)
  return group
}

/**
 * Plans a chat with its messages, context attachments and page states. Its uploads are
 * purged once the deletion commits (`purgeChatUploads`).
 *
 * @throws ConvexError with the plan's `starting` reason while the chat's reply
 *   is still opening a runtime thread, so the whole deletion is refused.
 */
export async function planChat(
  ctx: MutationCtx,
  plan: DeletionPlan,
  chat: Doc<"workspaceChats">
): Promise<void> {
  if (await awaitingThreadBind(ctx, chat, Date.now()))
    throw new ConvexError(plan.starting)
  const chatId = chat._id
  // The chat row counts toward the limit like its children.
  await planRows(plan, { take: async () => [chat] })
  plan.chats.push(chat)
  await planRows(
    plan,
    ctx.db
      .query("workspaceChatMessages")
      .withIndex("by_chat_createdAt", (index) => index.eq("chatId", chatId))
  )
  await planRows(
    plan,
    ctx.db
      .query("workspaceChatAttachments")
      .withIndex("by_chat_createdAt", (index) => index.eq("chatId", chatId))
  )
  await planRows(
    plan,
    ctx.db
      .query("receivedLessonParts")
      .withIndex("by_chat_section", (index) => index.eq("chatId", chatId))
  )
  await planRows(
    plan,
    ctx.db
      .query("vizStates")
      .withIndex("by_chat_key", (index) => index.eq("chatId", chatId))
  )
}

/**
 * Queues runtime thread cleanup and the upload purge for the planned chats,
 * then deletes every planned row.
 */
export async function runDeletion(
  ctx: MutationCtx,
  plan: DeletionPlan
): Promise<void> {
  for (const chat of plan.chats) {
    await queueRuntimeThreadDeletion(ctx, chat)
    await dropPreparedSection(ctx, chat._id)
  }
  for (const id of plan.rows) await ctx.db.delete(id)
  if (plan.chats.length)
    await ctx.scheduler.runAfter(0, internal.workspaceChats.purgeChatUploads, {
      chatIds: plan.chats.map((chat) => chat._id),
      cursor: null,
    })
}
