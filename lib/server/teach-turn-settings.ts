/**
 * The provider settings every Teach turn runs with, in one place, and the
 * reply selection a new chat starts on.
 *
 * Teach reads untrusted course files, so its turns never inherit the chat
 * access setting: a read-only sandbox, no approvals to wait on, and the
 * project folder's instructions with no extra ones. The chat route, the
 * prewarm route, and Compact now all use this, so a prewarmed Claude Code
 * thread matches the first turn exactly and a compaction resumes the thread
 * with the settings its turns use.
 */

import type { AiProviderId } from "../ai-model-settings.ts"
import { isAiProviderId, resolveAiTaskSelection } from "../ai-model-settings.ts"
import { projectAgentInstructions } from "./project-agent.ts"
import type { RunProviderTextTurnRequest } from "./providers/run-text-turn.ts"

/**
 * Returns the sandbox, approval policy, and instructions for a Teach turn, and
 * skips listing the learner's own MCP tools, which a lesson has no use for.
 *
 * @param providerId - The session's provider.
 * @param workspaceDirectory - The unit's project folder.
 */
export function teachTurnSettings(
  providerId: AiProviderId,
  workspaceDirectory: string
): Pick<
  RunProviderTextTurnRequest,
  "sandbox" | "approvalPolicy" | "developerInstructions" | "listMcpTools"
> {
  return {
    sandbox: "read-only",
    approvalPolicy: "never",
    listMcpTools: false,
    developerInstructions: projectAgentInstructions(
      workspaceDirectory,
      "",
      providerId === "codex"
    ),
  }
}

/**
 * The reply provider, model, and effort a chat or Teach turn uses when its
 * chat has none saved yet, with the server's environment fallbacks.
 *
 * @param settings - Saved model settings.
 * @param task - `lab` for a chat started from the Labs page, which may have a model of its own.
 */
export function chatReplySelection(
  settings: Parameters<typeof resolveAiTaskSelection>[0],
  task: "reply" | "lab" = "reply"
): ReturnType<typeof resolveAiTaskSelection> {
  return resolveAiTaskSelection(settings, task, {
    providerEnvironmentFallback: process.env.BLITZ_REPLY_PROVIDER,
    modelEnvironmentFallback: process.env.BLITZ_CODEX_MODEL,
    effortEnvironmentFallback: process.env.BLITZ_CODEX_EFFORT,
  })
}

/** Saved provider choices, without loading a chat's transcript or attachments. */
export type SavedChatReplySelection = {
  providerId?: string | null
  providerModel?: string | null
  providerEffort?: string | null
}

/**
 * Keeps an existing chat on its saved provider. Global model and effort
 * defaults apply only to the provider they belong to; a handoff starts with
 * the new provider's default until that chat saves a selection of its own.
 */
export function savedChatReplySelection(
  configured: ReturnType<typeof chatReplySelection>,
  saved?: SavedChatReplySelection | null
): { providerId: AiProviderId; model: string; effort?: string } {
  const savedProvider = saved?.providerId ?? undefined
  const providerId = isAiProviderId(savedProvider)
    ? savedProvider
    : configured.providerId
  const matches = providerId === configured.providerId
  return {
    providerId,
    model: saved?.providerModel ?? (matches ? configured.model : "default"),
    effort: saved?.providerEffort ?? (matches ? configured.effort : undefined),
  }
}
