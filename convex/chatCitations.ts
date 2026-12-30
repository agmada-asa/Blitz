/** Resolves chat-owned source context and saves immutable, navigable passages before generation. */
import { mutation, query, type QueryCtx } from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import { v } from "convex/values"
import { citationKey, passageId, readPassageId } from "../lib/citable-text"
import {
  chunkPassages,
  sourcePassages,
  passageScore,
  topicScorer,
  type ChatCitation,
} from "../lib/citations"
import { vizAttachmentPage } from "../lib/viz-pages"
import { recentAttachments } from "./chatFields"
import { mentionedSources } from "./chatMentions"
import { retrieveProjectContext } from "./sourceRetrieval"

/** Most of a chat's files and links a reply can cite, latest first. */
const MAX_CITED_ATTACHMENTS = 32

/** Most files cited through a chat's mentions, latest first. */
const MAX_CITED_MENTION_FILES = 24

/**
 * Text read through mentions after which no more are opened, so a chat about
 * many long files stays within what one call may read. Earlier mentions are
 * then cited from the text saved with their message.
 */
const MAX_CITED_MENTION_CHARACTERS = 4_000_000

/** Registers an extracted upload in its project without enqueueing study generation. */
export const createDocument = mutation({
  args: {
    projectId: v.optional(v.id("projects")),
    ownerToken: v.optional(v.string()),
    filename: v.string(),
    relativeKey: v.string(),
    textKey: v.optional(v.string()),
    mimeType: v.string(),
    text: v.string(),
    sizeBytes: v.number(),
  },
  handler: async (ctx, args) => {
    if (!args.projectId && !args.ownerToken)
      throw new Error("Chat document owner is required")
    if (args.ownerToken && !/^[A-Za-z0-9_-]{32,256}$/.test(args.ownerToken))
      throw new Error("Chat upload token is invalid")
    if (args.projectId && !(await ctx.db.get(args.projectId)))
      throw new Error("Project not found")
    if (
      !(
        /^Sources\/[a-f0-9]{64}-[^/\\]+$/.test(args.relativeKey) ||
        /^Uploads\/[a-f0-9]{64}-[^/\\]+$/.test(args.relativeKey)
      ) ||
      // Full text lives in the same storage folder as its original.
      (args.textKey !== undefined &&
        (!/^(Sources|Uploads)\/[a-f0-9]{64}\.pages\.txt$/.test(args.textKey) ||
          args.textKey.split("/")[0] !== args.relativeKey.split("/")[0])) ||
      !args.text.trim() ||
      new TextEncoder().encode(args.text).length > 500_000 ||
      args.filename.length > 255 ||
      !Number.isSafeInteger(args.sizeBytes) ||
      args.sizeBytes < 1
    )
      throw new Error("Chat upload is invalid")
    return ctx.db.insert("chatDocuments", { ...args, createdAt: Date.now() })
  },
})

/** Resolves an uploaded document through its project, chat, or pre-chat token owner. */
export const getDocument = query({
  args: {
    projectId: v.optional(v.id("projects")),
    chatId: v.optional(v.id("workspaceChats")),
    ownerToken: v.optional(v.string()),
    documentId: v.id("chatDocuments"),
  },
  handler: async (ctx, args) => {
    const document = await ctx.db.get(args.documentId)
    if (!document) return null
    if (args.projectId && document.projectId !== args.projectId) return null
    // A project chat's uploads belong to its project, not to the chat, so a
    // chat can also read a file that was sent in it.
    const { chatId } = args
    if (
      chatId &&
      document.chatId !== chatId &&
      !(await ctx.db
        .query("workspaceChatAttachments")
        .withIndex("by_document_chat", (index) =>
          index.eq("documentId", document._id).eq("chatId", chatId)
        )
        .first())
    )
      return null
    if (args.ownerToken && document.ownerToken !== args.ownerToken) return null
    if (args.ownerToken && document.chatId && document.chatId !== args.chatId)
      return null
    if (!args.projectId && !args.chatId && !args.ownerToken) return null
    return document
  },
})

/** Retrieves project passages once per question, with their source identity intact. */
export const projectPassages = query({
  args: { projectId: v.id("projects"), question: v.string() },
  handler: async (ctx, args) => {
    const question = args.question.trim()
    if (!question) return { results: [], characterCount: 0 }
    return retrieveProjectContext(ctx, args.projectId, question.slice(0, 500), {
      maxChars: 16_000,
      neighborRadius: 1,
    })
  },
})

/** Loads a reply that is still being written, with its chat. Anything else is refused. */
async function activeReply(
  ctx: Pick<QueryCtx, "db">,
  chatId: Id<"workspaceChats">,
  messageId: Id<"workspaceChatMessages">
) {
  const chat = await ctx.db.get(chatId)
  const message = await ctx.db.get(messageId)
  if (
    !chat ||
    !message ||
    message.chatId !== chat._id ||
    chat.activeMessageId !== message._id ||
    message.status !== "running"
  )
    throw new Error("Chat turn is no longer active")
  return { chat, message }
}

/** Reads the files, links and mentions a chat's replies can cite, latest first. */
async function citedAttachments(ctx: Pick<QueryCtx, "db">, chat: Doc<"workspaceChats">) {
  // Where the learner is in an interactive page is no source to cite.
  const attachments = (await recentAttachments(ctx, chat._id, MAX_CITED_ATTACHMENTS))
    .filter(({ text }) => !vizAttachmentPage(text))
    .slice(0, MAX_CITED_ATTACHMENTS)
  /** Projects whose files the chat may cite. */
  const projects = new Set(
    [chat.projectId, ...attachments.map((item) => item.projectId)].filter(Boolean)
  )
  return { attachments, projects }
}

/** Whether a chat may read an uploaded document: its project owns it, or the chat does. */
function ownsDocument(chat: Doc<"workspaceChats">, document: Doc<"chatDocuments">): boolean {
  return (
    Boolean(chat.projectId && document.projectId === chat.projectId) ||
    document.chatId === chat._id
  )
}

/** Where a citation points, before it has an ID and a passage. */
type CitationTarget = Pick<
  ChatCitation,
  "filename" | "projectId" | "sourceId" | "documentId" | "attachmentId"
>

/** Points a citation at a module's file. */
const sourceTarget = (source: Doc<"sources">): CitationTarget => ({
  filename: source.filename,
  projectId: source.projectId,
  sourceId: source._id,
})

/** Points a citation at an uploaded document. */
const documentTarget = (document: Doc<"chatDocuments">): CitationTarget => ({
  filename: document.filename,
  ...(document.projectId ? { projectId: document.projectId } : {}),
  documentId: document._id,
})

/** Splits a text into passages that can be cited, each under its lasting ID (`lib/citable-text.ts`). */
function citable(identity: string, text: string, target: CitationTarget): ChatCitation[] {
  const key = citationKey(identity, text)
  return sourcePassages(text).map((passage, index) => ({
    ...passage,
    ...target,
    id: passageId(key, index),
  }))
}

/**
 * Splits a section of a book that lies past the text kept with its source.
 * The section takes its page from the markers ingestion recorded.
 */
function citableSection(source: Doc<"sources">, chunk: Doc<"sourceChunks">): ChatCitation[] {
  const key = citationKey(source._id, source.extractedText)
  return chunkPassages(chunk).map((passage, index) => ({
    ...passage,
    ...sourceTarget(source),
    chunkId: chunk._id,
    id: passageId(key, index, chunk.ordinal),
  }))
}

/** Splits a link's text, or a mention's that is no file, which only its message holds. */
const citableAttachment = (attachment: Doc<"workspaceChatAttachments">): ChatCitation[] =>
  citable(attachment.label, attachment.text ?? "", {
    filename: attachment.label,
    attachmentId: attachment._id,
  })

/** What a set of passages takes up at most. */
type PassageRoom = { passages: number; characters: number }

/** Passages for a reply that has to be written from them alone: a lesson's, or one in a call. */
const FULL_ROOM: PassageRoom = { passages: 80, characters: 48_000 }

/** The closest passages, for an agent that opens the files itself when it needs more. */
const BRIEF_ROOM: PassageRoom = { passages: 28, characters: 28_000 }

/** Further room for what this message attaches, so a short file needn't be opened. */
const ATTACHED_ROOM: PassageRoom = { passages: 12, characters: 12_000 }

/** An attached file up to this long is sent whole. */
const MAX_WHOLE_FILE = 6_000

/** The file a passage is from. */
const citedFile = (citation: ChatCitation): string =>
  citation.documentId ?? citation.sourceId ?? citation.attachmentId ?? citation.id

/**
 * Chooses the passages a reply may cite, from what its chat has attached and
 * the retrieved chunks.
 *
 * With `brief`, it holds only the passages closest to the question and what
 * the message attaches, because the reply's agent can open the files.
 *
 * @param messageId - The reply; absent for a section written ahead, which has none yet.
 */
async function selectPassages(
  ctx: Pick<QueryCtx, "db">,
  chat: Doc<"workspaceChats">,
  messageId: Id<"workspaceChatMessages"> | undefined,
  args: { question: string; chunkIds: Id<"sourceChunks">[]; brief?: boolean }
): Promise<ChatCitation[]> {
  if (args.chunkIds.length > 60) throw new Error("Too many source passages")
  const { attachments, projects } = await citedAttachments(ctx, chat)
  const candidates: ChatCitation[] = []
  /** The files behind mentioned files and lessons, each listed under the latest message that mentions it. */
  const mentioned = new Map<Id<"workspaceChatAttachments">, Doc<"sources">[]>()
  const listed = new Map<Id<"sources">, Doc<"sources">>()
  // Every read counts towards the function's 16 MB limit, so what a chat keeps mentioning is read once.
  const read = new Map<string, boolean>()
  let characters = 0
  for (const { _id, mention } of attachments) {
    if (!mention) continue
    const key = `${mention.type}:${mention.id}`
    const found = read.get(key)
    if (found !== undefined) {
      if (found) mentioned.set(_id, [])
      continue
    }
    if (listed.size >= MAX_CITED_MENTION_FILES || characters >= MAX_CITED_MENTION_CHARACTERS) continue
    const files = await mentionedSources(ctx, mention)
    read.set(key, files.length > 0)
    // A file deleted since is cited from the text saved with its message.
    if (!files.length) continue
    characters += files.reduce((sum, { extractedText }) => sum + extractedText.length, 0)
    const added = files
      .filter((source) => !listed.has(source._id))
      .slice(0, MAX_CITED_MENTION_FILES - listed.size)
    for (const source of added) listed.set(source._id, source)
    mentioned.set(_id, added)
  }
  const previous = await ctx.db
    .query("workspaceChatMessages")
    .withIndex("by_chat_createdAt", (q) => q.eq("chatId", chat._id))
    .order("desc")
    .take(24)
  const sentWith = previous.find(({ role }) => role === "user")?.clientMessageId
  /** The passages of each file this message attaches, in the file's order. */
  const attached = new Map<string, ChatCitation[]>()
  for (const attachment of attachments) {
    const start = candidates.length
    if (attachment.documentId) {
      const document = await ctx.db.get(attachment.documentId)
      if (document && ownsDocument(chat, document))
        candidates.push(...citable(document._id, document.text, documentTarget(document)))
    } else if (attachment.kind === "card" && attachment.itemId) {
      // A card's source text is cited through its project's sources, not here.
      continue
    } else if (mentioned.has(attachment._id)) {
      // The files themselves, so a citation opens the page it is on.
      for (const source of mentioned.get(attachment._id)!)
        candidates.push(...citable(source._id, source.extractedText, sourceTarget(source)))
    } else if (attachment.text) candidates.push(...citableAttachment(attachment))
    if (sentWith !== undefined && attachment.clientMessageId === sentWith)
      for (const citation of candidates.slice(start)) {
        const file = citedFile(citation)
        attached.set(file, [...(attached.get(file) ?? []), citation])
      }
  }
  // Read and split each source once: every read counts towards the function's
  // 16 MB limit, and 60 chunks of one long PDF would otherwise exceed it.
  const sources = new Map<
    Id<"sources">,
    { source: Doc<"sources">; passages: ChatCitation[] } | null
  >()
  for (const chunkId of new Set(args.chunkIds)) {
    const chunk = await ctx.db.get(chunkId)
    if (!chunk || !projects.has(chunk.projectId)) continue
    if (!sources.has(chunk.sourceId)) {
      const source = listed.get(chunk.sourceId) ?? (await ctx.db.get(chunk.sourceId))
      sources.set(
        chunk.sourceId,
        source
          ? { source, passages: citable(source._id, source.extractedText, sourceTarget(source)) }
          : null
      )
    }
    const entry = sources.get(chunk.sourceId)
    if (!entry || entry.source.projectId !== chunk.projectId) continue
    // Large sources (whole books) keep only an excerpt on the source row, so
    // chunks past it are split on their own and every part stays citable.
    if (chunk.endOffset > entry.source.extractedText.length)
      candidates.push(...citableSection(entry.source, chunk))
    // Split from the full source so a chunk starting mid-page retains its page marker.
    else
      candidates.push(
        ...entry.passages.filter(
          (passage) =>
            passage.endOffset > chunk.startOffset && passage.startOffset < chunk.endOffset
        )
      )
  }
  /** Tells one passage from another, whichever message lists it. */
  const passageKey = (citation: ChatCitation) =>
    `${citedFile(citation)}:${citation.startOffset}:${citation.text}`
  const selected: ChatCitation[] = []
  const seen = new Set<string>()
  let room = { ...FULL_ROOM }
  /** Adds a bounded snapshot once, preserving the complete passage and its stable link ID. */
  const select = (citation: ChatCitation) => {
    const key = passageKey(citation)
    if (seen.has(key) || citation.text.length > room.characters || room.passages < 1) return
    seen.add(key)
    selected.push(citation)
    room = { passages: room.passages - 1, characters: room.characters - citation.text.length }
  }
  // Retain prior cited passages for follow-ups and continued responses before adding new context.
  // An agent that opens files can cite an earlier message's passages without them being listed.
  for (const prior of args.brief ? previous.filter(({ _id }) => _id === messageId) : previous)
    for (const citation of prior.citations ?? []) {
      if (
        (room.characters > 32_000 || prior._id === messageId) &&
        prior.content.includes(`citation:${citation.id}`)
      )
        select(citation)
    }
  if (args.brief) {
    const score = topicScorer(args.question)
    const ranked = candidates
      .map((citation) => ({ citation, score: score(citation) }))
      .sort((a, b) => b.score - a.score)
    room = { ...ATTACHED_ROOM }
    const files = [...attached].map(([file, passages]) => ({
      file,
      passages,
      length: passages.reduce((sum, { text }) => sum + text.length, 0),
    }))
    for (const { file, passages, length } of files)
      if (
        length <= Math.min(MAX_WHOLE_FILE, room.characters) &&
        passages.length <= room.passages
      )
        passages.forEach(select)
      // Its opening says what it is when no words of the question are in it.
      else select(ranked.find(({ citation }) => citedFile(citation) === file)!.citation)
    room = { ...BRIEF_ROOM }
    for (const { citation, score } of ranked) if (score > 0) select(citation)
  } else {
    candidates.sort(
      (a, b) => passageScore(b, args.question) - passageScore(a, args.question)
    )
    // Reserve one passage per source so a large document cannot hide another attachment.
    const represented = new Set<string>()
    for (const citation of candidates) {
      const target = citedFile(citation)
      if (!represented.has(target)) {
        represented.add(target)
        select(citation)
      }
    }
    for (const citation of candidates) select(citation)
  }
  return selected
}

/**
 * Creates a reply's citation manifest from persisted attachments and verified
 * retrieved chunk IDs. What a `brief` one's agent cites from the files it
 * opens is added by `addCited`.
 */
export const prepare = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    messageId: v.id("workspaceChatMessages"),
    question: v.string(),
    chunkIds: v.array(v.id("sourceChunks")),
    brief: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const { chat, message } = await activeReply(ctx, args.chatId, args.messageId)
    const selected = await selectPassages(ctx, chat, message._id, args)
    await ctx.db.patch(message._id, { citations: selected })
    return selected
  },
})

/** Chooses what a lesson section may cite before it has a reply to save that with. */
export const sectionPassages = query({
  args: {
    chatId: v.id("workspaceChats"),
    question: v.string(),
    chunkIds: v.array(v.id("sourceChunks")),
  },
  handler: async (ctx, { chatId, ...args }): Promise<ChatCitation[]> => {
    const chat = await ctx.db.get(chatId)
    return chat ? selectPassages(ctx, chat, undefined, args) : []
  },
})

/** Most of a chat's latest messages searched for a passage a reply cites again. */
const MAX_CITED_MESSAGES = 24

/**
 * Builds the search for passages a reply cites that its manifest doesn't list.
 * What it reads is kept, because every read counts towards the call's limit.
 */
async function citedFinder(
  ctx: Pick<QueryCtx, "db">,
  chat: Doc<"workspaceChats">,
  message: Doc<"workspaceChatMessages">
) {
  const { attachments, projects } = await citedAttachments(ctx, chat)
  /** Passages read so far, by ID. */
  const known = new Map<string, ChatCitation>()
  const readFiles = new Set<string>()
  /** Splits one file, the first time it is asked for. */
  const readOnce = (file: string, split: () => ChatCitation[]): void => {
    if (readFiles.has(file)) return
    readFiles.add(file)
    for (const passage of split()) known.set(passage.id, passage)
  }
  /** Splits a module's file, and the section of a book the ID names. */
  const readSource = async (source: Doc<"sources">, id: string): Promise<void> => {
    readOnce(source._id, () => citable(source._id, source.extractedText, sourceTarget(source)))
    const ordinal = readPassageId(id)?.chunk
    if (ordinal === undefined) return
    const chunk = await ctx.db
      .query("sourceChunks")
      .withIndex("by_source_ordinal", (q) => q.eq("sourceId", source._id).eq("ordinal", ordinal))
      .first()
    if (chunk) readOnce(`${source._id}:${ordinal}`, () => citableSection(source, chunk))
  }
  let earlier: Promise<void> | undefined
  /** Reads what earlier replies could cite, which the conversation still holds. */
  const readEarlier = async (): Promise<void> => {
    const previous = await ctx.db
      .query("workspaceChatMessages")
      .withIndex("by_chat_createdAt", (q) => q.eq("chatId", chat._id))
      .order("desc")
      .take(MAX_CITED_MESSAGES)
    for (const prior of previous)
      if (prior._id !== message._id)
        for (const citation of prior.citations ?? [])
          if (!known.has(citation.id)) known.set(citation.id, citation)
  }
  /** Looks for one passage, in the likeliest places first. */
  return async (id: string, sourceId?: Id<"sources">): Promise<ChatCitation | undefined> => {
    const source = sourceId && !known.has(id) ? await ctx.db.get(sourceId) : null
    if (source && projects.has(source.projectId)) await readSource(source, id)
    if (!known.has(id)) await (earlier ??= readEarlier())
    // A copy of something the chat was sent, which only its key can name.
    if (!known.has(id) && readPassageId(id))
      for (const attachment of attachments) {
        if (attachment.documentId) {
          const document = await ctx.db.get(attachment.documentId)
          if (document && ownsDocument(chat, document))
            readOnce(document._id, () =>
              citable(document._id, document.text, documentTarget(document))
            )
        } else if (attachment.mention?.type === "file" || attachment.mention?.type === "lesson") {
          for (const file of await mentionedSources(ctx, attachment.mention))
            await readSource(file, id)
        } else if (attachment.text && attachment.kind !== "card")
          readOnce(attachment._id, () => citableAttachment(attachment))
        if (known.has(id)) break
      }
    return known.get(id)
  }
}

/** Most citations one call looks for, so that it stays within what it may read. */
const MAX_ADDED_CITATIONS = 8

/**
 * Adds passages a reply cites that its manifest doesn't list: ones its agent
 * read in a file's copy, or that an earlier message gave it. The passage is
 * always cut from Blitz's own text, so a made-up ID adds nothing.
 *
 * @returns The IDs that lead to a passage.
 */
export const addCited = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    messageId: v.id("workspaceChatMessages"),
    /** Each with the module file its ID belongs to, when the caller knows. */
    cited: v.array(v.object({ id: v.string(), sourceId: v.optional(v.id("sources")) })),
  },
  handler: async (ctx, args) => {
    const { chat, message } = await activeReply(ctx, args.chatId, args.messageId)
    if (args.cited.length > MAX_ADDED_CITATIONS) throw new Error("Too many citations at once")
    const listed = message.citations ?? []
    const missing = args.cited.filter(({ id }) => !listed.some((item) => item.id === id))
    if (!missing.length) return args.cited.map(({ id }) => id)
    const find = await citedFinder(ctx, chat, message)
    const added = new Map<string, ChatCitation>()
    for (const { id, sourceId } of missing) {
      const found = await find(id, sourceId)
      if (found) added.set(id, found)
    }
    if (added.size)
      await ctx.db.patch(message._id, { citations: [...listed, ...added.values()] })
    return args.cited
      .map(({ id }) => id)
      .filter((id) => added.has(id) || listed.some((item) => item.id === id))
  },
})

/** Reads a citation only through its owning chat and message; the saved excerpt survives source deletion. */
export const read = query({
  args: {
    chatId: v.id("workspaceChats"),
    messageId: v.id("workspaceChatMessages"),
    citationId: v.string(),
  },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId)
    if (!message || message.chatId !== args.chatId) return null
    const citation = message.citations?.find(
      (item) => item.id === args.citationId
    )
    if (!citation) return null
    let text = citation.text
    let fileUrl: string | undefined
    let mimeType: string | undefined
    let originalUrl: string | undefined
    /** Offset of `text` within the full source when it is one section of a book. */
    let chunkBase = 0
    if (citation.documentId && citation.projectId) {
      const document = await ctx.db.get(
        citation.documentId as Id<"chatDocuments">
      )
      if (document?.projectId === citation.projectId) {
        text = document.text
        mimeType = document.mimeType
        fileUrl = `/api/chat/files?projectId=${encodeURIComponent(document.projectId)}&documentId=${encodeURIComponent(document._id)}`
      }
    } else if (citation.documentId) {
      const document = await ctx.db.get(
        citation.documentId as Id<"chatDocuments">
      )
      if (document?.chatId === args.chatId) {
        text = document.text
        mimeType = document.mimeType
        fileUrl = `/api/chat/files?chatId=${encodeURIComponent(args.chatId)}&ownerToken=${encodeURIComponent(document.ownerToken ?? "")}&documentId=${encodeURIComponent(document._id)}`
      }
    } else if (citation.sourceId && citation.projectId) {
      const source = await ctx.db.get(citation.sourceId as Id<"sources">)
      if (source?.projectId === citation.projectId) {
        text = source.extractedText
        mimeType =
          source.mimeType ??
          (source.kind === "pdf" ? "application/pdf" : "text/plain")
        originalUrl = source.originalUrl
        if (source.relativeKey)
          fileUrl = `/api/sources/file?projectId=${encodeURIComponent(source.projectId)}&sourceId=${encodeURIComponent(source._id)}&inline=1`
        // Passages past the stored excerpt of a book are shown within their section.
        if (citation.chunkId) {
          const chunk = await ctx.db.get(
            citation.chunkId as Id<"sourceChunks">
          )
          if (chunk?.sourceId === source._id) {
            text = chunk.text
            chunkBase = chunk.startOffset
          }
        }
      }
    } else if (citation.attachmentId) {
      const attachment = await ctx.db.get(
        citation.attachmentId as Id<"workspaceChatAttachments">
      )
      // Branches retain the snapshot even if the original attachment has been removed.
      if (attachment?.text) {
        text = attachment.text
        originalUrl = attachment.url
      }
    }
    const savedStart = citation.startOffset - chunkBase
    const start =
      text.slice(savedStart, citation.endOffset - chunkBase) === citation.text
        ? savedStart
        : text.indexOf(citation.text)
    const matches = start >= 0
    return {
      citation,
      text: matches ? text : citation.text,
      startOffset: matches ? start : 0,
      endOffset: matches ? start + citation.text.length : citation.text.length,
      snapshotOnly: !matches || text === citation.text,
      fileUrl,
      mimeType,
      originalUrl,
    }
  },
})
