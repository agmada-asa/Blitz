/**
 * Defines what a workspace chat request holds, checks one from the browser, and
 * fits it together with the saved context a rebuilt conversation needs.
 * `workspace-chat-prompt.ts` writes the prompt from it.
 */

import type { Id } from "../../convex/_generated/dataModel.js"
import { isChatAccess, type ChatAccess } from "../chat-access.ts"
import { isChatFolderId } from "../chat-folder.ts"
import { parseMentions, type ChatMention } from "../chat-mentions.ts"
import { cutText } from "../cut-text.ts"
import { isTeachRedoStyle, type TeachRedoStyle } from "../teach.ts"
import { MAX_REPLAY_ATTACHMENTS } from "../chat-replay.ts"
import { vizAttachmentPage } from "../viz-pages.ts"
import { workspaceChatContinuationPrompt } from "./workspace-chat-prompt.ts"

/** Maximum user message size accepted by workspace chat. */
export const MAX_WORKSPACE_CHAT_MESSAGE_LENGTH = 4_000
/** Maximum attachment text accepted in one request. */
export const MAX_WORKSPACE_CHAT_ATTACHMENT_CHARACTERS = 96_000

/** Identifies a study card that should start a fresh workspace chat. */
export interface WorkspaceChatCardReference {
  /** Project that owns the learning item. */
  projectId: Id<"projects">
  /** Learning item to attach as chat context. */
  itemId: Id<"learningItems">
}

/** Browser-supplied file or link context after local extraction. */
export interface WorkspaceChatInlineAttachment {
  /** Durable ad hoc upload, resolved by the server before persistence or generation. */
  documentId?: Id<"chatDocuments">
  /** Opaque token proving ownership of an unbound projectless upload. */
  ownerToken?: string
  kind: "file" | "link"
  label: string
  /** Optional native image MIME type retained for provider delivery. */
  mimeType?: "image/png" | "image/jpeg" | "image/webp" | "image/gif"
  text: string
  url?: string
  /** Bounded relative path in the agent's working directory when copied. */
  workspacePath?: string
  /** Absolute filesystem path to the attached file on the host. */
  filePath?: string
  /** Workspace path of its text copy, which stands in for `text` in a typed chat's prompt. */
  textWorkspacePath?: string
  /** What the message mentions with `@` and this label, when this is its text. Only the server adds one. */
  mention?: Pick<ChatMention, "type" | "id">
  /** Project a mentioned item is in, whose files the reply may cite. */
  projectId?: Id<"projects">
  /** A mention's whole text. It goes in the agent's folder and is never saved with the chat. */
  fullText?: string
  /** Whether `fullText` stops before the end, as it does for a whole book. Never saved with the chat. */
  fullTextPartial?: boolean
  /** Passages found deep in a mentioned book, which the reply may cite. Never saved with the chat. */
  chunkIds?: Id<"sourceChunks">[]
}

/** User annotation on a previous assistant response attached to the current turn. */
export interface WorkspaceChatAnnotation {
  id: string
  number?: number
  messageId: string
  selectedText: string
  note: string
  createdAt?: number
}

/** Validated input accepted by the workspace chat route. */
export interface WorkspaceChatRequest {
  /** Spoken conversation requests use concise speech-friendly replies. */
  spoken?: boolean
  /**
   * What happened to the last spoken reply, such as how much the learner heard before cutting in.
   * Given to the model with this turn only; the saved message stays the learner's words.
   */
  voiceNote?: string
  /** Asked for from the Labs page, so a new chat runs on the model chosen for labs. */
  lab?: boolean
  message: string
  /** Optional learner guidance provided to steer an interrupted response. */
  steeringPrompt?: string
  /** Project that owns a new chat; existing chats keep their persisted owner. */
  projectId?: Id<"projects">
  /** Access level and user instructions selected in the chat composer. */
  access?: ChatAccess
  /** The chat's saved level as the message was sent; see `chatAgents.configure`. */
  savedAccess?: ChatAccess
  additionalInstructions?: string
  /** Single writable project, independent of projects attached for reference. */
  workingProjectId?: Id<"projects">
  chatId?: Id<"workspaceChats">
  /** Folder a new chat's agent works in, named by the browser so its thread could open early. */
  folderId?: string
  /** Failed assistant message whose output should continue in place. */
  continuationOf?: Id<"workspaceChatMessages">
  /** Earlier message of the learner's that this one replaces, with everything after it. */
  editOf?: Id<"workspaceChatMessages">
  /** Latest Teach reply to redo in place, and how to explain it this time. */
  redo?: { messageId: Id<"workspaceChatMessages">; style: TeachRedoStyle }
  /** The reply this message answers; refused once a newer one exists. */
  after?: Id<"workspaceChatMessages">
  /** A card reference always starts a new workspace chat. */
  card?: WorkspaceChatCardReference
  clientMessageId: string
  projectIds: Id<"projects">[]
  attachments: WorkspaceChatInlineAttachment[]
  /** What the message mentions with `@`. `withMentions` reads them into the two lists above. */
  mentions?: ChatMention[]
  annotations?: WorkspaceChatAnnotation[]
}

/** Server-resolved study card and its bounded relevant source context. */
export interface WorkspaceChatCardContext {
  /** Learning item attached to the workspace chat. */
  id: Id<"learningItems">
  /** Project that owns the learning item. */
  projectId: Id<"projects">
  /** Card title shown in the workspace attachment chip. */
  title: string
  /** Card explanation or body. */
  body: string
  /** Optional longer explanation shown on the card's back face. */
  deepExplanation?: string
  /** Optional question shown by a question card. */
  question?: string
  /** Optional answer choices shown by a question card. */
  options?: string[]
  /** Left-hand items of a matching question, each paired with one option. */
  matchPrompts?: string[]
  /** A question card's right answer in words, when it has an answer key. */
  correctAnswer?: string
  /** Human-readable source label used by the card. */
  sourceLabel: string
  /** Bounded source context selected for the card, when it has a source. */
  source?: {
    filename: string
    kind: "pdf" | "markdown" | "text" | "paste"
    extractedText: string
  }
}

/** A project the chat draws on. Its files are listed for the agent, not put in the prompt. */
export interface WorkspaceChatProjectContext {
  id: Id<"projects">
  title: string
}

/** Persisted transcript entry used only when a provider session needs recovery. */
export interface WorkspaceChatHistoryMessage {
  role: "user" | "assistant"
  content: string
  status: "running" | "completed" | "failed"
}

/** Bounded persisted context that can rebuild a missing provider conversation. */
export interface WorkspaceChatReplayContext {
  messages: WorkspaceChatHistoryMessage[]
  card?: WorkspaceChatCardReference
  projectIds: Id<"projects">[]
  attachments: WorkspaceChatInlineAttachment[]
}

/** Prompt inputs selected after merging current and recovery context. */
export interface WorkspaceChatPromptInput {
  request: WorkspaceChatRequest
  history: WorkspaceChatHistoryMessage[]
  card?: WorkspaceChatCardReference
}

/**
 * Returns a trimmed required string under the supplied size bound. Half a
 * character, left where the browser cut the text, becomes a replacement mark,
 * since Convex rejects the whole request otherwise.
 */
function requiredString(
  value: unknown,
  label: string,
  maximum: number
): string {
  if (typeof value !== "string" || !value.trim())
    throw new Error(`${label} is required`)
  const text = value.trim().toWellFormed()
  if (text.length > maximum) throw new Error(`${label} is too long`)
  return text
}

/** Parses the project and learning-item IDs supplied for a card chat. */
function parseCardReference(value: unknown): WorkspaceChatCardReference {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Card reference is invalid")
  const input = value as Record<string, unknown>
  return {
    projectId: requiredString(
      input.projectId,
      "Card project ID",
      200
    ) as Id<"projects">,
    itemId: requiredString(
      input.itemId,
      "Card item ID",
      200
    ) as Id<"learningItems">,
  }
}

/**
 * Parses the agent settings a composer sends: access, instructions and working
 * project. Shared by sending a message and opening a call.
 *
 * @throws When a setting is not one the composer offers.
 */
export function parseChatAgentSettings(
  input: Record<string, unknown>
): Pick<
  WorkspaceChatRequest,
  "access" | "savedAccess" | "additionalInstructions" | "workingProjectId"
> {
  const { access, savedAccess, additionalInstructions } = input
  if (
    (access !== undefined && !isChatAccess(access)) ||
    (savedAccess !== undefined && !isChatAccess(savedAccess))
  )
    throw new Error("Choose a valid access level")
  if (
    additionalInstructions !== undefined &&
    (typeof additionalInstructions !== "string" ||
      additionalInstructions.length > 4_000)
  )
    throw new Error("Instructions must be at most 4,000 characters")
  return {
    ...(access === undefined ? {} : { access }),
    ...(savedAccess === undefined ? {} : { savedAccess }),
    ...(additionalInstructions === undefined ? {} : { additionalInstructions }),
    ...(input.workingProjectId === undefined
      ? {}
      : {
          workingProjectId: requiredString(
            input.workingProjectId,
            "Working project",
            200
          ) as Id<"projects">,
        }),
  }
}

/**
 * Parses the projects attached to a message, or to a request for a lab.
 *
 * @throws When there are more than three, or one twice.
 */
export function parseAttachedProjects(value: unknown): Id<"projects">[] {
  if (!Array.isArray(value) || value.length > 3)
    throw new Error("Attach at most 3 projects")
  const projectIds = value.map(
    (projectId) =>
      requiredString(projectId, "Project ID", 200) as Id<"projects">
  )
  if (new Set(projectIds).size !== projectIds.length)
    throw new Error("Attached projects must be unique")
  return projectIds
}

/**
 * Parses the files and links attached to a message, or to a request for a lab.
 * A saved upload's text is dropped, since the server reads it from storage.
 *
 * @throws When one has the wrong shape, or their text is too long together.
 */
export function parseInlineAttachments(
  value: unknown
): WorkspaceChatInlineAttachment[] {
  if (!Array.isArray(value)) throw new Error("Attachments are invalid")
  let attachmentCharacters = 0
  return value.map((item: unknown) => {
    if (!item || typeof item !== "object" || Array.isArray(item))
      throw new Error("Attachment is invalid")
    const attachment = item as Record<string, unknown>
    if (attachment.kind !== "file" && attachment.kind !== "link")
      throw new Error("Attachment type is invalid")
    const kind: WorkspaceChatInlineAttachment["kind"] = attachment.kind
    const label = requiredString(attachment.label, "Attachment label", 255)
    const mimeType: WorkspaceChatInlineAttachment["mimeType"] =
      attachment.mimeType === "image/png" ||
      attachment.mimeType === "image/jpeg" ||
      attachment.mimeType === "image/webp" ||
      attachment.mimeType === "image/gif"
        ? attachment.mimeType
        : undefined
    const documentId =
      attachment.documentId === undefined
        ? undefined
        : (requiredString(
            attachment.documentId,
            "Document ID",
            200
          ) as Id<"chatDocuments">)
    const ownerToken =
      attachment.ownerToken === undefined
        ? undefined
        : requiredString(attachment.ownerToken, "Upload token", 256)
    const text = documentId
      ? ""
      : requiredString(
          attachment.text,
          "Attachment text",
          MAX_WORKSPACE_CHAT_ATTACHMENT_CHARACTERS
        )
    attachmentCharacters += text.length
    if (attachmentCharacters > MAX_WORKSPACE_CHAT_ATTACHMENT_CHARACTERS)
      throw new Error("Attachments are too large")
    const url =
      attachment.url === undefined
        ? undefined
        : requiredString(attachment.url, "Attachment URL", 2_048)
    if (url) {
      let parsed: URL
      try {
        parsed = new URL(url)
      } catch {
        throw new Error("Attachment URL is invalid")
      }
      if (
        !["http:", "https:"].includes(parsed.protocol) ||
        parsed.username ||
        parsed.password
      )
        throw new Error("Attachment URL is invalid")
    }
    return {
      kind,
      label,
      text,
      ...(mimeType ? { mimeType } : {}),
      ...(documentId ? { documentId } : {}),
      ...(ownerToken ? { ownerToken } : {}),
      ...(url ? { url } : {}),
    }
  })
}

/** Parses an untrusted JSON value into the narrow workspace chat request contract. */
export function parseWorkspaceChatRequest(
  value: unknown
): WorkspaceChatRequest {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Chat request is invalid")
  const input = value as Record<string, unknown>
  if (input.spoken !== undefined && typeof input.spoken !== "boolean")
    throw new Error("Spoken must be on or off")
  if (input.voiceNote !== undefined && (typeof input.voiceNote !== "string" || input.voiceNote.length > 2_500))
    throw new Error("Voice note is invalid")
  const voiceNote = input.spoken === true && typeof input.voiceNote === "string" ? input.voiceNote.trim().toWellFormed() : ""
  const agentSettings = parseChatAgentSettings(input)

  const chatId =
    input.chatId === undefined
      ? undefined
      : (requiredString(input.chatId, "Chat ID", 200) as Id<"workspaceChats">)
  const folderId = input.folderId
  if (folderId !== undefined && (!isChatFolderId(folderId) || chatId))
    throw new Error("Chat folder is invalid")
  const projectId =
    input.projectId === undefined
      ? undefined
      : (requiredString(
          input.projectId,
          "Chat project ID",
          200
        ) as Id<"projects">)
  const continuationOf =
    input.continuationOf === undefined
      ? undefined
      : (requiredString(
          input.continuationOf,
          "Continuation message ID",
          200
        ) as Id<"workspaceChatMessages">)
  const after =
    input.after === undefined
      ? undefined
      : (requiredString(input.after, "Answered message ID", 200) as Id<"workspaceChatMessages">)
  const rawAnnotations = input.annotations
  if (rawAnnotations !== undefined && !Array.isArray(rawAnnotations))
    throw new Error("Annotations must be an array")
  if (Array.isArray(rawAnnotations) && rawAnnotations.length > 20)
    throw new Error("Attach at most 20 annotations")

  // Annotations, files, links and a study card can each be sent without text. An attached project
  // can't, since it only says where to look.
  const needsNoText =
    (Array.isArray(rawAnnotations) && rawAnnotations.length > 0) ||
    (Array.isArray(input.attachments) && input.attachments.length > 0) ||
    input.card !== undefined

  let steeringPrompt: string | undefined
  if (continuationOf) {
    if (typeof input.steeringPrompt === "string") {
      const trimmed = input.steeringPrompt.trim().toWellFormed()
      if (trimmed.length > 2_000) throw new Error("Steering notes are too long")
      steeringPrompt = trimmed || undefined
    } else if (typeof input.message === "string" && input.message.trim()) {
      const trimmed = input.message.trim().toWellFormed()
      if (trimmed.length > 2_000) throw new Error("Steering notes are too long")
      steeringPrompt = trimmed
    }
  }

  let redo: WorkspaceChatRequest["redo"]
  if (input.redo !== undefined) {
    const value = input.redo
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error("Redo request is invalid")
    const { messageId, style } = value as Record<string, unknown>
    if (!isTeachRedoStyle(style)) throw new Error("Choose how to explain it again")
    redo = {
      messageId: requiredString(
        messageId,
        "Redone message ID",
        200
      ) as Id<"workspaceChatMessages">,
      style,
    }
    if (continuationOf) throw new Error("A redone reply cannot continue another")
  }

  let message = ""
  if (continuationOf) {
    message = workspaceChatContinuationPrompt(steeringPrompt)
  } else if (redo) {
    // The server resends the replaced request; any message text is ignored.
    message = ""
  } else if (typeof input.message === "string") {
    message = input.message.trim().toWellFormed()
    if (message.length > MAX_WORKSPACE_CHAT_MESSAGE_LENGTH) {
      throw new Error("Message is too long")
    }
    if (!message && !needsNoText) {
      throw new Error("Message is required")
    }
  } else if (needsNoText) {
    message = ""
  } else {
    throw new Error("Message is required")
  }
  const card =
    input.card === undefined ? undefined : parseCardReference(input.card)
  if (card && chatId) throw new Error("Card chats must start a new chat")
  if (card && projectId && projectId !== card.projectId)
    throw new Error("The card does not belong to the chat project")
  if (continuationOf && !chatId)
    throw new Error("Continuing a response requires a chat")
  if (redo && !chatId) throw new Error("Redoing a reply requires a chat")
  const editOf =
    input.editOf === undefined
      ? undefined
      : (requiredString(input.editOf, "Edited message ID", 200) as Id<"workspaceChatMessages">)
  if (editOf && (!chatId || continuationOf || redo || !message))
    throw new Error("An edited message needs its chat and some text")
  const clientMessageId = requiredString(
    input.clientMessageId,
    "Client message ID",
    200
  )
  const projectIds = parseAttachedProjects(input.projectIds)
  if (card && projectIds.includes(card.projectId))
    throw new Error("The card project is already attached")
  if (!Array.isArray(input.attachments))
    throw new Error("Attachments are invalid")
  const mentions = parseMentions(input.mentions)
  if (redo && mentions.length) throw new Error("Redoing a reply cannot add context")
  if (
    continuationOf &&
    (card ||
      mentions.length > 0 ||
      projectIds.length > 0 ||
      input.attachments.length > 0 ||
      (Array.isArray(input.annotations) && input.annotations.length > 0))
  )
    throw new Error("Continuing a response cannot add context")
  const attachments = parseInlineAttachments(input.attachments)

  const annotations = Array.isArray(rawAnnotations)
    ? rawAnnotations.map((value, index) => {
        if (!value || typeof value !== "object" || Array.isArray(value))
          throw new Error("Annotation is invalid")
        const item = value as Record<string, unknown>
        const id = requiredString(item.id, "Annotation ID", 200)
        const messageId = requiredString(
          item.messageId,
          "Annotated message ID",
          200
        )
        const selectedText = requiredString(
          item.selectedText,
          "Quoted text",
          1_000
        )
        const note = typeof item.note === "string" ? item.note.trim().toWellFormed() : ""
        if (note.length > 2_000)
          throw new Error("Annotation note must be 2,000 characters or fewer")
        const number =
          typeof item.number === "number" && Number.isSafeInteger(item.number)
            ? item.number
            : index + 1
        const createdAt =
          typeof item.createdAt === "number" ? item.createdAt : undefined
        return {
          id,
          number,
          messageId,
          selectedText,
          note,
          ...(createdAt !== undefined ? { createdAt } : {}),
        }
      })
    : undefined

  return {
    spoken: input.spoken === true,
    ...(voiceNote ? { voiceNote } : {}),
    ...(input.lab === true ? { lab: true } : {}),
    ...agentSettings,
    message,
    ...(projectId ? { projectId } : {}),
    clientMessageId,
    projectIds,
    attachments,
    ...(mentions.length ? { mentions } : {}),
    ...(annotations?.length ? { annotations } : {}),
    ...(card ? { card } : {}),
    ...(chatId ? { chatId } : {}),
    ...(folderId ? { folderId } : {}),
    ...(continuationOf ? { continuationOf } : {}),
    ...(steeringPrompt ? { steeringPrompt } : {}),
    ...(editOf ? { editOf } : {}),
    ...(redo ? { redo } : {}),
    ...(after ? { after } : {}),
  }
}

/** Appends a continued turn to its saved partial response under the reply bound. */
export function combineWorkspaceChatContinuation(
  prefix: string,
  continuation: string
): string {
  return cutText(`${prefix}${continuation}`, 250_000)
}

/**
 * Merges current and persisted context without exceeding request attachment
 * bounds. When not everything earlier fits, the newest is kept.
 */
export function mergeWorkspaceChatReplay(
  request: WorkspaceChatRequest,
  replay: WorkspaceChatReplayContext
): WorkspaceChatPromptInput {
  const card = request.card ?? replay.card
  const projectIds = [...request.projectIds]
  // Interactive pages are small and few, so they don't count towards the limit on files.
  let files = request.attachments.filter(({ text }) => !vizAttachmentPage(text)).length
  const pages = new Set(request.attachments.map(({ text }) => vizAttachmentPage(text)))
  for (const projectId of replay.projectIds) {
    if (
      projectIds.length >= 3 ||
      files + projectIds.length + (card ? 1 : 0) >=
        MAX_REPLAY_ATTACHMENTS
    )
      break
    if (!projectIds.includes(projectId)) projectIds.push(projectId)
  }

  const attachments = [...request.attachments]
  let remainingCharacters =
    MAX_WORKSPACE_CHAT_ATTACHMENT_CHARACTERS -
    attachments.reduce((total, attachment) => total + attachment.text.length, 0)
  const earlier: typeof attachments = []
  for (const attachment of [...replay.attachments].reverse()) {
    if (remainingCharacters <= 0) break
    const page = vizAttachmentPage(attachment.text)
    if (page) {
      // This message says where the learner is in the page now.
      if (pages.has(page)) continue
    } else if (
      files + projectIds.length + (card ? 1 : 0) >=
      MAX_REPLAY_ATTACHMENTS
    )
      continue
    else files += 1
    const text = cutText(attachment.text, remainingCharacters)
    // The last code unit of room can be too little for a whole character.
    if (!text) break
    earlier.push({ ...attachment, text })
    remainingCharacters -= text.length
  }
  attachments.push(...earlier.reverse())

  return {
    request: { ...request, projectIds, attachments },
    history: replay.messages,
    ...(card ? { card } : {}),
  }
}
