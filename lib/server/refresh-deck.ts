/**
 * Writes a unit's refresher deck from its taught Teach lesson through the
 * configured provider.
 *
 * Shared by the Refresh route (on request) and the chat route (automatically,
 * once a unit is finished). Runs are tracked in Convex so the Refresh screen
 * can follow them and only one runs per unit at a time. Only the lesson text
 * goes to the provider, not the unit's source files.
 */

import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { api } from "../../convex/_generated/api.js"
import type { Id } from "../../convex/_generated/dataModel.js"
import { resolveAiTaskSelection } from "../ai-model-settings.ts"
import {
  buildRefreshPrompt,
  parseRefreshDeck,
  readTaughtLesson,
  refreshDeckSchema,
  refreshLessonKey,
} from "../refresh.ts"
import { loadSavedAiModelSettings } from "./ai-model-settings.ts"
import { CardChatError } from "./card-chat.ts"
import { serverConvexClient } from "./convex.ts"
import { runProviderTextTurn } from "./providers/run-text-turn.ts"

/** Longest a single provider turn may take, inside the run's ten-minute lease. */
const REFRESH_TIMEOUT_MS = 540_000

/** Returns a short learner-facing reason for a failed run. */
function failureMessage(error: unknown): string {
  if (error instanceof CardChatError && error.reason === "spend-limit") return error.message
  const message = error instanceof Error ? error.message : ""
  if (/usage limit|rate limit|quota/i.test(message))
    return "Your AI subscription's usage limit was reached. Try again later."
  if (/timed? ?out/i.test(message)) return "Writing the cards took too long. Try again."
  if (/no taught lesson/i.test(message))
    return "Learn this unit first, then refresh it."
  if (/JSON|cards list|valid cards/i.test(message))
    return "The cards came back in the wrong format. Try again."
  return "The cards could not be written. Try again."
}

/**
 * Writes one refresher deck for a unit and saves it if it passes validation.
 * Never throws: failures are recorded on the run with a learner-facing message.
 * @param unitId Unit whose lesson the deck replays.
 * @param deckId Run started by `refresh.start`.
 */
export async function runRefreshDeck(
  unitId: Id<"units">,
  deckId: Id<"refreshDecks">
): Promise<void> {
  const client = serverConvexClient()
  const directory = await mkdtemp(join(tmpdir(), "blitz-refresh-"))
  try {
    const context = await client.query(api.refresh.lessonContext, { unitId })
    if (!context) throw new Error("No taught lesson for this unit")
    const lesson = readTaughtLesson(context.outline, context.messages)
    if (!lesson.sections.length) throw new Error("No taught lesson for this unit")
    const settings = await loadSavedAiModelSettings(client)
    const selection = resolveAiTaskSelection(settings, "cardGeneration", {
      providerEnvironmentFallback: process.env.BLITZ_REPLY_PROVIDER,
      modelEnvironmentFallback: process.env.BLITZ_CODEX_MODEL,
      effortEnvironmentFallback: process.env.BLITZ_CODEX_EFFORT,
    })
    const result = await runProviderTextTurn({
      providerId: selection.providerId,
      model: selection.model,
      ...(selection.effort === undefined ? {} : { effort: selection.effort }),
      workspaceDirectory: directory,
      prompt: buildRefreshPrompt({
        moduleTitle: context.moduleTitle,
        unitTitle: context.unitTitle,
        lesson,
      }),
      ephemeral: true,
      webSearchMode: "disabled",
      sandbox: "read-only",
      approvalPolicy: "never",
      timeoutMs: REFRESH_TIMEOUT_MS,
      outputSchema: refreshDeckSchema(),
    })
    const { deck, rejected } = parseRefreshDeck(result, lesson)
    if (rejected) console.warn("Refresher cards dropped by validation", { rejected })
    await client.mutation(api.refresh.save, {
      deckId,
      chatId: context.chatId,
      lessonAt: lesson.lessonAt,
      // Taken from the messages read before the turn, so a reply finished
      // while the cards were being written still marks them out of date.
      lessonKey: refreshLessonKey(context.outline, context.messages),
      deck,
    })
  } catch (error) {
    console.error("Refresher cards could not be written", {
      message: error instanceof Error ? error.message : "Unknown error",
    })
    await client
      .mutation(api.refresh.fail, { deckId, error: failureMessage(error) })
      .catch(() => undefined)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

/**
 * Starts a unit's first refresher deck in the background unless it already has
 * one or a run is under way. Used when a unit is finished in Teach, so the
 * deck is ready before the learner comes back to revise.
 */
export async function startFirstRefreshDeck(unitId: Id<"units">): Promise<void> {
  const started = await serverConvexClient().mutation(api.refresh.start, {
    unitId,
    onlyIfNone: true,
  })
  if (!started.untaught && !started.alreadyRunning) void runRefreshDeck(unitId, started.deckId)
}
