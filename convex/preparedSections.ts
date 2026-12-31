/**
 * Keeps a lesson one section ahead, so the next one is there when the learner
 * presses Next.
 *
 * Once a section has been written, the server asks here whether another is due
 * and what to write it from (`due`), writes it on a copy of the lesson's
 * session, and leaves it here (`save`). Next then puts it in the lesson with no
 * wait (`take`). The lesson itself knows nothing about it until then: its
 * messages, progress and session stay as they were.
 *
 * A section is only used while the lesson is still where it was when it was
 * written. Any other turn throws it away (`dropPreparedSection`), and Next is
 * then answered as it always was. `lib/server/chat-turn/ahead.ts` does the
 * writing.
 */
import { v } from "convex/values"

import { api } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import { mutation, query, type QueryCtx } from "./_generated/server"
import { boundedText, COMPACTION_LEASE_MS, persistedChatProvider } from "./chatFields"
import { citationFields } from "./citationFields"
import { adoptThread, dropPreparedSection, renameCopiedTurns } from "./runtimeThreads"
import { contextUsageFields, preparedBasisFields } from "./teachFields"
import { MAX_REPLY_LENGTH } from "./workspaceChats"
import { isLessonFull } from "../lib/context-usage"
import { providerThreadFeatures } from "../lib/provider-thread-features"
import { parseTeachSectionMarker, TEACH_QUICK_REPLIES } from "../lib/teach"
import { isTeachUpdateRunning, nextTeachTarget, receivedTeachTarget } from "../lib/teach-updates"

type Chat = Doc<"workspaceChats">

/** Where a lesson stands: what it teaches next, and what that is written from. */
type LessonPlace = {
  chat: Chat
  /** The latest reply, which the next section follows. */
  reply: Doc<"workspaceChatMessages">
  /** The section that comes next, or `done` for the recap. */
  sectionId: string
  basis: Doc<"preparedSections">["basis"]
}

/**
 * Reads where a lesson stands, when Next would have its tutor write a section.
 *
 * @returns Null when nothing can be written ahead: a lesson that is busy,
 *   finished, still being planned, on a provider that can't copy a session, or
 *   whose next section came in a `.blitz` file.
 */
async function lessonPlace(
  ctx: Pick<QueryCtx, "db">,
  chatId: Id<"workspaceChats">
): Promise<LessonPlace | null> {
  const chat = await ctx.db.get(chatId)
  const now = Date.now()
  if (
    !chat ||
    chat.purpose !== "teach" ||
    !chat.unitId ||
    !chat.teachOutline ||
    chat.isArchived ||
    chat.status !== "idle" ||
    (chat.compactingSince && chat.compactingSince > now - COMPACTION_LEASE_MS) ||
    isTeachUpdateRunning(chat.teachUpdateRun, now)
  )
    return null
  const sessionId = chat.providerSessionId ?? chat.codexThreadId
  if (
    !sessionId ||
    chat.codexContextReady !== true ||
    chat.providerHandoff ||
    !providerThreadFeatures(persistedChatProvider(chat)).fork
  )
    return null
  // Before the first section the lesson moves on by itself, and after the recap there is nothing left.
  const taughtSectionIds = new Set(chat.teachTaughtSectionIds ?? [])
  const sectionIndex = chat.teachSectionIndex ?? 0
  if (!taughtSectionIds.size || sectionIndex >= chat.teachOutline.sections.length) return null
  const state = {
    outline: chat.teachOutline,
    plan: chat.teachSectionPlan ?? null,
    taughtSectionIds,
    pending: chat.teachPendingSections ?? [],
    sectionIndex,
  }
  const received = new Set(chat.teachReceivedSectionIds ?? [])
  if (
    receivedTeachTarget(
      TEACH_QUICK_REPLIES.next,
      state,
      received,
      [...taughtSectionIds].some((id) => !received.has(id))
    )
  )
    return null
  const reply = await ctx.db
    .query("workspaceChatMessages")
    .withIndex("by_chat_createdAt", (q) => q.eq("chatId", chatId))
    .order("desc")
    .first()
  if (reply?.role !== "assistant" || reply.status !== "completed") return null
  const target = nextTeachTarget(state)
  const compactedAt = chat.contextCompactions?.at(-1)?.at
  const updatedAt = chat.teachUpdates?.at(-1)?.at
  return {
    chat,
    reply,
    sectionId: target.kind === "done" ? "done" : target.section.id,
    basis: {
      sessionId,
      ...(compactedAt === undefined ? {} : { compactedAt }),
      ...(updatedAt === undefined ? {} : { updatedAt }),
    },
  }
}

/** Whether a section written earlier is still what the lesson would teach next. */
function stillFits(
  place: LessonPlace,
  written: Pick<Doc<"preparedSections">, "sectionId" | "after" | "basis" | "providerId">
): boolean {
  return (
    place.reply._id === written.after &&
    place.sectionId === written.sectionId &&
    persistedChatProvider(place.chat) === written.providerId &&
    place.basis.sessionId === written.basis.sessionId &&
    place.basis.compactedAt === written.basis.compactedAt &&
    place.basis.updatedAt === written.basis.updatedAt
  )
}

/**
 * Says whether a lesson's next section should be written now, and from what.
 * @returns What to write it from, or null when there is nothing to write.
 */
export const due = query({
  args: { chatId: v.id("workspaceChats") },
  handler: async (ctx, { chatId }) => {
    const place = await lessonPlace(ctx, chatId)
    const throughTurnId = place?.reply.providerTurnId
    if (!place || !throughTurnId) return null
    const { chat, reply, sectionId, basis } = place
    const providerId = persistedChatProvider(chat)!
    // A full session compacts before its next turn, which is that turn's to do.
    if (
      isLessonFull(chat.contextUsage, {
        canCompact: providerThreadFeatures(providerId).compact,
        restatedLastTurn: chat.contextRestatedMessageId === reply._id,
      })
    )
      return null
    const written = await ctx.db
      .query("preparedSections")
      .withIndex("by_chat", (q) => q.eq("chatId", chatId))
      .first()
    if (written && stillFits(place, written)) return null
    return {
      projectId: chat.projectId!,
      sectionId,
      after: reply._id,
      basis,
      /** The last turn of the session to copy. */
      throughTurnId,
      /** Whether the session was compacted, so it needs the unit's material again. */
      restate: chat.contextRestatePending === true,
      providerId,
      providerModel: chat.providerModel ?? null,
      providerEffort: chat.providerEffort ?? null,
    }
  },
})

/**
 * Leaves a finished section for Next, in place of any before it.
 * @returns Whether it was kept. A lesson that has moved on, or been deleted,
 *   has no use for it, and its session is then the caller's to delete.
 */
export const save = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    sectionId: v.string(),
    after: v.id("workspaceChatMessages"),
    basis: preparedBasisFields,
    content: v.string(),
    thought: v.optional(v.string()),
    citations: v.array(citationFields),
    durationMs: v.optional(v.number()),
    spoken: v.optional(v.boolean()),
    providerId: v.string(),
    providerSessionId: v.string(),
    providerTurnId: v.string(),
    copiedTurns: v.optional(v.array(v.object({ from: v.string(), to: v.string() }))),
    contextUsage: v.optional(contextUsageFields),
    restated: v.boolean(),
    updateDelivered: v.boolean(),
  },
  handler: async (ctx, args): Promise<boolean> => {
    const content = boundedText(args.content, "Section", MAX_REPLY_LENGTH)
    const marker = parseTeachSectionMarker(content)
    const taught = marker?.kind === "done" ? "done" : marker?.id
    // A reply that taught something else would leave the lesson in the wrong place.
    if (taught !== args.sectionId) return false
    const place = await lessonPlace(ctx, args.chatId)
    if (!place || !stillFits(place, args)) return false
    await dropPreparedSection(ctx, args.chatId)
    await ctx.db.insert("preparedSections", {
      ...args,
      content,
      providerSessionId: boundedText(args.providerSessionId, "Provider session ID", 200),
      providerTurnId: boundedText(args.providerTurnId, "Provider turn ID", 200),
      createdAt: Date.now(),
    })
    return true
  },
})

/**
 * Answers Next with the section written ahead, when there is one that still fits.
 *
 * It answers nothing whenever an ordinary turn would be refused, so that turn
 * is still what tells the learner why.
 *
 * @returns The new reply, what it teaches and how full it left the session, or
 *   null when the tutor should reply.
 */
export const take = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    clientMessageId: v.string(),
    message: v.string(),
    /** The reply this message answers, when it must still be the latest. */
    after: v.optional(v.id("workspaceChatMessages")),
    /** Whether the learner is in a voice lesson. */
    spoken: v.boolean(),
  },
  handler: async (ctx, { chatId, clientMessageId, message, after, spoken }) => {
    if (message.trim().toLowerCase() !== TEACH_QUICK_REPLIES.next.toLowerCase()) return null
    const written = await ctx.db
      .query("preparedSections")
      .withIndex("by_chat", (q) => q.eq("chatId", chatId))
      .first()
    if (!written || (after && after !== written.after) || (written.spoken && !spoken)) return null
    const place = await lessonPlace(ctx, chatId)
    if (!place || !stillFits(place, written)) return null
    const sent = await ctx.db
      .query("workspaceChatMessages")
      .withIndex("by_clientMessageId", (q) => q.eq("clientMessageId", clientMessageId))
      .first()
    if (sent) return null

    const { chat, reply } = place
    // Two rows can't share a time, or the reply could be read before its request.
    const at = Math.max(Date.now(), reply.createdAt + 1)
    await ctx.db.insert("workspaceChatMessages", {
      chatId,
      clientMessageId,
      role: "user",
      content: message.trim(),
      status: "completed",
      createdAt: at,
      updatedAt: at,
    })
    const codex = written.providerId === "codex"
    const messageId = await ctx.db.insert("workspaceChatMessages", {
      chatId,
      clientMessageId,
      role: "assistant",
      content: written.content,
      ...(written.thought ? { thought: written.thought } : {}),
      citations: written.citations,
      ...(written.durationMs === undefined ? {} : { durationMs: written.durationMs }),
      providerTurnId: written.providerTurnId,
      ...(codex ? { codexTurnId: written.providerTurnId } : {}),
      status: "completed",
      createdAt: at + 1,
      updatedAt: at + 1,
    })
    if (written.copiedTurns) await renameCopiedTurns(ctx, chatId, written.copiedTurns)
    // The lesson carries on in the copy the section was written in.
    await adoptThread(ctx, chat, written.providerId, written.providerSessionId)
    await ctx.db.patch(chatId, {
      providerId: written.providerId,
      providerSessionId: written.providerSessionId,
      ...(codex ? { codexThreadId: written.providerSessionId } : {}),
      codexContextReady: true,
      ...(written.contextUsage ? { contextUsage: written.contextUsage } : {}),
      ...(written.restated
        ? { contextRestatePending: false, contextRestatedMessageId: messageId }
        : {}),
      ...(written.updateDelivered
        ? { teachUnsentSourceIds: undefined, teachUnsentSummaries: undefined }
        : {}),
      updatedAt: at + 1,
    })
    await ctx.db.delete(written._id)
    await ctx.runMutation(api.units.recordTeachProgress, {
      chatId,
      messageId,
      sectionId: written.sectionId,
    })
    return {
      messageId,
      sectionId: written.sectionId,
      unitId: chat.unitId!,
      providerId: written.providerId,
      contextUsage: written.contextUsage ?? null,
      restated: written.restated,
    }
  },
})
