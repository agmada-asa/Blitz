/** Names a new workspace chat from its first message. */

import type { ConvexHttpClient } from "convex/browser"

import { api } from "../../../convex/_generated/api.js"
import type { Id } from "../../../convex/_generated/dataModel.js"
import type { AiProviderId } from "../../ai-model-settings.ts"
import { generateChatTitle } from "../chat-title.ts"

/**
 * Replaces a new chat's first-message title with a short generated one,
 * unless the learner renamed the chat meanwhile. Any failure keeps the
 * first title.
 */
export async function nameChat(
  client: ConvexHttpClient,
  chat: {
    chatId: Id<"workspaceChats">
    providerId: AiProviderId
    providerInstanceId?: string
  },
  initialTitle: string,
  message: string,
  contextLabels: string[]
): Promise<void> {
  try {
    const succinctTitle = await generateChatTitle({
      message,
      contextLabels,
      providerId: chat.providerId,
      providerInstanceId: chat.providerInstanceId,
      fallbackTitle: initialTitle,
    })
    if (succinctTitle && succinctTitle !== initialTitle) {
      await client.mutation(api.workspaceChats.setGeneratedTitle, {
        chatId: chat.chatId,
        title: succinctTitle,
        expectedCurrentTitle: initialTitle,
      })
    }
  } catch {
    // Chat retains initialTitle on any unexpected generation or update failure.
  }
}
