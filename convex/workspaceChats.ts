/** Persists general Blitz chats, messages, attachments, and streaming progress. */

import { internal } from "./_generated/api"
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server"
import type { Doc, Id, TableNames } from "./_generated/dataModel"
import { ConvexError, v } from "convex/values"
import { AUTO_AI_MODEL } from "../lib/ai-model-settings"
import { chatAutonomy } from "../lib/chat-access"
import { cutText } from "../lib/cut-text"
import {
  MAX_PROVIDER_ACTIVITY_DETAIL,
  MAX_PROVIDER_ACTIVITY_EVENTS,
  MAX_PROVIDER_ACTIVITY_TITLE,
} from "../lib/provider-activity"
import { isHandoffReason } from "../lib/provider-handoff"
import { providerThreadFeatures } from "../lib/provider-thread-features"
import { addTurnNotice } from "../lib/turn-notices"
import { branchedVizVersions, vizAttachmentError, vizAttachmentPage, vizPages } from "../lib/viz-pages"
import {
  boundedText,
  CHAT_HEARTBEAT_MS,
  COMPACTION_LEASE_MS,
  messageView,
  persistedChatProvider,
  providerSelection,
  startTurnFields,
  titleForMessage,
  turnIsStale,
} from "./chatFields"
import { chatAccessFor, newChatAccess } from "./ai_provider_settings"
import { startChatTurn } from "./chatTurns"
import {
  contextUsageFields,
  providerEventFields,
  turnNoticeFields,
} from "./teachFields"
import { chatVizStates } from "./vizStates"

/** Maximum assistant reply retained for one persisted message. */
export const MAX_REPLY_LENGTH = 250_000
/** Maximum messages copied into a user-created chat branch. */
const MAX_BRANCH_MESSAGES = 200
/** Maximum attachments copied into a user-created chat branch. */
const MAX_BRANCH_ATTACHMENTS = 100
/** Compactions kept on one chat; older records are dropped. */
const MAX_CONTEXT_COMPACTIONS = 20

/** Runtimes whose threads can be renamed and deleted from here. OpenCode cannot. */
const TIDY_PROVIDERS = new Set(["codex", "claude-code"])

/** Longest title given to a runtime thread. */
const RUNTIME_TITLE_CHARS = 120

/** Failed attempts after which a runtime thread job is dropped. */
const MAX_RUNTIME_JOB_ATTEMPTS = 3

/** Returns the Codex or Claude Code thread a chat runs on, if it has one. */
function runtimeThreadOf(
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
async function queueRuntimeThreadRename(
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

/** Lists the oldest runtime thread jobs for the background worker. */
export const runtimeThreadJobs = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    const jobs = await ctx.db
      .query("runtimeThreadJobs")
      .withIndex("by_createdAt")
      .take(Math.min(Math.max(1, Math.round(limit ?? 10)), 50))
    return jobs.map((job) => ({
      jobId: job._id,
      kind: job.kind,
      providerId: job.providerId,
      threadId: job.threadId,
      ...(job.chatId ? { chatId: job.chatId } : {}),
      ...(job.projectId ? { projectId: job.projectId } : {}),
      ...(job.title ? { title: job.title } : {}),
    }))
  },
})

/**
 * Records the outcome of one runtime thread job: done jobs are removed, and a
 * failed one is retried later until it has failed three times.
 */
export const finishRuntimeThreadJob = mutation({
  args: { jobId: v.id("runtimeThreadJobs"), failed: v.optional(v.boolean()) },
  handler: async (ctx, { jobId, failed }) => {
    const job = await ctx.db.get(jobId)
    if (!job) return
    if (!failed || job.attempts + 1 >= MAX_RUNTIME_JOB_ATTEMPTS)
      await ctx.db.delete(jobId)
    // Moving it to the back of the queue lets other jobs go first.
    else
      await ctx.db.patch(jobId, {
        attempts: job.attempts + 1,
        createdAt: Date.now(),
      })
  },
})

/** Accepts failure categories like `turn-failed` without free text. */
const FAILURE_REASON_PATTERN = /^[a-z][a-z0-9-]{0,63}$/

/** Bounds the stored diagnostic so a verbose provider error stays small. */
const MAX_FAILURE_DETAIL_LENGTH = 500

/** Adds a compact branch marker without exceeding the chat title bound. */
function titleForBranch(title: string): string {
  const suffix = " · branch"
  return `${cutText(title, 64 - suffix.length).trimEnd()}${suffix}`
}

/** Returns chat summaries in most-recently-active order for the history sidebar. */
export const list = query({
  args: {
    archived: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const wantArchived = args.archived === true
    let chats: Doc<"workspaceChats">[]
    if (wantArchived) {
      chats = await ctx.db
        .query("workspaceChats")
        .withIndex("by_archived_updatedAt", (index) =>
          index.eq("isArchived", true)
        )
        .order("desc")
        .take(60)
      chats = chats.filter((chat) => chat.purpose !== "teach")
    } else {
      const [pinnedChats, recentChats] = await Promise.all([
        ctx.db
          .query("workspaceChats")
          .withIndex("by_pinned_updatedAt", (index) =>
            index.eq("isPinned", true)
          )
          .order("desc")
          .take(60),
        ctx.db
          .query("workspaceChats")
          .withIndex("by_updatedAt")
          .order("desc")
          .take(60),
      ])
      const seen = new Set<Id<"workspaceChats">>()
      chats = [...pinnedChats, ...recentChats].filter((chat) => {
        // Teach sessions live on their unit's Learn screen, not in chat history.
        if (chat.purpose === "teach") return false
        if (chat.isArchived) return false
        if (seen.has(chat._id)) return false
        seen.add(chat._id)
        return true
      })
    }
    const projectIds = [
      ...new Set(
        chats
          .map((c) => c.projectId)
          .filter((id): id is Id<"projects"> => Boolean(id))
      ),
    ]
    const projectDocs = await Promise.all(
      projectIds.map((id) => ctx.db.get(id))
    )
    const projectMap = new Map(
      projectDocs
        .filter((p): p is Doc<"projects"> => p !== null)
        .map((p) => [p._id, p.title])
    )
    return chats.slice(0, 60).map((chat) => ({
      id: chat._id,
      projectId: chat.projectId,
      projectTitle: chat.projectId
        ? (projectMap.get(chat.projectId) ?? null)
        : null,
      title: chat.title,
      providerId: chat.providerId ?? "codex",
      providerInstanceId: chat.providerInstanceId ?? null,
      providerSessionId: chat.providerSessionId ?? chat.codexThreadId ?? null,
      status: chat.status,
      isUnread: chat.isUnread ?? false,
      isPinned: chat.isPinned ?? false,
      isArchived: chat.isArchived ?? false,
      updatedAt: chat.updatedAt,
    }))
  },
})

/** Renames one saved chat without changing its transcript or recency. */
export const rename = mutation({
  args: { chatId: v.id("workspaceChats"), title: v.string() },
  handler: async (ctx, args) => {
    const title = boundedText(args.title, "Chat name", 64)
    const chat = await ctx.db.get(args.chatId)
    if (!chat) throw new Error("Chat not found")
    await ctx.db.patch(chat._id, { title })
    await queueRuntimeThreadRename(ctx, { ...chat, title })
  },
})

/** Updates a chat title with a generated succinct title if the user has not manually renamed it. */
export const setGeneratedTitle = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    title: v.string(),
    expectedCurrentTitle: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const title = boundedText(args.title, "Chat name", 64)
    const chat = await ctx.db.get(args.chatId)
    if (!chat) return
    if (
      args.expectedCurrentTitle !== undefined &&
      chat.title !== args.expectedCurrentTitle
    ) {
      return
    }
    await ctx.db.patch(chat._id, { title })
    await queueRuntimeThreadRename(ctx, { ...chat, title })
  },
})

/** Sets the manual unread state for one saved chat. */
export const setUnread = mutation({
  args: { chatId: v.id("workspaceChats"), unread: v.boolean() },
  handler: async (ctx, args) => {
    const chat = await ctx.db.get(args.chatId)
    // Treat stale history actions as already complete when another client removed the chat.
    if (!chat) return
    await ctx.db.patch(chat._id, { isUnread: args.unread })
  },
})

/**
 * Remembers which chat holds the learner's questions beside a Teach session,
 * so it reopens with the lesson. Starting the unit over makes a new session,
 * which starts with no side chat.
 */
export const setTeachSideChat = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    sideChatId: v.id("workspaceChats"),
  },
  handler: async (ctx, args) => {
    const chat = await ctx.db.get(args.chatId)
    if (!chat || chat.purpose !== "teach")
      throw new Error("Teach session not found")
    const sideChat = await ctx.db.get(args.sideChatId)
    if (!sideChat || sideChat.purpose === "teach")
      throw new Error("Side chat not found")
    await ctx.db.patch(chat._id, { teachSideChatId: sideChat._id })
  },
})

/** Sets whether one saved chat stays at the top of the history list. */
export const setPinned = mutation({
  args: { chatId: v.id("workspaceChats"), pinned: v.boolean() },
  handler: async (ctx, args) => {
    const chat = await ctx.db.get(args.chatId)
    if (!chat) throw new Error("Chat not found")
    await ctx.db.patch(chat._id, { isPinned: args.pinned })
  },
})

/** Whether a chat's reply is being written, by a turn that hasn't gone quiet for good. */
async function isReplying(
  ctx: Pick<MutationCtx, "db">,
  chat: Doc<"workspaceChats">
): Promise<boolean> {
  if (chat.status !== "running" || !chat.activeMessageId) return false
  const active = await ctx.db.get(chat.activeMessageId)
  return active?.status === "running" && !turnIsStale(chat, active, Date.now())
}

/**
 * Files a general chat under the project the learner chose to work in, or the
 * one its first message is about.
 *
 * A chat keeps the project it already belongs to, which `moveToProject` changes
 * when the learner asks. The exception is one Blitz picked, which the learner's
 * own choice replaces. While a reply that cites it is being written, that waits
 * for the next message (`chatAgents.configure`).
 */
export const assignProject = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    projectId: v.id("projects"),
    /** Whether Blitz picked the project, not the learner. */
    isAutoFiled: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const chat = await ctx.db.get(args.chatId)
    if (!chat) throw new Error("Chat not found")
    if (!(await ctx.db.get(args.projectId))) throw new Error("Project not found")
    if (
      chat.projectId &&
      (!chat.isAutoFiled || args.isAutoFiled || (await isReplying(ctx, chat)))
    )
      return
    await ctx.db.patch(chat._id, {
      projectId: args.projectId,
      isAutoFiled: args.isAutoFiled,
      isTakenOut: undefined,
    })
  },
})

/**
 * Moves a chat to the project the learner picked, or out of any without one.
 * The folder its agent works in stays as it was.
 *
 * @throws ConvexError when the chat was sent files that its present project
 *   stores: they are deleted with that project, and only its chats may cite them.
 *   Also while a reply is being written, which cites that project's files.
 */
export const moveToProject = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    projectId: v.optional(v.id("projects")),
  },
  handler: async (ctx, { chatId, projectId }) => {
    const chat = await ctx.db.get(chatId)
    if (!chat) throw new ConvexError("This chat no longer exists.")
    if (chat.purpose === "teach")
      throw new ConvexError("A lesson stays in its own project.")
    if (projectId && !(await ctx.db.get(projectId)))
      throw new ConvexError("This project no longer exists.")
    if (chat.projectId === projectId) return
    if (chat.projectId) {
      if (await isReplying(ctx, chat))
        throw new ConvexError("Wait for the reply to finish, then move the chat.")
      const attachments = await ctx.db
        .query("workspaceChatAttachments")
        .withIndex("by_chat_createdAt", (index) => index.eq("chatId", chat._id))
        .order("asc")
        .collect()
      // Each file once, because it can hold a lot of text and be sent many times.
      for (const documentId of new Set(attachments.flatMap((item) => item.documentId ?? []))) {
        const document = await ctx.db.get(documentId)
        if (document?.projectId !== chat.projectId) continue
        const project = await ctx.db.get(chat.projectId)
        throw new ConvexError(
          `This chat has to stay in ${project?.title ?? "its project"}, because files you added to it are saved there.`
        )
      }
    }
    // Patching undefined leaves the chat in no project.
    await ctx.db.patch(chat._id, {
      projectId,
      isAutoFiled: undefined,
      isTakenOut: projectId ? undefined : true,
    })
  },
})

/** Sets whether one saved chat is archived or active. */
export const setArchived = mutation({
  args: { chatId: v.id("workspaceChats"), archived: v.boolean() },
  handler: async (ctx, args) => {
    const chat = await ctx.db.get(args.chatId)
    if (!chat) throw new Error("Chat not found")
    const now = Date.now()
    await ctx.db.patch(chat._id, {
      isArchived: args.archived,
      ...(args.archived
        ? { isPinned: false, archivedAt: now }
        : { archivedAt: undefined }),
    })
  },
})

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

/** Upload records read per purge step; each can hold up to 500 KB of text. */
const CHAT_UPLOAD_PURGE_BATCH = 16

/**
 * Deletes the upload records that deleted chats owned without a project, one
 * page at a time, rescheduling itself until every chat is done. The records
 * can hold large extracted text, so reading them in the deleting transaction
 * could pass Convex's read limit and make a chat impossible to delete.
 * Project uploads, including a branch's copies of them, stay with their
 * project, which other chats may still cite; project deletion removes them.
 * Original files stay on disk either way, for recovery.
 */
export const purgeChatUploads = internalMutation({
  args: {
    chatIds: v.array(v.id("workspaceChats")),
    cursor: v.union(v.string(), v.null()),
  },
  handler: async (ctx, { chatIds, cursor }) => {
    const [chatId, ...rest] = chatIds
    if (!chatId) return
    const page = await ctx.db
      .query("chatDocuments")
      .withIndex("by_chat", (index) => index.eq("chatId", chatId))
      .paginate({ numItems: CHAT_UPLOAD_PURGE_BATCH, cursor })
    for (const document of page.page)
      if (!document.projectId) await ctx.db.delete(document._id)
    const next = page.isDone
      ? { chatIds: rest, cursor: null }
      : { chatIds, cursor: page.continueCursor }
    if (next.chatIds.length)
      await ctx.scheduler.runAfter(0, internal.workspaceChats.purgeChatUploads, next)
  },
})

/**
 * Deletes one saved chat, its messages and context attachments atomically,
 * then purges its own uploads. A chat too long to delete at once is left
 * untouched. Branches keep their own copies, so deleting the chat they came
 * from leaves them whole.
 */
export const remove = mutation({
  args: { chatId: v.id("workspaceChats") },
  handler: async (ctx, args) => {
    const chat = await ctx.db.get(args.chatId)
    if (!chat) return
    const plan = deletionPlan(
      "This chat is too long to delete at once. Nothing was deleted."
    )
    await planChat(ctx, plan, chat)
    await runDeletion(ctx, plan)
  },
})

/**
 * Reads a chat's project and saved reply selection before a turn, without
 * loading its transcript. The project is the owner that chat-scoped uploads
 * are checked against.
 */
export const replySelection = query({
  args: { chatId: v.id("workspaceChats") },
  handler: async (ctx, { chatId }) => {
    const chat = await ctx.db.get(chatId)
    if (!chat) throw new Error("Chat not found")
    return {
      projectId: chat.projectId ?? null,
      providerId: persistedChatProvider(chat) ?? null,
      providerModel: chat.providerModel ?? null,
      providerEffort: chat.providerEffort ?? null,
    }
  },
})

/**
 * Reads one saved assistant reply's text, so a server route can re-read the
 * quizzes in it without loading the whole transcript.
 *
 * @returns The reply's text, or null when the message ID is malformed, the
 *   message is missing, belongs to another or a deleted chat, or is not an
 *   assistant reply.
 */
export const assistantReply = query({
  // A string, so a stale or malformed ID reads as a missing reply, not an error.
  args: { chatId: v.id("workspaceChats"), messageId: v.string() },
  handler: async (ctx, { chatId, messageId }) => {
    const id = ctx.db.normalizeId("workspaceChatMessages", messageId)
    const message = id ? await ctx.db.get(id) : null
    if (!message || message.chatId !== chatId || message.role !== "assistant")
      return null
    // A deleted chat can leave messages behind; they are not readable.
    if (!(await ctx.db.get(chatId))) return null
    return { content: message.content }
  },
})

/**
 * Says which saved runtime session an ordinary chat's next message will
 * resume, so it can be opened while the learner types or a call starts.
 *
 * @returns The session, its folder and provider choices, or null when the next
 *   turn won't simply resume it: a Teach session, a reply still running, a
 *   branch or provider handoff to carry over, or a context to replay.
 */
export const openTarget = query({
  args: { chatId: v.id("workspaceChats") },
  handler: async (ctx, { chatId }) => {
    const chat = await ctx.db.get(chatId)
    const threadId = chat?.providerSessionId ?? chat?.codexThreadId
    if (
      !chat ||
      !threadId ||
      chat.purpose === "teach" ||
      chat.status === "running" ||
      chat.codexContextReady !== true ||
      chat.providerHandoff
    )
      return null
    return {
      threadId,
      folderId: chat.workspaceFolderId ?? chat._id,
      providerId: persistedChatProvider(chat) ?? null,
      providerModel: chat.providerModel ?? null,
      providerEffort: chat.providerEffort ?? null,
    }
  },
})

/**
 * Says whether a Teach session's first turn can still use a prewarmed
 * runtime: a Teach chat in a project, with no runtime session yet, and at most
 * its first request and a running placeholder reply. Reads at most three
 * messages, however long the session is.
 *
 * @returns The project to prewarm in, or null when prewarming cannot help.
 */
export const prewarmTarget = query({
  args: { chatId: v.id("workspaceChats") },
  handler: async (ctx, { chatId }) => {
    const chat = await ctx.db.get(chatId)
    if (
      !chat ||
      chat.purpose !== "teach" ||
      !chat.projectId ||
      chat.providerSessionId ||
      chat.codexThreadId
    )
      return null
    const messages = await ctx.db
      .query("workspaceChatMessages")
      .withIndex("by_chat_createdAt", (index) => index.eq("chatId", chatId))
      .take(3)
    if (
      messages.length > 2 ||
      messages.some(
        (message) => message.role === "assistant" && message.status !== "running"
      )
    )
      return null
    return { projectId: chat.projectId }
  },
})

/** Shapes a chat, the given messages and its attachment metadata for a reader. */
async function chatView(
  ctx: Pick<QueryCtx, "db">,
  chat: Doc<"workspaceChats">,
  messages: Doc<"workspaceChatMessages">[]
) {
  const attachments = await ctx.db
    .query("workspaceChatAttachments")
    .withIndex("by_chat_createdAt", (index) => index.eq("chatId", chat._id))
    .order("asc")
    .collect()
  return {
    id: chat._id,
    projectId: chat.projectId,
    isAutoFiled: chat.isAutoFiled ?? false,
    purpose: chat.purpose ?? null,
    // A side chat the learner deleted leaves nothing to reopen.
    teachSideChatId:
      chat.teachSideChatId && (await ctx.db.get(chat.teachSideChatId))
        ? chat.teachSideChatId
        : null,
    title: chat.title,
    providerId: chat.providerId ?? "codex",
    providerInstanceId: chat.providerInstanceId ?? null,
    providerSessionId: chat.providerSessionId ?? chat.codexThreadId ?? null,
    status: chat.status,
    isUnread: chat.isUnread ?? false,
    isArchived: chat.isArchived ?? false,
    // The composer sends this back with every message, so it must be the saved choice.
    agentAccess: await chatAccessFor(ctx, chat),
    agentInstructions: chat.agentInstructions ?? "",
    workingProjectId: chat.workingProjectId,
    lastError: chat.lastError ?? null,
    lastErrorReason: chat.lastErrorReason ?? null,
    lastErrorDetail: chat.lastErrorDetail ?? null,
    contextUsage: chat.contextUsage ?? null,
    contextCompactions: chat.contextCompactions ?? [],
    compactingSince: chat.compactingSince ?? null,
    teachUpdates: chat.teachUpdates ?? [],
    messages: messages.map(messageView),
    attachments: attachments.map((attachment) => ({
      id: attachment._id,
      clientMessageId: attachment.clientMessageId ?? null,
      documentId: attachment.documentId,
      kind: attachment.kind,
      label: attachment.label,
      ...(attachment.mimeType ? { mimeType: attachment.mimeType } : {}),
      ...(attachment.projectId ? { projectId: attachment.projectId } : {}),
      ...(attachment.itemId ? { itemId: attachment.itemId } : {}),
      ...(attachment.mention ? { mention: attachment.mention } : {}),
      /** What the message said went wrong in an interactive page, which it says again if it is edited. */
      pageError: vizAttachmentError(attachment.text),
      url: attachment.url ?? null,
    })),
  }
}

/**
 * Loads one saved transcript and attachment metadata without returning source
 * text. Every write to a running reply re-runs it, so a browser subscribes to
 * `transcript` and `liveReply` instead; the MCP server, scripts and tabs opened
 * before an update read this.
 */
export const get = query({
  args: { chatId: v.id("workspaceChats") },
  handler: async (ctx, { chatId }) => {
    const chat = await ctx.db.get(chatId)
    if (!chat) return null
    const messages = await ctx.db
      .query("workspaceChatMessages")
      .withIndex("by_chat_createdAt", (index) => index.eq("chatId", chatId))
      .order("asc")
      .collect()
    return chatView(ctx, chat, messages)
  },
})

/**
 * `get` without the reply being written, which `liveReply` returns, so saving
 * that reply neither re-runs this nor resends the transcript. It must not read
 * that message: its index range stops short of `running`, which sorts after the
 * other statuses.
 */
export const transcript = query({
  args: { chatId: v.id("workspaceChats") },
  handler: async (ctx, { chatId }) => {
    const chat = await ctx.db.get(chatId)
    if (!chat) return null
    const messages = await ctx.db
      .query("workspaceChatMessages")
      .withIndex("by_chat_status", (index) =>
        index.eq("chatId", chatId).lt("status", "running")
      )
      .collect()
    // The index groups by status; put them back in the order `get` reads them.
    messages.sort(
      (a, b) => a.createdAt - b.createdAt || a._creationTime - b._creationTime
    )
    return chatView(ctx, chat, messages)
  },
})

/**
 * The messages `transcript` leaves out: the reply being written, if any. A
 * browser keeps this subscribed while the chat is open, so both change in the
 * same update when a turn starts or ends.
 */
export const liveReply = query({
  args: { chatId: v.id("workspaceChats") },
  handler: async (ctx, { chatId }) => {
    const messages = await ctx.db
      .query("workspaceChatMessages")
      .withIndex("by_chat_status", (index) =>
        index.eq("chatId", chatId).eq("status", "running")
      )
      .collect()
    return messages.map(messageView)
  },
})

/**
 * Creates or resumes a chat and persists the user's message before the provider
 * starts. An edited message first takes its chat back to before the original,
 * in the same transaction, so a turn that is refused leaves the chat as it was.
 */
export const startTurn = mutation({
  args: startTurnFields,
  handler: async (ctx, args) => {
    if (!args.editOf || !args.chatId) {
      const started = await startChatTurn(ctx, args)
      // The lesson has gone another way than the section written ahead for it.
      if (args.chatId) await dropPreparedSection(ctx, args.chatId)
      return started
    }
    const { titled } = await takeBackForEdit(ctx, args.chatId, args.editOf, args)
    const started = await startChatTurn(ctx, args)
    if (!titled) return started
    // Named as a new chat is, so it doesn't go on quoting what was removed.
    const initialTitle = titleForMessage(args.message, args.attachments)
    await ctx.db.patch(args.chatId, { title: initialTitle })
    return { ...started, initialTitle }
  },
})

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
async function takeBackForEdit(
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

/** Copies a stable transcript prefix into a new chat without altering the source chat. */
export const branch = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    messageId: v.id("workspaceChatMessages"),
  },
  handler: async (ctx, args) => {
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
  },
})

/** Finds the interactive pages in saved messages. */
function pagesOf(messages: readonly Doc<"workspaceChatMessages">[]) {
  return vizPages(messages.map(({ _id, role, content, status }) => ({ id: _id, role, content, status })))
}

/**
 * Queues deleting a thread a chat has left behind. A branch that hasn't run yet
 * may still have to copy it; it is then handed to that branch, which does the
 * same once it has run.
 */
async function releaseThread(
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

/** Persists accepted provider identifiers before streaming or completion can fail. */
export const bindTurn = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    messageId: v.id("workspaceChatMessages"),
    providerId: v.optional(v.string()),
    providerInstanceId: v.optional(v.string()),
    providerSessionId: v.optional(v.string()),
    providerTurnId: v.optional(v.string()),
    codexThreadId: v.optional(v.string()),
    codexTurnId: v.optional(v.string()),
    /** New IDs of the turns a copied session came with, for the replies they wrote. */
    copiedTurns: v.optional(v.array(v.object({ from: v.string(), to: v.string() }))),
    /** The session is a copy of the chat's own, which it takes the place of. */
    replacesSession: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const chat = await ctx.db.get(args.chatId)
    const message = await ctx.db.get(args.messageId)
    if (!chat || !message || chat.activeMessageId !== message._id)
      throw new Error("Chat turn is no longer active")
    const storedProvider = persistedChatProvider(chat)
    const providerId =
      providerSelection(args.providerId) ?? storedProvider ?? "codex"
    if (storedProvider && providerId !== storedProvider)
      throw new Error("A chat turn cannot change its provider")
    const providerSessionId = boundedText(
      args.providerSessionId ?? args.codexThreadId ?? "",
      "Provider session ID",
      200
    )
    const providerTurnId = boundedText(
      args.providerTurnId ?? args.codexTurnId ?? "",
      "Provider turn ID",
      200
    )
    const now = Date.now()
    // Any copy has been made by now, and this chat doesn't go back to the thread from before an edit.
    if (chat.replacedThread) await releaseThread(ctx, chat._id, chat.replacedThread)
    if (args.copiedTurns?.length) await renameCopiedTurns(ctx, chat._id, args.copiedTurns)
    await ctx.db.patch(message._id, {
      providerTurnId,
      ...(args.codexTurnId
        ? { codexTurnId: boundedText(args.codexTurnId, "Codex turn ID", 200) }
        : {}),
      updatedAt: now,
    })
    await ctx.db.patch(chat._id, {
      providerId,
      ...(args.providerInstanceId
        ? {
            providerInstanceId: boundedText(
              args.providerInstanceId,
              "Provider instance",
              200
            ),
          }
        : {}),
      providerSessionId,
      ...(args.codexThreadId
        ? {
            codexThreadId: boundedText(
              args.codexThreadId,
              "Codex thread ID",
              200
            ),
          }
        : {}),
      codexContextReady: true,
      // The copied session is now this chat's own.
      forkSource: undefined,
      replacedThread: undefined,
      // The new session now holds the carried-over conversation.
      providerHandoff: undefined,
      updatedAt: now,
    })
    // A new runtime thread takes the chat's title; a resumed one already has it.
    if (args.replacesSession) await adoptThread(ctx, chat, providerId, providerSessionId)
    else if (providerSessionId && providerSessionId !== chat.providerSessionId)
      await queueRuntimeThreadRename(ctx, {
        ...chat,
        providerId,
        providerSessionId,
      })
  },
})

/** Saves a cumulative reply and thought snapshot for the active assistant message. */
export const progress = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    messageId: v.id("workspaceChatMessages"),
    reply: v.string(),
    thought: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (args.reply.length > MAX_REPLY_LENGTH)
      throw new Error("Reply is too long")
    if (args.thought && args.thought.length > MAX_REPLY_LENGTH)
      throw new Error("Thought is too long")
    const chat = await ctx.db.get(args.chatId)
    const message = await ctx.db.get(args.messageId)
    if (
      !chat ||
      !message ||
      chat.activeMessageId !== message._id ||
      chat.status !== "running" ||
      message.status !== "running"
    )
      throw new Error("Chat turn is no longer active")
    const replyLength = args.reply.length
    const thoughtLength = args.thought?.length ?? 0
    const currentReplyLength = message.content.length
    const currentThoughtLength = message.thought?.length ?? 0
    if (
      replyLength < currentReplyLength ||
      (replyLength === currentReplyLength &&
        args.thought !== undefined &&
        thoughtLength < currentThoughtLength)
    )
      return
    const now = Date.now()
    await ctx.db.patch(message._id, {
      content: args.reply,
      ...(args.thought !== undefined ? { thought: args.thought } : {}),
      updatedAt: now,
    })
    // Not every write: that would re-run the chat list and all that reads it.
    if (now - chat.updatedAt > CHAT_HEARTBEAT_MS)
      await ctx.db.patch(chat._id, { updatedAt: now })
  },
})

/** Persists a bounded snapshot of provider tool activity for the active assistant message. */
export const saveProviderEvents = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    messageId: v.id("workspaceChatMessages"),
    events: v.array(providerEventFields),
  },
  handler: async (ctx, args) => {
    if (args.events.length > MAX_PROVIDER_ACTIVITY_EVENTS)
      throw new Error("Provider activity is too long")
    const chat = await ctx.db.get(args.chatId)
    const message = await ctx.db.get(args.messageId)
    if (
      !chat ||
      !message ||
      chat.activeMessageId !== message._id ||
      message.status !== "running"
    )
      return
    const seen = new Set<string>()
    const events = args.events.filter((item) => {
      if (seen.has(item.id)) return false
      seen.add(item.id)
      return (
        item.title.length <= MAX_PROVIDER_ACTIVITY_TITLE &&
        (item.detail?.length ?? 0) <= MAX_PROVIDER_ACTIVITY_DETAIL
      )
    })
    await ctx.db.patch(message._id, { providerEvents: events, updatedAt: Date.now() })
  },
})

/** Completes the active turn and stores the provider identifiers needed to resume it. */
export const complete = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    messageId: v.id("workspaceChatMessages"),
    providerId: v.optional(v.string()),
    providerInstanceId: v.optional(v.string()),
    providerSessionId: v.optional(v.string()),
    providerTurnId: v.optional(v.string()),
    codexThreadId: v.optional(v.string()),
    codexTurnId: v.optional(v.string()),
    /** Which of Blitz's rules the turn ran with; absent for a lesson. */
    rulesVersion: v.optional(v.string()),
    reply: v.string(),
    thought: v.optional(v.string()),
    durationMs: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const reply = boundedText(args.reply, "Reply", MAX_REPLY_LENGTH)
    const thought =
      args.thought !== undefined
        ? boundedText(args.thought, "Thought", MAX_REPLY_LENGTH)
        : undefined
    const durationMs =
      typeof args.durationMs === "number" && args.durationMs >= 0
        ? Math.round(args.durationMs)
        : undefined
    const chat = await ctx.db.get(args.chatId)
    const message = await ctx.db.get(args.messageId)
    if (!chat || !message || chat.activeMessageId !== message._id)
      throw new Error("Chat turn is no longer active")
    const storedProvider = persistedChatProvider(chat)
    const providerId =
      providerSelection(args.providerId) ?? storedProvider ?? "codex"
    if (storedProvider && providerId !== storedProvider)
      throw new Error("A chat turn cannot change its provider")
    const providerSessionId = boundedText(
      args.providerSessionId ?? args.codexThreadId ?? "",
      "Provider session ID",
      200
    )
    const providerTurnId = boundedText(
      args.providerTurnId ?? args.codexTurnId ?? "",
      "Provider turn ID",
      200
    )
    const now = Date.now()
    await ctx.db.patch(message._id, {
      content: reply,
      ...(thought !== undefined ? { thought } : {}),
      ...(durationMs !== undefined ? { durationMs } : {}),
      status: "completed",
      providerTurnId,
      ...(args.codexTurnId
        ? { codexTurnId: boundedText(args.codexTurnId, "Codex turn ID", 200) }
        : {}),
      updatedAt: now,
    })
    await ctx.db.patch(chat._id, {
      providerId,
      ...(args.providerInstanceId
        ? {
            providerInstanceId: boundedText(
              args.providerInstanceId,
              "Provider instance",
              200
            ),
          }
        : {}),
      providerSessionId,
      ...(args.codexThreadId
        ? {
            codexThreadId: boundedText(
              args.codexThreadId,
              "Codex thread ID",
              200
            ),
          }
        : {}),
      ...(args.rulesVersion ? { agentRulesVersion: args.rulesVersion } : {}),
      codexContextReady: true,
      providerHandoff: undefined,
      status: "idle",
      isUnread: true,
      activeMessageId: undefined,
      lastError: undefined,
      lastErrorReason: undefined,
      lastErrorDetail: undefined,
      updatedAt: now,
    })
  },
})

/** Marks the active assistant message failed while retaining any streamed text. */
export const fail = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    messageId: v.id("workspaceChatMessages"),
    error: v.string(),
    /** Stable failure category, such as `turn-failed` or `transport`. */
    reason: v.optional(v.string()),
    /** Underlying error message, kept for diagnosis and never shown in chat. */
    detail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const error = boundedText(args.error, "Chat error", 500)
    // Diagnostics are truncated or normalized instead of rejected so an
    // unusual error can never stop the failure itself from being recorded.
    const reason =
      args.reason && FAILURE_REASON_PATTERN.test(args.reason)
        ? args.reason
        : "unknown"
    const detail =
      cutText(args.detail?.trim() ?? "", MAX_FAILURE_DETAIL_LENGTH) || undefined
    const chat = await ctx.db.get(args.chatId)
    const message = await ctx.db.get(args.messageId)
    if (!chat || !message || chat.activeMessageId !== message._id) return
    const now = Date.now()
    await ctx.db.patch(message._id, { status: "failed", updatedAt: now })
    await ctx.db.patch(chat._id, {
      status: "failed",
      isUnread: true,
      activeMessageId: undefined,
      lastError: error,
      lastErrorReason: reason,
      lastErrorDetail: detail,
      updatedAt: now,
    })
  },
})

/** Saves one refusal, denied tool, or safety check on the reply it explains. */
export const addNotice = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    messageId: v.id("workspaceChatMessages"),
    notice: turnNoticeFields,
  },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId)
    if (!message || message.chatId !== args.chatId || message.role !== "assistant")
      return
    const notice = {
      kind: args.notice.kind,
      message: cutText(args.notice.message.trim(), 300),
      ...(args.notice.details?.trim()
        ? { details: cutText(args.notice.details.trim(), 200) }
        : {}),
    }
    const notices = addTurnNotice(message.notices ?? [], notice)
    if (notices === message.notices) return
    await ctx.db.patch(message._id, {
      notices: [...notices],
      updatedAt: Date.now(),
    })
  },
})

/**
 * Deletes the request and reply a redo replaced, once the runtime has dropped
 * their turn. Quiz answers given in the replaced reply stay in the learner's
 * study history. Only messages before the active reply can be removed.
 */
export const dropReplacedMessages = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    activeMessageId: v.id("workspaceChatMessages"),
    messageIds: v.array(v.id("workspaceChatMessages")),
  },
  handler: async (ctx, args) => {
    if (args.messageIds.length > 2) throw new Error("A redo replaces one reply")
    const chat = await ctx.db.get(args.chatId)
    const active = await ctx.db.get(args.activeMessageId)
    if (
      !chat ||
      chat.purpose !== "teach" ||
      !active ||
      chat.activeMessageId !== active._id
    )
      throw new Error("Chat turn is no longer active")
    for (const messageId of args.messageIds) {
      if (messageId === active._id) continue
      const message = await ctx.db.get(messageId)
      if (!message || message.chatId !== chat._id) continue
      if (message.createdAt >= active.createdAt) continue
      await ctx.db.delete(message._id)
    }
  },
})

/** Appends one compaction record, keeping the newest `MAX_CONTEXT_COMPACTIONS`. */
function withCompaction(
  chat: Doc<"workspaceChats">,
  compaction: NonNullable<Doc<"workspaceChats">["contextCompactions"]>[number]
): NonNullable<Doc<"workspaceChats">["contextCompactions"]> {
  return [...(chat.contextCompactions ?? []), compaction].slice(
    -MAX_CONTEXT_COMPACTIONS
  )
}

/**
 * Records a compaction that happened during a turn: before it on Blitz's
 * request (`auto`), after a reply ran out of room (`overflow`), or by the
 * runtime itself (`runtime`). The next Teach turn restates the context unless
 * this turn does and finishes.
 */
export const recordCompaction = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    messageId: v.id("workspaceChatMessages"),
    origin: v.union(v.literal("auto"), v.literal("overflow"), v.literal("runtime")),
    /** Tokens in the context just before compacting, when the runtime said. */
    beforeTokens: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const chat = await ctx.db.get(args.chatId)
    const message = await ctx.db.get(args.messageId)
    if (!chat || !message || message.chatId !== chat._id) return
    // The runtime's own count is current; the saved usage is from the last
    // turn, which only describes a compaction made before this one.
    const maxTokens = chat.contextUsage?.maxTokens
    const fromPercent =
      args.beforeTokens !== undefined && maxTokens
        ? Math.min(100, Math.round((args.beforeTokens / maxTokens) * 1000) / 10)
        : args.origin === "auto"
          ? chat.contextUsage?.percent
          : undefined
    await ctx.db.patch(chat._id, {
      contextCompactions: withCompaction(chat, {
        at: Date.now(),
        origin: args.origin,
        ...(fromPercent !== undefined ? { fromPercent } : {}),
        messageId: message._id,
      }),
      contextRestatePending: true,
    })
  },
})

/**
 * Saves how full the context is after a finished turn, and, when the turn
 * restated the Teach context after a compaction, that it no longer needs to.
 * A turn that told the session about a lesson update clears it the same way;
 * a failed turn never reaches here, so the update is simply sent again.
 */
export const finishTurnContext = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    messageId: v.id("workspaceChatMessages"),
    usage: v.optional(contextUsageFields),
    restated: v.boolean(),
    /** The turn told the session about a lesson update. */
    updateDelivered: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const chat = await ctx.db.get(args.chatId)
    const message = await ctx.db.get(args.messageId)
    if (!chat || !message || message.chatId !== chat._id) return
    await ctx.db.patch(chat._id, {
      ...(args.usage ? { contextUsage: args.usage } : {}),
      ...(args.restated
        ? { contextRestatePending: false, contextRestatedMessageId: message._id }
        : {}),
      ...(args.updateDelivered
        ? { teachUnsentSourceIds: undefined, teachUnsentSummaries: undefined }
        : {}),
    })
  },
})

/**
 * Claims an idle Teach session for Compact now, so no turn starts while the
 * runtime summarises it. Returns what the server needs to resume the thread.
 *
 * @throws When the session is writing, already compacting, or has no
 *   runtime session that can compact.
 */
export const beginCompaction = mutation({
  args: { chatId: v.id("workspaceChats") },
  handler: async (ctx, { chatId }) => {
    const chat = await ctx.db.get(chatId)
    if (!chat || chat.purpose !== "teach" || !chat.projectId)
      throw new Error("Teach session not found")
    const now = Date.now()
    if (chat.status === "running")
      throw new Error("Wait for the reply to finish, then compact.")
    if (chat.compactingSince && chat.compactingSince > now - COMPACTION_LEASE_MS)
      throw new Error("Blitz is already compacting this session.")
    const providerId = persistedChatProvider(chat)
    const sessionId = chat.providerSessionId ?? chat.codexThreadId
    if (
      !providerId ||
      !sessionId ||
      chat.codexContextReady !== true ||
      !providerThreadFeatures(providerId).compact
    )
      throw new Error("This session can't be compacted.")
    await ctx.db.patch(chat._id, { compactingSince: now })
    return {
      projectId: chat.projectId,
      providerId,
      providerSessionId: sessionId,
      providerModel: chat.providerModel ?? null,
      providerEffort: chat.providerEffort ?? null,
    }
  },
})

/** Frees a session held by `beginCompaction`, recording the compaction when it ran. */
export const endCompaction = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    compacted: v.boolean(),
    /** `auto` when Blitz compacted a full session by itself; otherwise the learner asked. */
    origin: v.optional(v.union(v.literal("manual"), v.literal("auto"))),
    usage: v.optional(contextUsageFields),
  },
  handler: async (ctx, args) => {
    const chat = await ctx.db.get(args.chatId)
    if (!chat) return
    const fromPercent = chat.contextUsage?.percent
    await ctx.db.patch(chat._id, {
      compactingSince: undefined,
      ...(args.compacted
        ? {
            contextCompactions: withCompaction(chat, {
              at: Date.now(),
              origin: args.origin ?? "manual",
              ...(fromPercent !== undefined ? { fromPercent } : {}),
            }),
            contextRestatePending: true,
            // The old count would have the next turn compact all over again.
            contextUsage: args.usage,
          }
        : {}),
    })
  },
})

/**
 * Moves a chat whose provider hit its usage limit onto another provider, so
 * the learner can continue the stopped reply on the same chat.
 *
 * The chat forgets its old session, model settings and any pending fork, and
 * keeps the old session in `providerHandoff`, which the next turn exports and
 * seeds into the new provider's session. Its agent settings (access and
 * working project) stay, and apply wherever the new provider supports them.
 * The stopped reply records the provider that takes it over, so the chat can
 * say so.
 *
 * A chat whose model its account can't use moves the same way. It can also
 * stay on its provider, which keeps the session and goes back to Auto.
 *
 * @throws When the chat's latest reply did not stop for one of those reasons,
 *   or the provider is unsupported, or is the chat's own at its usage limit.
 */
export const handOff = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    messageId: v.id("workspaceChatMessages"),
    providerId: v.string(),
  },
  handler: async (ctx, args) => {
    const chat = await ctx.db.get(args.chatId)
    const message = await ctx.db.get(args.messageId)
    if (!chat || !message || message.chatId !== chat._id)
      throw new Error("Chat not found")
    const latest = await ctx.db
      .query("workspaceChatMessages")
      .withIndex("by_chat_createdAt", (index) => index.eq("chatId", chat._id))
      .order("desc")
      .first()
    if (
      chat.status !== "failed" ||
      !isHandoffReason(chat.lastErrorReason) ||
      message.role !== "assistant" ||
      message.status !== "failed" ||
      latest?._id !== message._id
    )
      throw new Error(
        "Only a reply stopped by a usage limit or an unavailable model can move provider"
      )
    const providerId = providerSelection(args.providerId)!
    const fromProviderId = persistedChatProvider(chat) ?? "codex"
    const now = Date.now()
    if (providerId === fromProviderId) {
      if (chat.lastErrorReason !== "model-unavailable")
        throw new Error("This chat already uses that provider")
      await ctx.db.patch(chat._id, {
        providerModel: AUTO_AI_MODEL,
        providerEffort: undefined,
        updatedAt: now,
      })
      return
    }
    const fromSessionId = chat.providerSessionId ?? chat.codexThreadId
    await ctx.db.patch(chat._id, {
      providerId,
      // An older chat goes by its provider's old setting, which the new one's could widen.
      agentAccess: await chatAccessFor(ctx, chat),
      providerInstanceId: undefined,
      providerSessionId: undefined,
      providerModel: undefined,
      providerEffort: undefined,
      codexThreadId: undefined,
      codexContextReady: false,
      // A branch that never ran would copy the old provider's session, which
      // the new one cannot open, so it replays its transcript instead.
      forkSource: undefined,
      // The meter measured the old session; the new one reports after its first turn.
      contextUsage: undefined,
      // A second move keeps the session that still holds the conversation.
      providerHandoff: chat.providerHandoff ?? {
        fromProviderId,
        ...(fromSessionId ? { fromSessionId } : {}),
      },
      updatedAt: now,
    })
    await ctx.db.patch(message._id, {
      continuedWith: { providerId, fromProviderId },
      updatedAt: now,
    })
  },
})
