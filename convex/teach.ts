/**
 * Turns quizzes asked inside Teach sessions into durable study evidence.
 *
 * A quiz the tutor writes becomes an ordinary learning item under a concept,
 * so its answers feed review scheduling, Practice, and the Review feed exactly
 * like any other question. The server route parses the quiz from the saved
 * assistant message; these functions only accept quizzes tied to a real
 * Teach reply.
 */

import { v } from "convex/values"

import { mutation, query, type QueryCtx } from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import { cutText } from "../lib/cut-text"
import { quizFields, quizItemFields } from "./quizFields"
import { sourcesInUnit } from "./sourceUnits"

/** Quiz shape accepted from the server route after it parsed the saved reply. */
const teachQuizValidator = v.object({ id: v.string(), ...quizFields })

/** Normalises a concept title for matching without changing how it is shown. */
function conceptKey(title: string): string {
  return cutText(title.replace(/\s+/g, " ").trim(), 120)
}

/**
 * Returns the learning item for one Teach quiz, creating it and its concept on
 * first answer. Repeated calls for the same message and quiz reuse the item.
 * @returns The owning project and item, ready for `learning.recordAnswerEvent`.
 */
export const registerQuiz = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    messageId: v.id("workspaceChatMessages"),
    quiz: teachQuizValidator,
  },
  handler: async (ctx, { chatId, messageId, quiz }) => {
    const chat = await ctx.db.get(chatId)
    if (!chat || chat.purpose !== "teach" || !chat.projectId)
      throw new Error("Teach session not found")
    const message = await ctx.db.get(messageId)
    if (
      !message ||
      message.chatId !== chatId ||
      message.role !== "assistant" ||
      message.status !== "completed"
    )
      throw new Error("Answer quizzes after the reply finishes")
    const projectId = chat.projectId
    const teachKey = `${messageId}:${quiz.id}`
    const existing = await ctx.db
      .query("learningItems")
      .withIndex("by_project_teachKey", (q) =>
        q.eq("projectId", projectId).eq("teachKey", teachKey)
      )
      .first()
    if (existing) return { projectId, itemId: existing._id }

    const unitSources = chat.unitId ? await sourcesInUnit(ctx, chat.unitId) : []
    const sourceIds = unitSources.map((source) => source._id)
    const title = conceptKey(quiz.concept) || "Unit check"
    // Concepts are per unit: a generic title in two weeks is two concepts.
    let concept = (
      await ctx.db
        .query("concepts")
        .withIndex("by_project_title", (q) =>
          q.eq("projectId", projectId).eq("title", title)
        )
        .collect()
    ).find((candidate) => candidate.unitId === chat.unitId)
    const now = Date.now()
    if (!concept) {
      const conceptId = await ctx.db.insert("concepts", {
        projectId,
        ...(chat.unitId ? { unitId: chat.unitId } : {}),
        title,
        sourceIds,
        createdAt: now,
      })
      concept = (await ctx.db.get(conceptId))!
    }
    const itemId: Id<"learningItems"> = await ctx.db.insert("learningItems", {
      projectId,
      conceptId: concept._id,
      ...(chat.unitId ? { unitId: chat.unitId } : {}),
      teachKey,
      origin: "teach",
      sourceIds,
      title,
      ...quizItemFields(quiz),
      order: now,
      createdAt: now,
    })
    return { projectId, itemId }
  },
})

/**
 * Lists the items that may hold a Teach session's quiz answers: every item with
 * a `teachKey` in the session's unit. A streamed reply writes to the session's
 * messages several times a second, so this reads none of them. The unit can
 * also hold keyed items from other chats (an earlier session of the same
 * lesson, a saved chat quiz); their message IDs match nothing on screen.
 *
 * A session with no unit (one set aside by a restart) has nothing to look in,
 * so its replies are read to find the items their quizzes made.
 */
async function sessionQuizItems(
  ctx: QueryCtx,
  chat: Doc<"workspaceChats">,
  projectId: Id<"projects">
): Promise<Doc<"learningItems">[]> {
  const { unitId } = chat
  if (unitId) {
    const items = await ctx.db
      .query("learningItems")
      .withIndex("by_unit", (q) => q.eq("unitId", unitId))
      .collect()
    return items.filter((item) => item.teachKey !== undefined)
  }
  const messages = await ctx.db
    .query("workspaceChatMessages")
    .withIndex("by_chat_createdAt", (q) => q.eq("chatId", chat._id))
    .collect()
  const items: Doc<"learningItems">[] = []
  for (const message of messages) {
    if (message.role !== "assistant") continue
    // Keys are `<messageId>:<quizId>`, so one message's quizzes share a prefix.
    items.push(
      ...(await ctx.db
        .query("learningItems")
        .withIndex("by_project_teachKey", (q) =>
          q
            .eq("projectId", projectId)
            .gte("teachKey", `${message._id}:`)
            .lt("teachKey", `${message._id};`)
        )
        .collect())
    )
  }
  return items
}

/**
 * Returns the latest recorded answer for every quiz in a Teach session, keyed
 * by message ID and then quiz ID, so the lesson shows answered state on reload.
 * The result may also carry other message IDs from the same unit; callers look
 * up only the messages they show.
 */
export const answeredQuizzes = query({
  args: { chatId: v.id("workspaceChats") },
  handler: async (ctx, { chatId }) => {
    const chat = await ctx.db.get(chatId)
    if (!chat || chat.purpose !== "teach" || !chat.projectId) return {}
    const answered: Record<
      string,
      Record<string, { selectedOptionIds: string[]; correct: boolean }>
    > = {}
    for (const item of await sessionQuizItems(ctx, chat, chat.projectId)) {
      const event = await ctx.db
        .query("studyEvents")
        .withIndex("by_item_occurredAt", (q) => q.eq("itemId", item._id))
        .order("desc")
        .filter((q) => q.eq(q.field("eventType"), "answer"))
        .first()
      if (!event || event.answer === undefined || !event.outcome) continue
      const separator = item.teachKey!.indexOf(":")
      const messageId = item.teachKey!.slice(0, separator)
      const quizId = item.teachKey!.slice(separator + 1)
      const selectedOptionIds =
        typeof event.answer === "boolean"
          ? [String(event.answer)]
          : Array.isArray(event.answer)
            ? event.answer
            : [event.answer]
      answered[messageId] = {
        ...answered[messageId],
        [quizId]: { selectedOptionIds, correct: event.outcome === "correct" },
      }
    }
    return answered
  },
})

/**
 * Returns the learner's answers to a Teach session's pre-check: the quizzes in
 * the first tutor reply, each with its concept, question, and whether the
 * latest answer was right. Unanswered pre-check quizzes are left out. The chat
 * route sends these with `Plan my lesson` so the tutor can skip known sections.
 */
export const precheckResults = query({
  args: { chatId: v.id("workspaceChats") },
  handler: async (ctx, { chatId }) => {
    const chat = await ctx.db.get(chatId)
    if (!chat || chat.purpose !== "teach" || !chat.projectId) return []
    const projectId = chat.projectId
    const first = await ctx.db
      .query("workspaceChatMessages")
      .withIndex("by_chat_createdAt", (q) => q.eq("chatId", chatId))
      .filter((q) => q.eq(q.field("role"), "assistant"))
      .first()
    if (!first) return []
    const items = await ctx.db
      .query("learningItems")
      .withIndex("by_project_teachKey", (q) =>
        q
          .eq("projectId", projectId)
          .gte("teachKey", `${first._id}:`)
          .lt("teachKey", `${first._id};`)
      )
      .collect()
    const results: Array<{
      concept: string
      question: string
      correct: boolean
      guessed: boolean
    }> = []
    for (const item of items) {
      const event = await ctx.db
        .query("studyEvents")
        .withIndex("by_item_occurredAt", (q) => q.eq("itemId", item._id))
        .order("desc")
        .filter((q) => q.eq(q.field("eventType"), "answer"))
        .first()
      if (!event?.outcome) continue
      results.push({
        concept: item.title,
        question: item.question ?? "",
        correct: event.outcome === "correct",
        guessed: event.confidence === "guess",
      })
    }
    return results
  },
})
