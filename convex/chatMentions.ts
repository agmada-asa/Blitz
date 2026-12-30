/**
 * Loads what an @ mention in a chat message brings with it, for the server to
 * turn into text (`lib/server/chat-turn/mentions.ts`). Lessons and files are
 * read here; labs and recordings are on disk, and chats and projects already
 * have queries of their own.
 *
 * IDs come from the browser as plain strings, so each is checked first, and
 * something deleted since it was mentioned is null rather than an error.
 */

import { v } from "convex/values"

import { query, type QueryCtx } from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import { quizFromItem } from "./quizFields"
import { sourcesInUnit } from "./sourceUnits"
import { chunkLocation } from "../lib/citations"
import { cutText } from "../lib/cut-text"
import { correctAnswerText, quizAnswerText } from "../lib/drill"

/** Most passages found past the part of a long file kept on its row. */
const MAX_LATER_PASSAGES = 6

/** Most answers returned for one lesson, latest first. */
const MAX_ANSWERS = 60

/**
 * Searches a whole book for the question. Its row keeps only the start of it,
 * so a passage further on is found in its chunks.
 */
async function laterPassages(
  ctx: Pick<QueryCtx, "db">,
  source: Doc<"sources">,
  question: string
) {
  if (!question.trim()) return []
  const chunks = await ctx.db
    .query("sourceChunks")
    .withSearchIndex("search_text", (q) =>
      q
        .search("text", cutText(question, 500))
        .eq("projectId", source.projectId)
        .eq("sourceId", source._id)
    )
    .take(MAX_LATER_PASSAGES * 2)
  return chunks
    .filter((chunk) => chunk.endOffset > source.extractedText.length)
    .slice(0, MAX_LATER_PASSAGES)
    .map((chunk) => ({
      chunkId: chunk._id,
      label: chunkLocation(chunk)?.label ?? chunk.sectionTitle ?? null,
      text: chunk.text,
    }))
}

/** Shapes one file for the prompt. */
async function fileText(ctx: Pick<QueryCtx, "db">, source: Doc<"sources">, question: string) {
  const last = await ctx.db
    .query("sourceChunks")
    .withIndex("by_source_ordinal", (q) => q.eq("sourceId", source._id))
    .order("desc")
    .first()
  /** Whether the row keeps only the start of the file, as it does for a whole book. */
  const partial = Boolean(last && last.endOffset > source.extractedText.length)
  return {
    sourceId: source._id,
    filename: source.filename,
    text: source.extractedText,
    partial,
    later: partial ? await laterPassages(ctx, source, question) : [],
  }
}

/** Reads a mentioned file. Null when it is gone. */
export const file = query({
  args: { sourceId: v.string(), question: v.string() },
  handler: async (ctx, { sourceId, question }) => {
    const id = ctx.db.normalizeId("sources", sourceId)
    const source = id ? await ctx.db.get(id) : null
    if (!source) return null
    return { projectId: source.projectId, ...(await fileText(ctx, source, question)) }
  },
})

/**
 * Lists how the learner last answered each of a lesson's questions, latest
 * first. Questions they haven't answered are left out, so the tutor doesn't
 * give one away, and so are exam papers' and ones replaced since.
 */
async function lessonAnswers(ctx: Pick<QueryCtx, "db">, unitId: Id<"units">) {
  const items = await ctx.db
    .query("learningItems")
    .withIndex("by_unit", (q) => q.eq("unitId", unitId))
    .collect()
  const answered = items
    .filter((item) => item.lastAnsweredAt && item.question && item.origin !== "exam" && !item.archivedAt)
    .sort((a, b) => b.lastAnsweredAt! - a.lastAnsweredAt!)
    .slice(0, MAX_ANSWERS)
  return Promise.all(
    answered.map(async (item) => {
      const events = await ctx.db
        .query("studyEvents")
        .withIndex("by_item_occurredAt", (q) => q.eq("itemId", item._id))
        .order("desc")
        .take(5)
      const latest = events.find((event) => event.eventType === "answer")
      const given = latest?.answer
      const quiz = quizFromItem(item)
      return {
        question: item.question!,
        right: item.lastOutcome === "correct",
        guessed: latest?.confidence === "guess",
        /** Empty when they answered from memory and marked themselves. */
        answer:
          given === undefined
            ? ""
            : quizAnswerText(quiz, Array.isArray(given) ? given : [String(given)]),
        correctAnswer: correctAnswerText(quiz),
      }
    })
  )
}

/**
 * Reads a mentioned lesson: what has been taught, the unit's files, and how
 * the learner answered its questions. A unit that hasn't been taught still has
 * its files. Null when the unit is gone.
 */
export const lesson = query({
  args: { unitId: v.string(), question: v.string() },
  handler: async (ctx, { unitId, question }) => {
    const id = ctx.db.normalizeId("units", unitId)
    const unit = id ? await ctx.db.get(id) : null
    if (!unit) return null
    const chat = await ctx.db
      .query("workspaceChats")
      .withIndex("by_unit_updatedAt", (q) => q.eq("unitId", unit._id))
      .order("desc")
      .first()
    const messages = chat?.teachOutline
      ? await ctx.db
          .query("workspaceChatMessages")
          .withIndex("by_chat_createdAt", (q) => q.eq("chatId", chat._id))
          .order("asc")
          .collect()
      : []
    const sources = (await sourcesInUnit(ctx, unit._id)).filter((source) =>
      source.extractedText.trim()
    )
    return {
      projectId: unit.projectId,
      title: unit.title,
      outline: chat?.teachOutline ?? null,
      // The shape `readTaughtLesson` in `lib/refresh.ts` takes.
      messages: messages.map((message) => ({
        id: String(message._id),
        role: message.role,
        status: message.status,
        content: message.content,
        clientMessageId: message.clientMessageId ?? null,
        replacesMessageId: message.replacesMessageId ? String(message.replacesMessageId) : null,
        redoSectionId: message.redoSectionId ?? null,
        createdAt: message.createdAt,
        citations: message.citations ?? [],
      })),
      files: await Promise.all(
        sources
          .sort((a, b) => a.createdAt - b.createdAt)
          .map((source) => fileText(ctx, source, question))
      ),
      answers: await lessonAnswers(ctx, unit._id),
    }
  },
})

/**
 * Finds the files a saved mention can be cited from: the file itself, or a
 * lesson's. Empty for other kinds, and for something deleted since.
 */
export async function mentionedSources(
  ctx: Pick<QueryCtx, "db">,
  mention: Doc<"workspaceChatAttachments">["mention"]
): Promise<Doc<"sources">[]> {
  if (mention?.type === "file") {
    const id = ctx.db.normalizeId("sources", mention.id)
    const source = id ? await ctx.db.get(id) : null
    return source ? [source] : []
  }
  if (mention?.type === "lesson") {
    const id = ctx.db.normalizeId("units", mention.id)
    return id ? sourcesInUnit(ctx, id) : []
  }
  return []
}
