/**
 * Files a workspace chat turn works with: the folder the agent runs in, the
 * uploaded files it reads, and the images it hands the provider natively.
 */

import type { ConvexHttpClient } from "convex/browser"
import { constants as fileConstants } from "node:fs"
import { access, copyFile, mkdir, readFile, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { isAbsolute, join, resolve } from "node:path"

import { api } from "../../../convex/_generated/api.js"
import type { Id } from "../../../convex/_generated/dataModel.js"
import { citationKey, MAX_SAVED_ATTACHMENT_CHARACTERS } from "../../citable-text.ts"
import { cutText } from "../../cut-text.ts"
import { vizAttachmentPage } from "../../viz-pages.ts"
import {
  CHAT_IMAGE_MIME_TYPES,
  MAX_CHAT_IMAGE_BYTES,
  type ChatImageMimeType,
} from "../chat-attachments.ts"
import { readProjectFileBytes, resolveProjectFile } from "../project-files.ts"
import type { ProviderImageAttachment } from "../providers/types.ts"
import { chatStorageId, safeSourceFilename } from "../source-files.ts"
import type {
  WorkspaceChatInlineAttachment,
  WorkspaceChatRequest,
} from "../workspace-chat.ts"
import { writeTextCopy } from "./course-files.ts"
import { turnEndedError } from "./ended.ts"
import { fitImages, type ImageSource } from "./fit-images.ts"

/** Project and chat that may own a turn's saved documents. */
export type AttachmentOwners = {
  ownerProjectId?: Id<"projects">
  chatId?: Id<"workspaceChats">
}

/** An image to send. */
export type TurnImage = ProviderImageAttachment & {
  /** Where the agent can open the full-size original, when this is a smaller copy. */
  originalPath?: string
}

/** The saved original of an image to send. */
type TurnImageSource = ImageSource<Id<"chatDocuments">> & {
  /** Its path in the agent's folder, once `stageWorkspaceAttachments` has copied it there. */
  stagedPath: () => string | undefined
}

/** Images a turn hands the provider natively, and which documents they came from. */
export type NativeImages = {
  /** What is sent; empty until `fitTurnImages` fills it in. */
  images: TurnImage[]
  /** The originals, this turn's first and then any earlier ones, newest first. */
  sources: TurnImageSource[]
  /** Names of images the provider can't be shown, which the learner is told. */
  leftOut: Map<Id<"chatDocuments">, string>
  documentIds: Set<Id<"chatDocuments">>
}

/** Resolves and creates the dedicated local folder used for general chat turns. */
export async function chatWorkspaceDirectory(chatId: string): Promise<string> {
  const directory = join(
    process.env.BLITZ_CODEX_WORKSPACE?.trim() ||
      join(homedir(), ".local", "share", "blitz", "codex-workspace"),
    chatId
  )
  if (!isAbsolute(directory))
    throw new Error("Chat workspace must be an absolute path")
  await mkdir(directory, { recursive: true })
  return directory
}

/**
 * Finds one attached chat document using the strongest ownership proof available.
 *
 * Draft uploads carry an owner token and stay unbound until the turn starts, so
 * the token is tried first. That keeps a file attached before the learner picks a
 * project readable after the chat joins that project. Project and chat ownership
 * cover files saved by earlier turns.
 *
 * @param client - Convex client for the personal deployment.
 * @param attachment - Submitted attachment with its document ID and optional token.
 * @param owners - Project and chat that may own the stored document.
 * @returns The owned document, or null when no ownership proof matches.
 */
async function findAttachmentDocument(
  client: ConvexHttpClient,
  attachment: { documentId?: Id<"chatDocuments">; ownerToken?: string },
  owners: AttachmentOwners
) {
  const documentId = attachment.documentId
  if (!documentId) return null
  const candidates = [
    ...(attachment.ownerToken
      ? [
          {
            ownerToken: attachment.ownerToken,
            ...(owners.chatId ? { chatId: owners.chatId } : {}),
          },
          { ownerToken: attachment.ownerToken },
        ]
      : []),
    ...(owners.ownerProjectId ? [{ projectId: owners.ownerProjectId }] : []),
    ...(owners.chatId ? [{ chatId: owners.chatId }] : []),
  ]
  for (const ownership of candidates) {
    const document = await client.query(api.chatCitations.getDocument, {
      documentId,
      ...ownership,
    })
    if (document) return document
  }
  return null
}

/** Most attached files looked up at once: quicker than one by one, without flooding the database. */
const LOOKUPS_AT_ONCE = 6

/**
 * Finds every attached chat document, a few at a time.
 *
 * @returns Each attachment's document in the attachments' order; null for one
 *   that has none or isn't owned by this chat.
 */
async function findAttachmentDocuments(
  client: ConvexHttpClient,
  attachments: readonly { documentId?: Id<"chatDocuments">; ownerToken?: string }[],
  owners: AttachmentOwners
) {
  const found: Awaited<ReturnType<typeof findAttachmentDocument>>[] = []
  for (let start = 0; start < attachments.length; start += LOOKUPS_AT_ONCE)
    found.push(
      ...(await Promise.all(
        attachments
          .slice(start, start + LOOKUPS_AT_ONCE)
          .map((attachment) => findAttachmentDocument(client, attachment, owners))
      ))
    )
  return found
}

/** Text of a link or quoted passage up to this long goes in the prompt, which costs less than opening it. */
const MAX_INLINE_CHARACTERS = 2_000

/** Whether Blitz could read a document's text; without any, a line naming the file is saved in its place. */
function hasReadableText(document: { text: string; mimeType: string }): boolean {
  return !isStoredImageMimeType(document.mimeType) && !/^\[Attached file: [^\n]*\]$/.test(document.text.trim())
}

/**
 * Puts a text that no document holds in the agent's folder: a mention's whole
 * text, or a link's.
 *
 * @param earlier - Whether it came with an earlier message, whose text may be
 *   cut short here. The file written when it was sent is then used as it is.
 * @returns The name of its file, or undefined when its text belongs in the prompt.
 */
async function stageText(
  directory: string,
  attachment: WorkspaceChatInlineAttachment,
  earlier: boolean
): Promise<string | undefined> {
  const { mention, fullText, label, text } = attachment
  /** Whether a file is there from when it was sent. */
  const written = (name: string): Promise<boolean> =>
    access(join(directory, name)).then(
      () => true,
      () => false
    )
  if (mention) {
    const name = `${mention.type}-${safeSourceFilename(mention.id)}.txt`
    if (fullText) {
      await mkdir(directory, { recursive: true })
      await writeFile(join(directory, name), fullText)
      return name
    }
    return (await written(name)) ? name : undefined
  }
  if (text.length <= MAX_INLINE_CHARACTERS || vizAttachmentPage(text)) return undefined
  const saved = cutText(text.trim(), MAX_SAVED_ATTACHMENT_CHARACTERS)
  // Named by how it starts, which stays the same however much of it is left.
  const name = `${citationKey(label, saved.slice(0, 1_000))}-${safeSourceFilename(label)}.txt`
  if (earlier && (await written(name))) return name
  await mkdir(directory, { recursive: true })
  await writeTextCopy(join(directory, name), label, label, saved, async () => text.trim())
  return name
}

/**
 * Copies attached chat documents into the workspace under attachments/, with a
 * text copy of whatever the agent can read, and annotates them with paths. The
 * prompt then names a file instead of holding its text.
 *
 * @param earlier - Whether these came with earlier messages. One whose file has
 *   gone since is then left out, rather than failing every later message.
 * @throws When a file sent with this message can't be copied.
 */
export async function stageWorkspaceAttachments(
  client: ConvexHttpClient,
  workspaceDirectory: string,
  attachments: WorkspaceChatInlineAttachment[],
  owners: AttachmentOwners = {},
  earlier = false
): Promise<void> {
  const attachmentsDir = join(workspaceDirectory, "attachments")
  let dirCreated = false

  const documents = await findAttachmentDocuments(client, attachments, owners)
  for (const [index, attachment] of attachments.entries()) {
    if (!attachment.documentId) {
      try {
        const name = await stageText(attachmentsDir, attachment, earlier)
        if (name) attachment.textWorkspacePath = join("attachments", name)
      } catch (error) {
        // The prompt then has the text itself.
        console.warn("An attached text could not be put in the chat's folder", error)
      }
      continue
    }
    const document = documents[index]
    if (!document) continue

    const storageId =
      document.projectId ??
      (document.ownerToken ? chatStorageId(document.ownerToken) : null)
    if (!storageId) continue

    try {
      const sourcePath = await resolveProjectFile(storageId, document.relativeKey)
      if (!dirCreated) {
        await mkdir(attachmentsDir, { recursive: true })
        dirCreated = true
      }
      const targetName = `${document._id}-${safeSourceFilename(document.filename)}`
      const targetPath = join(attachmentsDir, targetName)

      if (resolve(sourcePath) !== resolve(targetPath)) {
        // Clone on supporting filesystems so large attachments need no second full copy.
        await copyFile(sourcePath, targetPath, fileConstants.COPYFILE_FICLONE)
      }
      attachment.workspacePath = join("attachments", targetName)
      attachment.filePath = targetPath
      if (hasReadableText(document)) {
        const { textKey } = document
        const textName = `${targetName}.txt`
        await writeTextCopy(
          join(attachmentsDir, textName),
          document.filename,
          document._id,
          document.text,
          // The database keeps only the start of a very long one; give the agent all of it.
          textKey
            ? async () => readFile(await resolveProjectFile(storageId, textKey), "utf8")
            : undefined
        )
        attachment.textWorkspacePath = join("attachments", textName)
      }
    } catch {
      if (earlier) continue
      throw new Error(`Could not make ${document.filename} available in chat.`)
    }
  }
}

/**
 * Whether a saved document's MIME type is exactly one of the native image
 * formats, as the upload route stores them.
 */
function isStoredImageMimeType(
  mimeType: string | undefined
): mimeType is ChatImageMimeType {
  return CHAT_IMAGE_MIME_TYPES.some((type) => type === mimeType)
}

/**
 * Fills in this turn's uploaded files from their saved documents. Each file's
 * text replaces what the browser sent, within a shared 96,000-character budget
 * (24,000 per file), and images are listed for `fitTurnImages` to read.
 *
 * @param client - Convex client for the personal deployment.
 * @param attachments - The request's attachments; file entries are updated in place.
 * @param owners - Project and chat that may own the saved documents.
 * @returns The native images' originals, any that are too large to read, and
 *   every uploaded document this turn sent, so replayed history does not add
 *   them twice.
 * @throws When a file is missing or not owned by this chat, or an image's storage is unavailable.
 */
export async function resolveSubmittedAttachments(
  client: ConvexHttpClient,
  attachments: WorkspaceChatRequest["attachments"],
  owners: AttachmentOwners
): Promise<NativeImages> {
  const sources: NativeImages["sources"] = []
  const leftOut: NativeImages["leftOut"] = new Map()
  let attachmentBudget = Math.max(
    0,
    96_000 -
      attachments.reduce((sum, attachment) => sum + attachment.text.length, 0)
  )
  const documents = await findAttachmentDocuments(client, attachments, owners)
  for (const [index, attachment] of attachments.entries()) {
    if (!attachment.documentId) continue
    const document = documents[index]
    if (!document)
      throw new Error("Attached file was not found or is not owned by this chat")
    attachment.label = document.filename
    if (isStoredImageMimeType(document.mimeType)) {
      attachment.mimeType = document.mimeType
      const storageId =
        document.projectId ??
        (document.ownerToken ? chatStorageId(document.ownerToken) : null)
      if (!storageId) throw new Error("Attached file storage is unavailable")
      if (document.sizeBytes > MAX_CHAT_IMAGE_BYTES)
        leftOut.set(document._id, document.filename)
      else
        sources.push({
          id: document._id,
          name: document.filename,
          sizeBytes: document.sizeBytes,
          read: () =>
            readProjectFileBytes(storageId, document.relativeKey, MAX_CHAT_IMAGE_BYTES),
          stagedPath: () => attachment.workspacePath,
        })
    }
    attachment.text = cutText(document.text, Math.min(24_000, attachmentBudget))
    if (!attachment.text) attachment.text = `[Attached file: ${document.filename}]`
    attachmentBudget = Math.max(0, attachmentBudget - attachment.text.length)
  }
  return {
    images: [],
    sources,
    leftOut,
    documentIds: new Set(
      attachments
        .map((attachment) => attachment.documentId)
        .filter((id): id is Id<"chatDocuments"> => Boolean(id))
    ),
  }
}

/**
 * Reads a turn's images and makes them fit one request. It can take seconds for
 * a message full of large screenshots, so it runs once the message is saved and
 * can be paused.
 *
 * @param native - The turn's images; what is sent, and what can't be, is updated in place.
 * @param signal - Stops the work when the turn ends early.
 * @param earlier - Originals from earlier turns to fit beside them, newest first.
 * @throws When an image of this message can't be read, or the turn has ended.
 */
export async function fitTurnImages(
  native: NativeImages,
  signal: AbortSignal,
  earlier: NativeImages["sources"] = []
): Promise<void> {
  const sources = [...native.sources, ...earlier]
  const fitted = await fitImages(sources, signal).catch((error: unknown) => {
    throw turnEndedError(error, signal, "The turn ended while its images were read")
  })
  const byId = new Map(sources.map((source) => [source.id, source]))
  for (const { id, name } of fitted.leftOut) native.leftOut.set(id, name)
  const isEarlier = new Set(earlier.map(({ id }) => id))
  const ordered = [
    ...fitted.images.filter(({ id }) => !isEarlier.has(id)),
    ...fitted.images.filter(({ id }) => isEarlier.has(id)).reverse(),
  ]
  // In place, because the session's plan already holds this list.
  native.images.splice(
    0,
    native.images.length,
    ...ordered.map(({ id, image, smaller }) => {
      const originalPath = smaller ? byId.get(id)?.stagedPath() : undefined
      return originalPath ? { ...image, originalPath } : image
    })
  )
  native.sources = sources
}

/**
 * Adds images from earlier turns to `native`, all made to fit one request
 * together. Should even that not be enough, this turn's and then the newest are kept.
 * Only needed when a provider session is rebuilt, because a new session does
 * not have the images an old one was shown.
 *
 * @param client - Convex client for the personal deployment.
 * @param attachments - Attachments saved on earlier turns.
 * @param owners - The chat, and its project, that may own them.
 * @param native - This turn's images; updated in place.
 * @param signal - Stops the work when the turn ends early.
 */
export async function appendReplayImages(
  client: ConvexHttpClient,
  attachments: readonly WorkspaceChatInlineAttachment[],
  owners: AttachmentOwners,
  native: NativeImages,
  signal: AbortSignal
): Promise<void> {
  /** The earlier images' originals, newest first. */
  const earlier: NativeImages["sources"] = []
  for (const attachment of [...attachments].reverse()) {
    if (
      !attachment.documentId ||
      native.documentIds.has(attachment.documentId) ||
      !isStoredImageMimeType(attachment.mimeType)
    )
      continue
    // Either may own it: an image sent before the chat joined its project still belongs to the chat.
    const document = await findAttachmentDocument(client, attachment, owners)
    if (!document) continue
    const storageId =
      document.projectId ??
      (document.ownerToken ? chatStorageId(document.ownerToken) : null)
    if (!storageId) continue
    native.documentIds.add(attachment.documentId)
    if (document.sizeBytes > MAX_CHAT_IMAGE_BYTES)
      native.leftOut.set(attachment.documentId, document.filename)
    else
      earlier.push({
        id: attachment.documentId,
        name: document.filename,
        sizeBytes: document.sizeBytes,
        // Null when its file has gone since. The rest of the conversation can still go on.
        read: () =>
          readProjectFileBytes(storageId, document.relativeKey, MAX_CHAT_IMAGE_BYTES).catch(
            () => null
          ),
        // Absent when the copy failed, which an earlier file's may.
        stagedPath: () => attachment.workspacePath,
      })
  }
  if (earlier.length) await fitTurnImages(native, signal, earlier)
}
