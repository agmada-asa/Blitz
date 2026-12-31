/**
 * Reads what a chat message mentions with `@`, before its turn is saved.
 *
 * The browser sends only what each mention points at. The text is read here,
 * from the database or the project's folder, and joins the message's other
 * attachments, so a rebuilt conversation and citations treat it like any file.
 * A mentioned project is searched like an attached one instead.
 */

import type { ConvexHttpClient } from "convex/browser"

import { api } from "../../../convex/_generated/api.js"
import type { Id } from "../../../convex/_generated/dataModel.js"
import { MENTION_KINDS, type ChatMention } from "../../chat-mentions.ts"
import { requestText } from "../../chat-request-text.ts"
import { citationKey, markedText } from "../../citable-text.ts"
import { citationLinkProse, passageScore, sourcePassages } from "../../citations.ts"
import { characterBoundary, cutText } from "../../cut-text.ts"
import { readTaughtLesson, withoutCitationLabels } from "../../refresh.ts"
import { CardChatError } from "../card-chat.ts"
import { labFolderPath, readLabManifest } from "../labs/app-folders.ts"
import { readLabText } from "../labs/app-text.ts"
import { chatSearches } from "../workspace-chat-prompt.ts"
import {
  MAX_WORKSPACE_CHAT_ATTACHMENT_CHARACTERS,
  type WorkspaceChatInlineAttachment,
  type WorkspaceChatRequest,
} from "../workspace-chat.ts"
import { textCopy } from "./course-files.ts"

/**
 * Most characters of one mention saved with its message, for finding the
 * passages closest to the question. The whole text goes in the agent's folder.
 */
const MAX_MENTION_CHARACTERS = 24_000

/** Least a mention is worth sending with, when the message carries a lot. */
const MIN_MENTION_CHARACTERS = 1_000

/** Most characters of one mention written to the agent's folder. */
const MAX_FULL_TEXT = 2_000_000

/** Most projects one message can search. */
const MAX_PROJECTS = 3

/** Stands where part of a text was left out. */
const GAP = "\n\n[…]\n\n"

/** Something mentioned, as text. */
type MentionText = {
  projectId?: Id<"projects">
  /** Writes it in at most `limit` characters, choosing the parts that suit the question. */
  within: (limit: number) => string
  /** All of it that is kept in one piece, for the agent's folder. */
  full: string
  /** Whether `full` has the links that cite its passages already. */
  linked?: boolean
  /** Whether `full` lacks the later part of a file, as it does for a whole book. */
  partial?: boolean
  /** Passages found past the part of a book kept with it. */
  chunkIds?: Id<"sourceChunks">[]
}

/** Says that something mentioned can't be used, in words the composer shows. */
const refuse = (message: string) => new CardChatError("invalid-input", message)

/**
 * Cuts a text to a length. The opening stays, since it says what the text is,
 * and the rest of the room goes to the passages that share most words with the
 * question, in the order the text has them.
 */
export function mentionExcerpt(text: string, limit: number, question: string): string {
  if (text.length <= limit) return text
  const passages = sourcePassages(text)
  const chosen = new Set<number>()
  let left = limit
  /** Takes a passage when there is room for it, its page and a gap. */
  const take = (index: number): boolean => {
    const size = passages[index].text.length + passages[index].label.length + GAP.length + 3
    if (size > left) return false
    left -= size
    chosen.add(index)
    return true
  }
  for (let index = 0; index < passages.length && left > limit * 0.65; index += 1)
    if (!take(index)) break
  passages
    .map((passage, index) => ({ index, score: passageScore(passage, question) }))
    .filter(({ index }) => !chosen.has(index))
    .sort((a, b) => b.score - a.score)
    .forEach(({ index }) => take(index))
  // One passage can be longer than all the room there is.
  if (!chosen.size) return cutText(text, limit)
  let written = ""
  let previous = -1
  for (const index of [...chosen].sort((a, b) => a - b)) {
    const { text: passage, label } = passages[index]
    if (index === previous + 1) written += `${written ? "\n\n" : ""}${passage}`
    // After a gap, the page it is on has to be said again.
    else written += `${GAP}${passage.startsWith("[") ? "" : `[${label}]\n`}${passage}`
    previous = index
  }
  return written
}

/** Shares room between texts: short ones take what they need, and long ones divide the rest. */
function shareRoom(lengths: readonly number[], room: number): number[] {
  const shares = new Array<number>(lengths.length).fill(0)
  let left = room
  let waiting = lengths.length
  for (const { length, index } of lengths
    .map((length, index) => ({ length, index }))
    .sort((a, b) => a.length - b.length)) {
    shares[index] = Math.min(length, Math.floor(left / waiting))
    left -= shares[index]
    waiting -= 1
  }
  return shares
}

/** A file's text, and what a search found past the part that is kept with it. */
type FileText = {
  filename: string
  text: string
  later: { label: string | null; text: string }[]
}

/** Writes one file within a limit. A whole book's later passages come first, since its opening is the least of it. */
function fileWithin({ text, later }: FileText, limit: number, question: string): string {
  let found = ""
  for (const passage of later) {
    const next = `${GAP}${passage.label ? `[${passage.label}]\n` : ""}${passage.text}`
    if (found.length + next.length > limit / 2) break
    found += next
  }
  return `${mentionExcerpt(text, limit - found.length, question)}${found}`
}

/** Reads a mentioned file. */
async function fileMention(
  client: ConvexHttpClient,
  { id }: ChatMention,
  question: string
): Promise<MentionText | null> {
  const file = await client.query(api.chatMentions.file, { sourceId: id, question })
  if (!file) return null
  const text = file.text.trim() ? file : { ...file, text: "[Blitz couldn't read any text in this file.]" }
  return {
    projectId: file.projectId,
    within: (limit) => fileWithin(text, limit, question),
    full: textCopy(file.filename, file.sourceId, text.text),
    linked: true,
    partial: file.partial,
    chunkIds: file.later.map(({ chunkId }) => chunkId),
  }
}

/** Reads a mentioned lesson: what it taught, the learner's answers and its files. */
async function lessonMention(
  client: ConvexHttpClient,
  { id }: ChatMention,
  question: string
): Promise<MentionText | null> {
  const lesson = await client.query(api.chatMentions.lesson, { unitId: id, question })
  if (!lesson) return null
  const taught = lesson.outline ? readTaughtLesson(lesson.outline, lesson.messages) : null
  const lessonText = (taught?.sections ?? [])
    .map(({ title, paragraphs }) =>
      [
        `## ${title}`,
        ...paragraphs.map(({ messageId, markdown }) =>
          withoutCitationLabels(markdown, taught!.citations[messageId] ?? [])
        ),
      ].join("\n\n")
    )
    .join("\n\n")
  const untaught = (lesson.outline?.sections ?? [])
    .filter(({ id: section }) => !taught?.sections.some((item) => item.id === section))
    .map(({ title }) => title)
  const answers = lesson.answers
    .map(({ question: asked, right, guessed, answer, correctAnswer }) =>
      [
        `- ${right ? (guessed ? "Right, but a guess" : "Right") : "Wrong"}: ${asked.replace(/\s+/g, " ").trim()}`,
        answer ? `  They answered: ${answer}` : "",
        !right && correctAnswer ? `  Right answer: ${correctAnswer}` : "",
      ]
        .filter(Boolean)
        .join("\n")
    )
    .join("\n")
  /** Puts the parts together, saying plainly which are missing. */
  const write = (parts: { lesson: string; answers: string; files: readonly string[] }) =>
    [
      `THE LESSON\n${parts.lesson || "It hasn't been taught yet."}`,
      untaught.length && lessonText ? `Not taught yet: ${untaught.join("; ")}` : "",
      `HOW THE LEARNER ANSWERED ITS QUESTIONS, LATEST FIRST\n${parts.answers || "They haven't answered any yet."}`,
      parts.files.length
        ? `ITS FILES\n${lesson.files.map(({ filename }, index) => `File: ${filename}\n${parts.files[index]}`).join("\n\n")}`
        : "It has no files.",
    ]
      .filter(Boolean)
      .join("\n\n")
  const headings = write({ lesson: "", answers: "", files: lesson.files.map(() => "") }).length
  return {
    projectId: lesson.projectId,
    within: (limit) => {
      const room = Math.max(0, limit - headings)
      const answerRoom = Math.min(answers.length, Math.floor(room / 5))
      const filesLength = lesson.files.reduce((sum, { text }) => sum + text.length, 0)
      const [lessonRoom, fileRoom] = shareRoom([lessonText.length, filesLength], room - answerRoom)
      const rooms = shareRoom(lesson.files.map(({ text }) => text.length), fileRoom)
      const text = write({
        lesson: mentionExcerpt(lessonText, lessonRoom, question),
        // Whole answers only, latest first.
        answers:
          answers.length <= answerRoom
            ? answers
            : answers.slice(0, Math.max(0, answers.lastIndexOf("\n- ", answerRoom))),
        files: lesson.files.map((file, index) => fileWithin(file, rooms[index], question)),
      })
      return cutText(text, limit)
    },
    full: write({
      lesson: lessonText,
      answers,
      files: lesson.files.map(({ sourceId, text, partial }) => {
        const copy = markedText(citationKey(sourceId, text), sourcePassages(text))
        return partial ? `${copy}\n\n[This file goes on past what is here.]` : copy
      }),
    }),
    linked: true,
    partial: lesson.files.some(({ partial }) => partial),
    chunkIds: lesson.files.flatMap(({ later }) => later.map(({ chunkId }) => chunkId)),
  }
}

/** Reads a mentioned lab: what it is for, its code and what the learner has done in it. */
async function labMention(
  client: ConvexHttpClient,
  { id }: ChatMention,
  question: string
): Promise<MentionText | null> {
  const lab = await client.query(api.labApps.get, { labId: id as Id<"labs"> })
  if (!lab) return null
  const root = await labFolderPath(lab.projectId, lab.folder)
  const manifest = await readLabManifest(root)
  if (!manifest) return null
  const { code, work } = await readLabText(root)
  const about = [manifest.summary, `It was asked for with: ${lab.request}`].filter(Boolean).join("\n")
  /** Puts the parts together. */
  const write = (parts: { work: string; code: string }) =>
    [
      `ABOUT THE LAB\n${about}`,
      `WHAT THE LEARNER HAS DONE IN IT\n${parts.work || "Nothing saved yet, or nothing Blitz can read."}`,
      `ITS CODE\n${parts.code || "Blitz couldn't read any."}`,
    ].join("\n\n")
  const headings = write({ work: "", code: "" }).length
  return {
    projectId: lab.projectId,
    within: (limit) => {
      const [workRoom, codeRoom] = shareRoom([work.length, code.length], Math.max(0, limit - headings))
      const text = write({
        work: mentionExcerpt(work, workRoom, question),
        code: mentionExcerpt(code, codeRoom, question),
      })
      return cutText(text, limit)
    },
    full: write({ work, code }),
  }
}

/** Reads what is said in a mentioned recording. */
async function recordingMention(
  { id, projectId }: ChatMention,
  question: string
): Promise<MentionText | null> {
  // Loaded when it is needed, since it brings the whole audio pipeline with it.
  const { projectAudioScript } = await import("../project-audio.ts")
  const script = await projectAudioScript(projectId!, id)
  if (!script) return null
  const text = script.turns
    .map(({ speaker, text: said }) => (script.kind === "podcast" ? `${speaker}: ${said}` : said))
    .join("\n\n")
  return {
    projectId: projectId as Id<"projects">,
    within: (limit) => mentionExcerpt(text, limit, question),
    full: text,
  }
}

/** An interactive page in a reply, whose HTML says nothing the reply doesn't. */
const PAGE_BLOCK = /^ {0,3}(`{3,}|~{3,})[ \t]*viz[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*$/gim

/** Reads a mentioned conversation, whose latest messages count most. */
async function chatMention(client: ConvexHttpClient, { id }: ChatMention): Promise<MentionText | null> {
  const chat = await client.query(api.workspaceChats.get, { chatId: id as Id<"workspaceChats"> })
  if (!chat) return null
  const messages = chat.messages
    .map((message) => ({ ...message, content: requestText(message) }))
    .filter(({ content }) => content.trim())
    .map(({ role, content, citations }) => {
      const text = content
        .replace(PAGE_BLOCK, "[An interactive page]")
        .replace(/\[([^\]]*)\]\(citation:([A-Za-z0-9_-]+)\)/g, (_, label: string, citationId: string) => {
          const citation = citations.find((item) => item.id === citationId)
          return citation ? (citationLinkProse(label, citation) ?? "") : label
        })
      return `${role === "user" ? "LEARNER" : "BLITZ"}: ${text}`
    })
  const full = messages.join("\n\n") || "Nothing has been said in it yet."
  return {
    ...(chat.projectId ? { projectId: chat.projectId } : {}),
    // The mark takes five characters, and moving to a whole character can add one back.
    within: (limit) =>
      full.length <= limit
        ? full
        : `[…]\n\n${full.slice(characterBoundary(full, full.length - limit + 6))}`,
    full,
  }
}

/** Reads one mention's text. Null when what it names is gone. */
function readMention(
  client: ConvexHttpClient,
  mention: ChatMention,
  question: string
): Promise<MentionText | null> {
  switch (mention.type) {
    case "file":
      return fileMention(client, mention, question)
    case "lesson":
      return lessonMention(client, mention, question)
    case "lab":
      return labMention(client, mention, question)
    case "recording":
      return recordingMention(mention, question)
    case "chat":
      return chatMention(client, mention)
    case "project":
      throw new Error("A mentioned project is searched, not read")
  }
}

/** What to look for in the things mentioned: the message without their names, which every page of a file could hold. */
function mentionQuestion({ message, annotations, mentions = [] }: WorkspaceChatRequest): string {
  const asked = [...mentions]
    .sort((a, b) => b.label.length - a.label.length)
    .reduce((text, { label }) => text.replaceAll(`@${label}`, " "), message)
  return chatSearches(asked, annotations)[0] ?? ""
}

/**
 * Adds what a message mentions to the request: each project to the ones it
 * searches, and the text of anything else to its attachments.
 *
 * @returns The request itself when it mentions nothing.
 * @throws `CardChatError` with `invalid-input`, before anything is saved, when
 *   something mentioned is gone or there is too much to send.
 */
export async function withMentions(
  client: ConvexHttpClient,
  request: WorkspaceChatRequest
): Promise<WorkspaceChatRequest> {
  const { mentions } = request
  if (!mentions?.length) return request
  /** Fails the message over something deleted since it was mentioned. */
  const gone = ({ type, label }: ChatMention) =>
    refuse(`The ${MENTION_KINDS[type].toLowerCase()} “${label}” isn’t in Blitz any more. Take it out of your message and send it again.`)

  const projects = mentions.filter(({ type }) => type === "project")
  for (const project of projects)
    if (!(await client.query(api.projects.getProject, { projectId: project.id as Id<"projects"> })))
      throw gone(project)
  const projectIds = [...new Set([...request.projectIds, ...projects.map(({ id }) => id as Id<"projects">)])]
  if (projectIds.length > MAX_PROJECTS)
    throw refuse(`Blitz can search ${MAX_PROJECTS} projects at once. Mention fewer, then send it again.`)

  const items = mentions.filter(({ type }) => type !== "project")
  // Uploads are read later and share the same room, so each counts as one more to share it with.
  const attached = request.attachments.reduce((sum, { text }) => sum + text.length, 0)
  const sharing = items.length + request.attachments.filter(({ documentId }) => documentId).length
  const room = Math.min(
    MAX_MENTION_CHARACTERS,
    Math.floor((MAX_WORKSPACE_CHAT_ATTACHMENT_CHARACTERS - attached) / Math.max(1, sharing))
  )
  if (items.length && room < MIN_MENTION_CHARACTERS)
    throw refuse("There’s too much attached to this message. Take something out, then send it again.")

  const question = mentionQuestion(request)
  const read = await Promise.all(
    items.map(async (mention): Promise<WorkspaceChatInlineAttachment> => {
      const found = await readMention(client, mention, question)
      if (!found) throw gone(mention)
      const text = found.within(room).trim()
      return {
        kind: "file",
        label: mention.label,
        text,
        mention: { type: mention.type, id: mention.id },
        ...(found.projectId ? { projectId: found.projectId } : {}),
        fullText: cutText(
          // What is saved with the message can be cited, so all of it can when that is everything.
          found.linked || found.full.trim() !== text
            ? found.full
            : textCopy(mention.label, mention.label, text),
          MAX_FULL_TEXT
        ),
        ...(found.partial || found.full.length > MAX_FULL_TEXT ? { fullTextPartial: true } : {}),
        ...(found.chunkIds?.length ? { chunkIds: found.chunkIds } : {}),
      }
    })
  )
  return { ...request, projectIds, attachments: [...request.attachments, ...read] }
}
