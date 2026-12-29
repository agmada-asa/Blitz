/** Builds what the chat screen sends to `POST /api/chat`. */

import type { DraftAttachment } from "@/components/chat/composer-attachments"
import type { FloatingAnnotation } from "@/components/chat/floating-annotation-chip"
import type { ChatAgentAccess } from "@/components/chat/use-chat-agent-settings"
import type { Id } from "@/convex/_generated/dataModel"

/** One message, or a reply to continue, ready to send. */
export type ChatTurn = {
  message: string
  /** Saved chat it goes to; a new chat is made without one. */
  chatId?: Id<"workspaceChats">
  /** Folder a new chat's agent was already opened in. */
  folderId?: string
  /** Project a new chat belongs to. */
  projectId?: Id<"projects">
  /** Interrupted reply to carry on, in which case the message is left out. */
  continuationOf?: Id<"workspaceChatMessages">
  steeringPrompt?: string
  /** Earlier message this one replaces, with everything after it. */
  editOf?: Id<"workspaceChatMessages">
  attachments: readonly DraftAttachment[]
  annotations: readonly FloatingAnnotation[]
  spoken?: boolean
  /** Context for the model about the last spoken reply. */
  voiceNote?: string
  access: ChatAgentAccess
}

/** Finds the study card a message carries, if any. */
export function attachedCard(
  attachments: readonly DraftAttachment[]
): { projectId: Id<"projects">; itemId: Id<"learningItems"> } | undefined {
  for (const { kind, projectId, itemId } of attachments)
    if (kind === "card" && projectId && itemId) return { projectId, itemId }
  return undefined
}

/**
 * Whether what is attached can be sent with no text. A project can't, since it
 * only says where to look; the server refuses it too.
 */
export function sendsWithoutText(attachments: readonly Pick<DraftAttachment, "kind">[]): boolean {
  return attachments.some(({ kind }) => kind !== "project")
}

/**
 * Builds the request body for one turn. Cards, projects and mentions go by ID,
 * since the server reads them itself; files and links go with their text.
 *
 * @param clientMessageId - New ID for this send, which stops it being saved twice.
 */
export function chatTurnBody(turn: ChatTurn, clientMessageId: string) {
  const card = attachedCard(turn.attachments)
  return {
    ...(turn.continuationOf ? {} : { message: turn.message }),
    clientMessageId,
    ...(turn.chatId ? { chatId: turn.chatId } : {}),
    ...(turn.folderId ? { folderId: turn.folderId } : {}),
    ...(turn.projectId ? { projectId: turn.projectId } : {}),
    ...(turn.continuationOf ? { continuationOf: turn.continuationOf } : {}),
    ...(turn.steeringPrompt ? { steeringPrompt: turn.steeringPrompt } : {}),
    ...(turn.editOf ? { editOf: turn.editOf } : {}),
    ...(card ? { card } : {}),
    spoken: turn.spoken === true,
    ...(turn.spoken && turn.voiceNote ? { voiceNote: turn.voiceNote } : {}),
    projectIds: turn.attachments.flatMap((attachment) =>
      attachment.kind === "project" && attachment.projectId
        ? [attachment.projectId]
        : []
    ),
    // The server reads what is mentioned itself, as it is when the message arrives.
    mentions: turn.attachments.flatMap(({ mention }) =>
      mention
        ? [
            {
              type: mention.type,
              id: mention.id,
              label: mention.label,
              ...(mention.projectId ? { projectId: mention.projectId } : {}),
            },
          ]
        : []
    ),
    attachments: turn.attachments.flatMap((attachment) =>
      !attachment.mention &&
      attachment.kind !== "project" &&
      attachment.kind !== "card" &&
      (attachment.text || attachment.documentId)
        ? [
            {
              kind: attachment.kind,
              label: attachment.label,
              text: attachment.text,
              ...(attachment.documentId ? { documentId: attachment.documentId } : {}),
              ...(attachment.ownerToken ? { ownerToken: attachment.ownerToken } : {}),
              ...(attachment.mimeType ? { mimeType: attachment.mimeType } : {}),
              ...(attachment.url ? { url: attachment.url } : {}),
            },
          ]
        : []
    ),
    ...(turn.annotations.length
      ? {
          annotations: turn.annotations.map((annotation) => ({
            id: annotation.id,
            number: annotation.number,
            messageId: annotation.messageId,
            selectedText: annotation.selectedText,
            note: annotation.note,
            createdAt: annotation.createdAt,
          })),
        }
      : {}),
    ...turn.access,
  }
}
