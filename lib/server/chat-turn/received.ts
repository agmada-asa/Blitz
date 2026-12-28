/**
 * Answers a lesson message with a section that came in a `.blitz` file, when
 * that is what it asks for, instead of running a turn.
 */
import type { ConvexHttpClient } from "convex/browser"

import { api } from "../../../convex/_generated/api.js"
import type { Id } from "../../../convex/_generated/dataModel.js"
import { startFirstQuestionBank } from "../question-bank.ts"
import { startFirstRefreshDeck } from "../refresh-deck.ts"
import type { WorkspaceChatRequest } from "../workspace-chat.ts"

/** Starts something the lesson can go on without. */
function inBackground(work: Promise<void>, failure: string): void {
  void work.catch((error: unknown) =>
    console.error(failure, { message: error instanceof Error ? error.message : "Unknown error" })
  )
}

/**
 * Shows the next section of a shared lesson.
 * @returns The new reply, or null when the tutor should answer: in any other
 *   chat, for a question, a redo or anything attached, and for a section the
 *   lesson came without.
 */
export async function receivedReply(
  client: ConvexHttpClient,
  input: WorkspaceChatRequest
): Promise<{ chatId: Id<"workspaceChats">; messageId: Id<"workspaceChatMessages"> } | null> {
  const { chatId } = input
  if (
    !chatId ||
    input.continuationOf ||
    input.redo ||
    input.steeringPrompt ||
    input.card ||
    input.annotations?.length ||
    input.attachments.length ||
    input.mentions?.length ||
    input.projectIds.length
  )
    return null
  const reply = await client.mutation(api.receivedLessons.next, {
    chatId,
    clientMessageId: input.clientMessageId,
    message: input.message,
    ...(input.after ? { after: input.after } : {}),
  })
  if (!reply) return null
  // As after any section: neither does anything once the unit has its own.
  inBackground(startFirstQuestionBank(reply.unitId), "First question bank could not start")
  if (reply.sectionId === "done")
    inBackground(startFirstRefreshDeck(reply.unitId), "First refresher deck could not start")
  return { chatId, messageId: reply.messageId }
}
