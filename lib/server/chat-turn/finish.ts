/** Saves a finished workspace chat turn: the files its agent made, and the reply. */

import type { ConvexHttpClient } from "convex/browser"

import { api } from "../../../convex/_generated/api.js"
import type { Id } from "../../../convex/_generated/dataModel.js"
import type { AiProviderId } from "../../ai-model-settings.ts"
import type { CardChatResult } from "../card-chat.ts"
import { scanProjectArtifacts } from "../project-agent.ts"
import { completeWorkspaceTurn } from "./functions.ts"

/**
 * Lists the files an agent made in its project. The reply already exists by
 * then and this is bookkeeping, so an unreadable folder is only logged.
 */
export async function syncTurnArtifacts(
  client: ConvexHttpClient,
  projectId: Id<"projects">,
  workspaceDirectory: string
): Promise<void> {
  try {
    const artifacts = await scanProjectArtifacts(workspaceDirectory)
    await client.mutation(api.projectAgents.syncArtifacts, { projectId, artifacts })
  } catch (error) {
    console.warn("Workspace chat could not sync project artifacts", {
      message: error instanceof Error ? error.message : "Unknown error",
    })
  }
}

/**
 * Saves the whole reply and marks its turn complete, with the session it ran in.
 *
 * @param rulesVersion - Which rules that session now has; undefined for a lesson.
 */
export async function completeTurn(
  client: ConvexHttpClient,
  ids: { chatId: Id<"workspaceChats">; messageId: Id<"workspaceChatMessages"> },
  providerId: AiProviderId,
  reply: string,
  result: CardChatResult,
  rulesVersion: string | undefined
): Promise<void> {
  await client.mutation(completeWorkspaceTurn, {
    ...ids,
    providerId,
    providerSessionId: result.threadId,
    providerTurnId: result.turnId,
    ...(providerId === "codex"
      ? { codexThreadId: result.threadId, codexTurnId: result.turnId }
      : {}),
    ...(rulesVersion ? { rulesVersion } : {}),
    reply,
    thought: result.thought,
    durationMs: result.durationMs,
  })
}
