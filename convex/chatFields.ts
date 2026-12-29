/** Validators, limits and small rules shared by the functions that read and write workspace chats. */

import { v } from "convex/values"
import type { Doc, Id } from "./_generated/dataModel"
import type { QueryCtx } from "./_generated/server"
import { AI_PROVIDER_IDS } from "../lib/ai-model-settings"
import type { ChatCitation, CitationLink } from "../lib/citations"
import { cutText } from "../lib/cut-text"
import { draftLines } from "../lib/markdown-draft"
import { vizAttachmentPage } from "../lib/viz-pages"
import { chatAccessField } from "./accessFields"
import { mentionFields } from "./mentionFields"
import { teachRedoStyleField } from "./teachFields"

/** Most attachments read to find a chat's files among its pages, well inside what one call may read. */
const MAX_READ_ATTACHMENTS = 400

/** Maximum idle time before a stranded running turn can be replaced. */
export const STALE_TURN_MS = 2 * 60 * 1_000
/**
 * How far a running chat's `updatedAt` may trail its reply's writes. Moving it
 * re-runs every query that reads the chat list, so a streamed write leaves it
 * alone until it is this old. Judge a quiet turn with `turnIsStale`.
 */
export const CHAT_HEARTBEAT_MS = 15_000
/** How long a Compact now request holds the chat before a new turn may start anyway. */
export const COMPACTION_LEASE_MS = 5 * 60 * 1_000

/**
 * Whether a running turn has been quiet for `STALE_TURN_MS`, so counts as dead.
 * The reply's own row is read too, because the chat's `updatedAt` can trail its
 * last write by `CHAT_HEARTBEAT_MS`.
 *
 * @param reply - The running reply, when it still exists.
 */
export function turnIsStale(
  chat: Pick<Doc<"workspaceChats">, "updatedAt">,
  reply: Pick<Doc<"workspaceChatMessages">, "updatedAt"> | null,
  now: number
): boolean {
  return Math.max(chat.updatedAt, reply?.updatedAt ?? 0) <= now - STALE_TURN_MS
}

/** Validator shared by card, file, link, and project context records. */
const attachmentInput = v.object({
  documentId: v.optional(v.id("chatDocuments")),
  ownerToken: v.optional(v.string()),
  kind: v.union(
    v.literal("card"),
    v.literal("project"),
    v.literal("file"),
    v.literal("link")
  ),
  label: v.string(),
  mimeType: v.optional(
    v.union(
      v.literal("image/png"),
      v.literal("image/jpeg"),
      v.literal("image/webp"),
      v.literal("image/gif")
    )
  ),
  projectId: v.optional(v.id("projects")),
  itemId: v.optional(v.id("learningItems")),
  text: v.optional(v.string()),
  url: v.optional(v.string()),
  mention: v.optional(mentionFields),
})

/** Validator for user annotations attached to an assistant reply. */
const annotationInput = v.object({
  id: v.string(),
  number: v.optional(v.number()),
  messageId: v.string(),
  selectedText: v.string(),
  note: v.string(),
  createdAt: v.optional(v.number()),
})

/** What starting a turn takes. */
export const startTurnFields = v.object({
  chatId: v.optional(v.id("workspaceChats")),
  projectId: v.optional(v.id("projects")),
  /**
   * Folder a new chat's agent works in, when its agent was opened before this
   * first message. Refused on an existing chat.
   */
  folderId: v.optional(v.string()),
  /** Level a new chat's agent has, as the first message was sent. An existing chat keeps its own. */
  access: v.optional(chatAccessField),
  continuationOf: v.optional(v.id("workspaceChatMessages")),
  steeringPrompt: v.optional(v.string()),
  providerId: v.optional(v.string()),
  providerInstanceId: v.optional(v.string()),
  providerModel: v.optional(v.string()),
  providerEffort: v.optional(v.string()),
  clientMessageId: v.string(),
  message: v.string(),
  attachments: v.array(attachmentInput),
  annotations: v.optional(v.array(annotationInput)),
  /**
   * An earlier message of the learner's that this one replaces. It and
   * everything after it leave the chat as this one is saved.
   */
  editOf: v.optional(v.id("workspaceChatMessages")),
  /**
   * A finished Teach reply to redo in place, with `redoStyle`'s steer. The
   * latest reply rewinds the runtime thread before its turn and resends its
   * request; an earlier section's reply is taught again as a new turn that
   * the lesson shows in its place. Any message text is ignored.
   */
  redoOf: v.optional(v.id("workspaceChatMessages")),
  redoStyle: v.optional(teachRedoStyleField),
  /**
   * The reply this message answers. The turn is refused once a newer
   * message exists, so an automatic or spoken `Next section` sent from two
   * tabs teaches one section, not two.
   */
  after: v.optional(v.id("workspaceChatMessages")),
})

/** Trims a required value and rejects text outside its persistence bound. */
export function boundedText(value: string, label: string, maximum: number): string {
  const text = value.trim()
  if (!text) throw new Error(`${label} is required`)
  if (text.length > maximum) throw new Error(`${label} is too long`)
  return text
}

/** Validates a requested provider without trusting the client to name arbitrary commands. */
export function providerSelection(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const provider = boundedText(value, "Provider", 80)
  if (!AI_PROVIDER_IDS.includes(provider as (typeof AI_PROVIDER_IDS)[number]))
    throw new Error("Provider is not supported")
  return provider
}

/** Resolves the provider already bound to a chat, including legacy Codex sessions. */
export function persistedChatProvider(
  chat: Pick<Doc<"workspaceChats">, "providerId" | "codexThreadId">
): string | undefined {
  return (
    providerSelection(chat.providerId) ??
    (chat.codexThreadId ? "codex" : undefined)
  )
}

/**
 * Reads a chat's latest attachments, newest first, going back far enough to find its files and links.
 * Each message can carry where the learner is in an interactive page, so a long chat's latest may all
 * be those.
 *
 * @param files - How many that aren't pages to find.
 * @returns At least that many when the chat has them, unless pages fill the last
 *   `MAX_READ_ATTACHMENTS`.
 */
export async function recentAttachments(
  ctx: Pick<QueryCtx, "db">,
  chatId: Id<"workspaceChats">,
  files: number
): Promise<Doc<"workspaceChatAttachments">[]> {
  for (let limit = files * 2; ; limit = Math.min(limit * 4, MAX_READ_ATTACHMENTS)) {
    const read = await ctx.db
      .query("workspaceChatAttachments")
      .withIndex("by_chat_createdAt", (index) => index.eq("chatId", chatId))
      .order("desc")
      .take(limit)
    if (
      read.length < limit ||
      limit >= MAX_READ_ATTACHMENTS ||
      read.filter(({ text }) => !vizAttachmentPage(text)).length >= files
    )
      return read
  }
}

/**
 * Derives a compact stable title from the first user message: its first line
 * with any words, without Markdown's symbols. A message without text takes the
 * name of the first thing attached to it, other than a project to search.
 *
 * @param attachments What was sent with it. The names of any mentions are kept as they are.
 */
export function titleForMessage(
  message: string,
  attachments: readonly { label: string; kind?: string; mention?: unknown }[] = []
): string {
  const mentions = attachments.filter(({ mention }) => mention)
  const text = message.replace(/\r\n?/g, "\n").trim()
  const firstLine = text
    ? (draftLines(text, mentions)[0] ?? text.split("\n", 1)[0]!.replace(/\s+/g, " "))
    : attachments.find(({ kind }) => kind !== "project")?.label.replace(/\s+/g, " ").trim()
  if (!firstLine) return "Annotation on reply"
  return firstLine.length <= 64
    ? firstLine
    : `${cutText(firstLine, 63).trimEnd()}…`
}

/**
 * Cuts a reply's saved citation manifest down to what a reader can draw. A
 * manifest holds every passage offered to the model, about a kilobyte each, and
 * few are cited; a transcript is re-sent on every streamed write. Opening a
 * citation loads its passage by id (`chatCitations.read`).
 *
 * @param content The reply's Markdown, whole or still streaming.
 * @param citations The reply's saved manifest.
 * @returns The manifest entries `content` links to as `citation:ID`, in manifest
 *   order and without passage text, and whether the whole manifest spans more
 *   than one file, which makes a citation chip name its file.
 */
export function linkedCitations(content: string, citations: readonly ChatCitation[]) {
  // Every id holds underscores, which a model may escape as Markdown. The renderer
  // unescapes a link before resolving it, so the escaped form counts here too.
  const linked = new Set(
    Array.from(content.matchAll(/citation:((?:[a-zA-Z0-9]|\\?[_-])+)/g), (match) =>
      match[1].replaceAll("\\", "")
    )
  )
  return {
    citations: citations
      .filter((citation) => linked.has(citation.id))
      .map(({ id, filename, label }): CitationLink => ({ id, filename, label })),
    citationsSpanFiles: citations.some(
      (citation) => citation.filename !== citations[0].filename
    ),
  }
}

/**
 * Shapes one saved message for a browser reading a transcript.
 *
 * @param message The stored row.
 * @returns The message with absent fields made explicit and its citations cut
 *   to the linked ones (see `linkedCitations`).
 */
export function messageView(message: Doc<"workspaceChatMessages">) {
  return {
    id: message._id,
    clientMessageId: message.clientMessageId ?? null,
    role: message.role,
    content: message.content,
    thought: message.thought ?? null,
    durationMs: message.durationMs ?? null,
    status: message.status,
    agentApproval: message.agentApproval,
    agentRequests: message.agentRequests ?? [],
    providerEvents: message.providerEvents ?? [],
    ...linkedCitations(message.content, message.citations ?? []),
    annotations: message.annotations ?? [],
    steeringNotes: message.steeringNotes ?? [],
    notices: message.notices ?? [],
    redoStyle: message.redoStyle ?? null,
    replacesMessageId: message.replacesMessageId ?? null,
    redoSectionId: message.redoSectionId ?? null,
    continuedWith: message.continuedWith ?? null,
    createdAt: message.createdAt,
  }
}
