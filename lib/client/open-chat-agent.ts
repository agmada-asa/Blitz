/** Asks the server to get a chat's agent ready while the learner types or the microphone starts. */

import type { Id } from "@/convex/_generated/dataModel"

/** How much a chat's agent may do before asking. Building a lab uses `full`. */
export type ChatAgentAutonomy = "approval" | "project" | "full"

/** What the chat's next message will be sent with, which its agent must match. */
export type ChatAgentOpening = {
  /** Whether the message will be spoken, which can change the model. */
  spoken: boolean
  autonomy: ChatAgentAutonomy
  additionalInstructions: string
  workingProjectId?: Id<"projects">
  planFirst?: boolean
} & (
  | { chatId: Id<"workspaceChats"> }
  /** Folder named with `newChatFolderId`, sent again with a new chat's first message. */
  | { folderId: string }
)

/**
 * Opens the chat's agent before its next message is sent. Fire and forget: a
 * failure only means the reply opens the agent itself.
 */
export function openChatAgent(opening: ChatAgentOpening): void {
  void fetch("/api/chat/open", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(opening),
  }).catch(() => undefined)
}
