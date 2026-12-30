/**
 * Compacts a Teach session between its turns: when the learner asks for it
 * (`POST /api/teach/compact`), and by itself once a reply leaves the session
 * nearly full, so the next section doesn't wait for it.
 *
 * The session is held meanwhile, so no turn starts on its thread. The next
 * turn restates the unit material, outline, and plan, and the lesson shows
 * where it was compacted.
 */

import type { ConvexHttpClient } from "convex/browser"

import { api } from "../../convex/_generated/api.js"
import type { Id } from "../../convex/_generated/dataModel.js"
import type { AiProviderId } from "../ai-model-settings.ts"
import { isLessonFull, type TurnContextUsage } from "../context-usage.ts"
import { loadSavedAiModelSettings } from "./ai-model-settings.ts"
import { forgetHeldPassages } from "./chat-turn/held-passages.ts"
import { prepareProjectAgentWorkspace } from "./project-agent.ts"
import { compactProviderThread } from "./providers/run-text-turn.ts"
import {
  chatReplySelection,
  savedChatReplySelection,
  teachTurnSettings,
} from "./teach-turn-settings.ts"

/** Longest a compaction may run before it is abandoned. */
const COMPACTION_TIMEOUT_MS = 270_000

/**
 * Compacts one Teach session.
 *
 * @param client - Convex client for the personal deployment.
 * @param chatId - The session.
 * @param origin - Who asked: the learner, or Blitz itself.
 * @returns Whether it compacted.
 * @throws When the session can't be held, because it is writing, already
 *   compacting, or has nothing that can compact; or when its settings or
 *   folder can't be read.
 */
export async function compactTeachSession(
  client: ConvexHttpClient,
  chatId: Id<"workspaceChats">,
  origin: "manual" | "auto"
): Promise<boolean> {
  const session = await client.mutation(api.workspaceChats.beginCompaction, { chatId })
  let result: Awaited<ReturnType<typeof compactProviderThread>> = { compacted: false }
  try {
    const configured = chatReplySelection(await loadSavedAiModelSettings(client))
    const providerId = session.providerId as AiProviderId
    const selection = savedChatReplySelection(configured, session)
    const workspaceDirectory = (
      await prepareProjectAgentWorkspace(session.projectId)
    ).projectDirectory
    result = await compactProviderThread({
      providerId,
      workspaceDirectory,
      model: selection.model,
      effort: selection.effort,
      threadId: session.providerSessionId,
      timeoutMs: COMPACTION_TIMEOUT_MS,
      ...teachTurnSettings(providerId, workspaceDirectory),
    })
  } finally {
    // Even after a failure, since the runtime may have got as far as summarising.
    forgetHeldPassages(session.providerSessionId)
    await client
      .mutation(api.workspaceChats.endCompaction, {
        chatId,
        compacted: result.compacted,
        origin,
        ...(result.contextUsage
          ? { usage: { ...result.contextUsage, updatedAt: Date.now() } }
          : {}),
      })
      .catch((error: unknown) =>
        console.error("Teach could not finish a compaction", {
          message: error instanceof Error ? error.message : "Unknown error",
        })
      )
  }
  return result.compacted
}

/**
 * Compacts a session its last reply left nearly full. Call it once the reply
 * is finished, without waiting for it. If it can't, the next turn compacts
 * before it runs instead.
 *
 * @param usage - How full the session was after the reply, when known.
 * @param options - See `isLessonFull`.
 * @returns Once the session is free again. Never throws.
 */
export async function compactFullLesson(
  client: ConvexHttpClient,
  chatId: Id<"workspaceChats">,
  usage: TurnContextUsage | undefined,
  options: Parameters<typeof isLessonFull>[1]
): Promise<void> {
  if (!isLessonFull(usage, options)) return
  await compactTeachSession(client, chatId, "auto").catch((error: unknown) =>
    console.warn("Teach could not compact a session after its reply", {
      message: error instanceof Error ? error.message : "Unknown error",
    })
  )
}
