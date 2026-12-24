/** Validators, limits and small rules shared by the functions that read and write workspace chats. */

import { v } from "convex/values"
import type { Doc } from "./_generated/dataModel"
import { AI_PROVIDER_IDS } from "../lib/ai-model-settings"
import { teachRedoStyleField } from "./teachFields"

/** Maximum idle time before a stranded running turn can be replaced. */
export const STALE_TURN_MS = 2 * 60 * 1_000
/** How long a Compact now request holds the chat before a new turn may start anyway. */
export const COMPACTION_LEASE_MS = 5 * 60 * 1_000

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

/** Derives a compact stable title from the first user message. */
export function titleForMessage(message: string): string {
  const firstLine = message.split(/\r?\n/, 1)[0]!.trim().replace(/\s+/g, " ")
  if (!firstLine) return "Annotation on reply"
  return firstLine.length <= 64
    ? firstLine
    : `${firstLine.slice(0, 63).trimEnd()}…`
}
