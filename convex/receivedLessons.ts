/**
 * Teaches the written sections of a lesson that came in a `.blitz` file.
 *
 * The learner takes the quick check and plans the lesson with their own agent.
 * After that, a section the file came with goes into the lesson the moment they
 * reach it, with no model turn. A section it came without is written by their
 * agent as usual. Once a section has been added this way, the agent's own
 * session no longer has the whole lesson, so its next turn starts a new one
 * from the saved dialogue.
 */
import { v } from "convex/values"

import { api } from "./_generated/api"
import { mutation } from "./_generated/server"
import { planFromReplies } from "./units"
import { queueRuntimeThreadDeletion } from "./workspaceChats"
import { isTeachUpdateRunning, receivedTeachTarget } from "../lib/teach-updates"

/** How long a Compact now request holds a session, matching `workspaceChats.startTurn`. */
const COMPACTION_LEASE_MS = 5 * 60 * 1_000

/**
 * Answers a message with a section the lesson came with, when that is what it
 * asks for.
 *
 * It answers nothing whenever an ordinary turn would be refused (a reply is
 * being written, the lesson has moved on, or it is being updated), so that turn
 * is still what tells the learner why.
 *
 * @returns The new reply and what it teaches, or null when the tutor should reply.
 */
export const next = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    clientMessageId: v.string(),
    message: v.string(),
    /** The reply this message answers, when it must still be the latest. */
    after: v.optional(v.id("workspaceChatMessages")),
  },
  handler: async (ctx, { chatId, clientMessageId, message, after }) => {
    const chat = await ctx.db.get(chatId)
    if (!chat?.teachReceivedSectionIds?.length || !chat.teachOutline || !chat.unitId || chat.isArchived)
      return null
    const now = Date.now()
    if (
      // A failed turn holds nothing up. The file's sections need no agent, so they carry on without one.
      chat.status === "running" ||
      (chat.compactingSince && chat.compactingSince > now - COMPACTION_LEASE_MS) ||
      isTeachUpdateRunning(chat.teachUpdateRun, now)
    )
      return null
    const latest = await ctx.db
      .query("workspaceChatMessages")
      .withIndex("by_chat_createdAt", (q) => q.eq("chatId", chatId))
      .order("desc")
      .first()
    if (after && latest?._id !== after) return null
    const sent = await ctx.db
      .query("workspaceChatMessages")
      .withIndex("by_clientMessageId", (q) => q.eq("clientMessageId", clientMessageId))
      .first()
    if (sent) return null

    const received = new Set(chat.teachReceivedSectionIds)
    const taught = new Set(chat.teachTaughtSectionIds ?? [])
    const plan = chat.teachSectionPlan ?? (await planFromReplies(ctx, chatId, chat.teachOutline))
    const sectionId = receivedTeachTarget(
      message,
      {
        outline: chat.teachOutline,
        plan: plan ?? null,
        taughtSectionIds: taught,
        pending: chat.teachPendingSections ?? [],
        sectionIndex: chat.teachSectionIndex ?? 0,
      },
      received,
      [...taught].some((id) => !received.has(id))
    )
    if (!sectionId) return null
    const part = await ctx.db
      .query("receivedLessonParts")
      .withIndex("by_chat_section", (q) => q.eq("chatId", chatId).eq("sectionId", sectionId))
      .first()
    if (!part) return null

    // Two rows can't share a time, or the reply could be read before its request.
    const at = Math.max(now, (latest?.createdAt ?? 0) + 1)
    await ctx.db.insert("workspaceChatMessages", {
      chatId,
      clientMessageId,
      role: "user",
      content: message.trim(),
      status: "completed",
      createdAt: at,
      updatedAt: at,
    })
    const messageId = await ctx.db.insert("workspaceChatMessages", {
      chatId,
      clientMessageId,
      role: "assistant",
      content: part.content,
      citations: part.citations,
      status: "completed",
      createdAt: at + 1,
      updatedAt: at + 1,
    })
    await queueRuntimeThreadDeletion(ctx, chat)
    await ctx.db.patch(chatId, {
      status: "idle",
      providerSessionId: undefined,
      codexThreadId: undefined,
      codexContextReady: false,
      providerHandoff: undefined,
      contextUsage: undefined,
      contextRestatePending: undefined,
      lastError: undefined,
      lastErrorReason: undefined,
      lastErrorDetail: undefined,
      // A section the plan would have kept short came in full.
      ...(plan
        ? {
            teachSectionPlan: plan.map((entry) =>
              entry.id === sectionId && entry.mode === "skim" ? { ...entry, mode: "teach" as const } : entry
            ),
          }
        : {}),
      updatedAt: at + 1,
    })
    await ctx.runMutation(api.units.recordTeachProgress, { chatId, messageId, sectionId })
    return { messageId, sectionId, unitId: chat.unitId }
  },
})
