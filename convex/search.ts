/**
 * What search reads from the database: the words inside files, lessons, chats
 * and questions, and the lesson sections and cards whose names the browser
 * matches itself.
 *
 * Each query reads the typed text with `lib/search.ts`, as the browser does,
 * and returns short passages rather than whole rows. They are asked for once
 * per search and never subscribed to, so a reply being written doesn't rerun
 * them. Things in archived projects, archived chats, exam questions and lesson
 * replies that were taught again are left out.
 */

import { v } from "convex/values"

import { query, type QueryCtx } from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import { isPracticeQuestion } from "./practice"
import { quizFromItem } from "./quizFields"
import {
  indexWords,
  passageAround,
  readSearch,
  termTest,
  termsNeeded,
  withoutKind,
  type SearchQuery,
} from "../lib/search"
import { readableText } from "../lib/search-text"
import { parseTeachOutline, parseTeachSectionMarker, isTeachPrecheck } from "../lib/teach"

/**
 * Rows read from an index for one search. What is archived or doesn't count is
 * read past, so this is more than are kept. Convex reads at most 1,024.
 */
const MAX_ROWS = 800

/** Bytes read for one search. Convex allows 16 MiB, and the last row or two can be 1 MiB each. */
const MAX_BYTES = 8_000_000

/** Files kept, and passages kept of each, so one long book can't hide the rest. */
const MAX_FILES = 40
const PASSAGES_PER_FILE = 20

/** Chats kept for one search, and lesson sections. Each has its own limit, so neither can hide the other. */
const MAX_CHATS = 120
const MAX_SECTIONS = 120

/** Chats of one project looked through, and how many besides lessons are looked in. */
const MAX_PROJECT_CHATS = 800
const MAX_CHATS_LOOKED_IN = 160

/** Messages looked at in each of those. A lesson is one long chat, with a result for each section. */
const MESSAGES_PER_CHAT = 12
const MESSAGES_PER_LESSON = 40

/** How much of what a search may read goes to a project's lessons before its chats, since a lesson can have a result for every section. */
const LESSON_SHARE = 0.7

/** Questions kept for one search. */
const MAX_QUESTIONS = 80

/** Chats looked at by title. */
const MAX_TITLES = 40

/** Lesson replies without a section marker whose section is looked up, and how far back. */
const MAX_SECTION_LOOKUPS = 8
const SECTION_LOOK_BACK = 10

/** Arguments every text search takes. */
const searchArgs = { text: v.string(), projectId: v.optional(v.id("projects")) }

/** The part of the context these functions read with. */
type ReadContext = Pick<QueryCtx, "db">

/** What one search looks for, worked out once. */
type Search = {
  query: SearchQuery
  /** Words for a full-text index; empty when the search is too short for one. */
  words: string
  /**
   * Lists the terms a text has, or null when it has too few to match. The rest
   * can be in `title`, what the text belongs to, but not all of them.
   */
  found: (text: string, title?: string) => string[] | null
}

/** Reads the typed text and prepares its tests. */
function searchFor(text: string): Search {
  const query = readSearch(text)
  // The browser may take the word for a kind back, so that word is looked for too.
  const every = [...new Set([...query.terms, ...withoutKind(query).terms])]
  const tests = every.map((term) => ({ term, test: termTest(term) }))
  const needed = termsNeeded(query)
  return {
    query,
    words: indexWords(query),
    found(value, title = "") {
      const inText = tests.filter(({ test }) => test.test(value)).map(({ term }) => term)
      if (!inText.some((term) => query.terms.includes(term))) return null
      const either = tests.filter(({ term, test }) => inText.includes(term) || test.test(title))
      return either.filter(({ term }) => query.terms.includes(term)).length >= needed ? inText : null
    },
  }
}

/** Joins a lesson's name and its sections' names, or only one section's. */
function lessonTitles(chat: Doc<"workspaceChats">, sectionId?: string | null): string {
  const sections = chat.teachOutline?.sections ?? []
  const named = sectionId === undefined ? sections : sections.filter(({ id }) => id === sectionId)
  return [chat.title, ...named.map(({ title }) => title)].join(" ")
}

/** Counts what a search has read, to stop before Convex would. */
type Reading = { rows: number; bytes: number }

/** How much of what a query may read a row takes, with all that is saved on it, such as a reply's citations. */
function sizeOf(row: object): number {
  return new TextEncoder().encode(JSON.stringify(row)).length
}

/** Counts one more row, and says whether that was the last there is room for. */
function readEnough(reading: Reading, row: object): boolean {
  reading.rows += 1
  reading.bytes += sizeOf(row)
  return !hasRoom(reading)
}

/** Whether a search may read on, within a share of all it may read. */
function hasRoom(reading: Reading, share = 1): boolean {
  return reading.rows < MAX_ROWS * share && reading.bytes < MAX_BYTES * share
}

/** Reads projects by ID, each once, and leaves out archived ones. */
function openProjects(ctx: ReadContext) {
  const seen = new Map<Id<"projects">, Promise<Doc<"projects"> | null>>()
  return (projectId: Id<"projects">): Promise<Doc<"projects"> | null> => {
    const known = seen.get(projectId)
    if (known) return known
    const project = ctx.db.get(projectId).then((row) => (row && !row.archivedAt ? row : null))
    seen.set(projectId, project)
    return project
  }
}

/** Removes the page, slide and time markers that extraction adds to a file's text. */
function withoutMarkers(text: string): string {
  return text.replace(/\[(?:Page|Slide|Part)\s[^\]\n]{1,24}\]|\[(?:\d{1,2}:)?\d{1,2}:\d{2}\]/gi, " ")
}

/** Lists the pages or slides of a passage that have the words searched for. */
function matchingParts(
  chunk: Doc<"sourceChunks">,
  search: Search
): { part: "page" | "slide"; parts: number[] } | null {
  const parts: number[] = []
  let part: "page" | "slide" | null = null
  for (const { kind, value, startOffset, endOffset } of chunk.references) {
    if (kind !== "page" && kind !== "slide") continue
    const from = Math.max(0, startOffset - chunk.startOffset)
    const to = Math.min(chunk.text.length, endOffset - chunk.startOffset)
    const number = Number(value)
    if (to <= from || !Number.isSafeInteger(number) || number < 1) continue
    if (!search.found(chunk.text.slice(from, to))) continue
    part = kind
    parts.push(number)
  }
  return part ? { part, parts } : null
}

/** Finds files with the words in their text, best first, with the pages or slides that have them. */
export const files = query({
  args: searchArgs,
  handler: async (ctx, { text, projectId }) => {
    const search = searchFor(text)
    if (!search.words) return []
    const chunks = ctx.db.query("sourceChunks").withSearchIndex("search_text", (q) => {
      const words = q.search("text", search.words)
      return projectId ? words.eq("projectId", projectId) : words
    })
    const project = openProjects(ctx)
    const files = new Map<
      Id<"sources">,
      {
        sourceId: Id<"sources">
        projectId: Id<"projects">
        passage: string
        found: string[]
        part: "page" | "slide" | null
        parts: number[]
      }
    >()
    const passages = new Map<Id<"sources">, number>()
    const reading: Reading = { rows: 0, bytes: 0 }
    for await (const chunk of chunks) {
      if (readEnough(reading, chunk)) break
      const file = files.get(chunk.sourceId)
      const kept = passages.get(chunk.sourceId) ?? 0
      if (kept >= PASSAGES_PER_FILE) continue
      if (!(await project(chunk.projectId))) continue
      const found = search.found(chunk.text, chunk.sourceFilename)
      if (!found) continue
      passages.set(chunk.sourceId, kept + 1)
      const pages = matchingParts(chunk, search)
      if (file) {
        file.part ??= pages?.part ?? null
        file.parts.push(...(pages?.parts ?? []))
        file.found = [...new Set([...file.found, ...found])]
        continue
      }
      files.set(chunk.sourceId, {
        sourceId: chunk.sourceId,
        projectId: chunk.projectId,
        passage: passageAround(readableText(withoutMarkers(chunk.text)), search.query.terms),
        found,
        part: pages?.part ?? null,
        parts: pages?.parts ?? [],
      })
      if (files.size >= MAX_FILES) break
    }
    return [...files.values()].map((file) => ({
      ...file,
      parts: [...new Set(file.parts)].sort((a, b) => a - b),
    }))
  },
})

/** What a search has found so far, so it doesn't read on for what it can't use. */
type Found = { hasChat: (chatId: Id<"workspaceChats">) => boolean; hasEverySection: () => boolean }

/**
 * Reads messages with the words in them, best first, in one project's chats or
 * in all, until there is no more room. In one project it reads the best one of
 * every lesson, then the next best of each, until they have had their share.
 * It then does the same for its chats. None is left out because others are long
 * or only have some of the words.
 */
async function* messagesWith(
  ctx: ReadContext,
  search: Search,
  projectId: Id<"projects"> | undefined,
  reading: Reading,
  found: Found
): AsyncGenerator<Doc<"workspaceChatMessages">> {
  if (!projectId) {
    for await (const message of ctx.db
      .query("workspaceChatMessages")
      .withSearchIndex("search_content", (q) => q.search("content", search.words))) {
      yield message
      if (readEnough(reading, message)) return
    }
    return
  }
  // Messages don't say which project they are in, so its chats are looked in one by one.
  const lessons: Id<"workspaceChats">[] = []
  const others: Id<"workspaceChats">[] = []
  let looked = 0
  for await (const chat of ctx.db
    .query("workspaceChats")
    .withIndex("by_project_updatedAt", (q) => q.eq("projectId", projectId))
    .order("desc")) {
    if (!chat.isArchived) (chat.purpose === "teach" ? lessons : others).push(chat._id)
    looked += 1
    reading.bytes += sizeOf(chat)
    // Leaves room for the messages, which are what is searched.
    if (looked >= MAX_PROJECT_CHATS || reading.bytes >= MAX_BYTES / 2) break
  }
  /** Starts on one chat's messages with the words in them, best first. */
  const begin = (chatId: Id<"workspaceChats">, left: number) => ({
    chatId,
    left,
    messages: ctx.db
      .query("workspaceChatMessages")
      .withSearchIndex("search_content", (q) => q.search("content", search.words).eq("chatId", chatId))
      [Symbol.asyncIterator](),
  })
  type Waiting = ReturnType<typeof begin>[]
  /**
   * Reads the next best message of each chat waiting, while less than `share`
   * of the room is used. Those with more to read wait behind any it didn't reach.
   */
  async function* readRound(waiting: Waiting, share: number): AsyncGenerator<Doc<"workspaceChatMessages">> {
    const again: Waiting = []
    while (waiting.length && hasRoom(reading, share)) {
      const chat = waiting.shift()!
      if (found.hasChat(chat.chatId)) continue
      const { value, done } = await chat.messages.next()
      if (done) continue
      yield value
      readEnough(reading, value)
      chat.left -= 1
      if (chat.left > 0) again.push(chat)
    }
    waiting.push(...again)
  }

  const inLessons = lessons.map((chatId) => begin(chatId, MESSAGES_PER_LESSON))
  const inChats = others.slice(0, MAX_CHATS_LOOKED_IN).map((chatId) => begin(chatId, MESSAGES_PER_CHAT))
  while (inLessons.length && !found.hasEverySection() && hasRoom(reading, LESSON_SHARE))
    yield* readRound(inLessons, LESSON_SHARE)
  while ((inLessons.length || inChats.length) && hasRoom(reading)) {
    yield* readRound(inChats, 1)
    if (found.hasEverySection()) inLessons.length = 0
    yield* readRound(inLessons, 1)
  }
}

/** Whether a lesson reply has been taught again, so another stands in its place. */
async function wasReplaced(
  ctx: ReadContext,
  message: Doc<"workspaceChatMessages">,
  reading: Reading
): Promise<boolean> {
  const redone = await ctx.db
    .query("workspaceChatMessages")
    .withIndex("by_replaces", (q) => q.eq("replacesMessageId", message._id))
    .collect()
  for (const reply of redone) reading.bytes += sizeOf(reply)
  return redone.some(
    (reply) =>
      reply.status === "completed" && parseTeachSectionMarker(reply.content)?.kind === "section"
  )
}

/** Finds the section a reply without a marker of its own was written in. */
async function sectionBefore(
  ctx: ReadContext,
  message: Doc<"workspaceChatMessages">,
  reading: Reading
): Promise<string | undefined> {
  const earlier = ctx.db
    .query("workspaceChatMessages")
    .withIndex("by_chat_createdAt", (q) =>
      q.eq("chatId", message.chatId).lt("createdAt", message.createdAt)
    )
    .order("desc")
  let looked = 0
  for await (const before of earlier) {
    const marker = before.role === "assistant" ? parseTeachSectionMarker(before.content) : undefined
    if (marker) return marker.kind === "section" ? marker.id : undefined
    looked += 1
    if (readEnough(reading, before) || looked >= SECTION_LOOK_BACK) break
  }
  return undefined
}

/**
 * Finds lessons and chats with the words in them, best first: each lesson
 * section once, and each chat once at its best message.
 */
export const conversations = query({
  args: searchArgs,
  handler: async (ctx, { text, projectId }) => {
    const search = searchFor(text)
    const project = openProjects(ctx)
    type Lesson = {
      projectId: Id<"projects">
      unitId: Id<"units">
      sectionId: string | null
      messageId: Id<"workspaceChatMessages">
      passage: string
      found: string[]
    }
    type Chat = {
      chatId: Id<"workspaceChats">
      title: string
      projectId: Id<"projects"> | null
      projectTitle: string | null
      messageId: Id<"workspaceChatMessages"> | null
      passage: string
      found: string[]
      at: number
    }
    const lessons = new Map<string, Lesson>()
    const chats = new Map<Id<"workspaceChats">, Chat>()
    if (!search.words) return { lessons: [], chats: [] }

    /** Reads a chat once, or null for one that search leaves out. */
    const rows = new Map<Id<"workspaceChats">, { chat: Doc<"workspaceChats">; project: Doc<"projects"> | null } | null>()
    const readChat = async (chatId: Id<"workspaceChats">) => {
      const known = rows.get(chatId)
      if (known !== undefined) return known
      const chat = await ctx.db.get(chatId)
      const owner = chat?.projectId ? await project(chat.projectId) : null
      let kept = Boolean(chat && !chat.isArchived && (!chat.projectId || owner))
      if (chat && kept && chat.purpose === "teach") {
        // A lesson that was started over leaves an older session behind.
        const latest = chat.unitId
          ? await ctx.db
              .query("workspaceChats")
              .withIndex("by_unit_updatedAt", (q) => q.eq("unitId", chat.unitId))
              .order("desc")
              .first()
          : null
        kept = latest?._id === chat._id
      }
      const row = chat && kept ? { chat, project: owner } : null
      rows.set(chatId, row)
      return row
    }

    const reading: Reading = { rows: 0, bytes: 0 }
    let lookups = 0
    const soFar: Found = { hasChat: (chatId) => chats.has(chatId), hasEverySection: () => lessons.size >= MAX_SECTIONS }
    for await (const message of messagesWith(ctx, search, projectId, reading, soFar)) {
      if (message.status === "running") continue
      const row = await readChat(message.chatId)
      if (!row) continue
      const { chat } = row
      const words = readableText(message.content)
      const passage = passageAround(words, search.query.terms)
      if (chat.purpose !== "teach") {
        const found = chats.has(chat._id) || chats.size >= MAX_CHATS ? null : search.found(words, chat.title)
        if (!found) continue
        chats.set(chat._id, {
          chatId: chat._id,
          title: chat.title,
          projectId: chat.projectId ?? null,
          projectTitle: row.project?.title ?? null,
          messageId: message._id,
          passage,
          found,
          at: chat.updatedAt,
        })
        continue
      }
      // A lesson is its replies: what the learner sent is only how they moved through it.
      if (message.role !== "assistant" || !chat.unitId || !chat.projectId || lessons.size >= MAX_SECTIONS) continue
      if (parseTeachOutline(message.content) && !parseTeachSectionMarker(message.content)) continue
      if (isTeachPrecheck(message.content)) continue
      if (message.replacesMessageId && message.status === "failed") continue
      const marker = parseTeachSectionMarker(message.content)
      let sectionId = marker?.kind === "section" ? marker.id : undefined
      if (sectionId && lessons.has(`${chat.unitId}:${sectionId}`)) continue
      if (!search.found(words, lessonTitles(chat)) || (await wasReplaced(ctx, message, reading))) continue
      if (!marker && lookups < MAX_SECTION_LOOKUPS) {
        lookups += 1
        sectionId = await sectionBefore(ctx, message, reading)
      }
      const found = search.found(words, lessonTitles(chat, sectionId ?? null))
      const key = `${chat.unitId}:${sectionId ?? ""}`
      if (!found || lessons.has(key)) continue
      lessons.set(key, {
        projectId: chat.projectId,
        unitId: chat.unitId,
        sectionId: sectionId ?? null,
        messageId: message._id,
        passage,
        found,
      })
    }

    // Older chats than the browser lists can still be found by name.
    const titled = await ctx.db
      .query("workspaceChats")
      .withSearchIndex("search_title", (q) => {
        const words = q.search("title", search.words)
        return projectId ? words.eq("projectId", projectId) : words
      })
      .take(MAX_TITLES)
    for (const { _id } of titled) {
      const row = await readChat(_id)
      if (!row || row.chat.purpose === "teach" || chats.has(_id)) continue
      chats.set(_id, {
        chatId: _id,
        title: row.chat.title,
        projectId: row.chat.projectId ?? null,
        projectTitle: row.project?.title ?? null,
        messageId: null,
        passage: "",
        found: [],
        at: row.chat.updatedAt,
      })
    }
    return { lessons: [...lessons.values()], chats: [...chats.values()] }
  },
})

/** Finds practice questions by their wording, best first, without their answers. */
export const questions = query({
  args: searchArgs,
  handler: async (ctx, { text, projectId }) => {
    const search = searchFor(text)
    if (!search.words) return []
    const items = ctx.db.query("learningItems").withSearchIndex("search_question", (q) => {
      const words = q.search("question", search.words)
      return projectId ? words.eq("projectId", projectId) : words
    })
    const project = openProjects(ctx)
    const found = []
    const reading: Reading = { rows: 0, bytes: 0 }
    for await (const item of items) {
      if (found.length >= MAX_QUESTIONS || readEnough(reading, item)) break
      // One without a unit has no quiz to open it in.
      if (!item.unitId || !isPracticeQuestion(item)) continue
      if (!search.found(readableText(item.question ?? ""))) continue
      if (!(await project(item.projectId))) continue
      const { type, question, options, prompts } = quizFromItem(item)
      found.push({
        itemId: item._id,
        projectId: item.projectId,
        unitId: item.unitId,
        type,
        question,
        options,
        prompts: prompts ?? [],
        at: item.createdAt,
      })
    }
    return found
  },
})

/**
 * Lists the lesson sections and cards of a project, for the browser to match by
 * name. A card comes without its passage and citations, which search never shows.
 * @returns Null when the project is gone.
 */
export const lessonsAndCards = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    if (!(await ctx.db.get(projectId))) return null
    const units = await ctx.db
      .query("units")
      .withIndex("by_project_order", (q) => q.eq("projectId", projectId))
      .collect()
    return Promise.all(
      units.map(async (unit) => {
        const [chat, ready] = await Promise.all([
          ctx.db
            .query("workspaceChats")
            .withIndex("by_unit_updatedAt", (q) => q.eq("unitId", unit._id))
            .order("desc")
            .first(),
          ctx.db
            .query("refreshDecks")
            .withIndex("by_unit_status_startedAt", (q) => q.eq("unitId", unit._id).eq("status", "ready"))
            .order("desc")
            .first(),
        ])
        const taught = new Set(chat?.teachTaughtSectionIds ?? [])
        return {
          unitId: unit._id,
          sections: (chat?.teachOutline?.sections ?? []).map(({ id, title, concepts }) => ({
            id,
            title,
            concepts: concepts ?? [],
            taught: taught.has(id),
          })),
          cards: (ready?.deck?.cards ?? []).map(
            ({ sectionId, concept, front, idea, example, fromLesson, watchOut }) => ({
              sectionId,
              concept,
              front,
              idea,
              ...(example ? { example } : {}),
              ...(fromLesson ? { fromLesson } : {}),
              ...(watchOut ? { watchOut } : {}),
            })
          ),
          cardsAt: ready ? (ready.finishedAt ?? ready.startedAt) : 0,
        }
      })
    )
  },
})
