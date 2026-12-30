/**
 * Answers a lesson message with a section that came in a `.blitz` file, when
 * that is what it asks for, instead of running a turn. Also what follows from
 * any section shown that way, which one written ahead (`ahead.ts`) shares.
 */
import type { ConvexHttpClient } from "convex/browser"

import { api } from "../../../convex/_generated/api.js"
import type { Id } from "../../../convex/_generated/dataModel.js"
import { startFirstQuestionBank } from "../question-bank.ts"
import { startFirstRefreshDeck } from "../refresh-deck.ts"
import type { WorkspaceChatRequest } from "../workspace-chat.ts"

/** A section put in the lesson without a turn. */
export type ShownSection = {
  chatId: Id<"workspaceChats">
  messageId: Id<"workspaceChatMessages">
}

/** Starts something the lesson can go on without. */
function inBackground(work: Promise<void>, failure: string): void {
  void work.catch((error: unknown) =>
    console.error(failure, { message: error instanceof Error ? error.message : "Unknown error" })
  )
}

/**
 * Whether a message may only be moving a saved chat along. A redo, a resumed
 * reply or anything attached is for the tutor.
 */
export function asksForSection(input: WorkspaceChatRequest): boolean {
  return Boolean(
    input.chatId &&
      !input.continuationOf &&
      !input.editOf &&
      !input.redo &&
      !input.steeringPrompt &&
      !input.card &&
      !input.annotations?.length &&
      !input.attachments.length &&
      !input.mentions?.length &&
      !input.projectIds.length
  )
}

/** Starts what follows any section, and names the reply that shows it. */
export function shownSection(
  chatId: Id<"workspaceChats">,
  reply: { messageId: Id<"workspaceChatMessages">; sectionId: string; unitId: Id<"units"> }
): ShownSection {
  // Neither does anything once the unit has its own.
  inBackground(startFirstQuestionBank(reply.unitId), "First question bank could not start")
  if (reply.sectionId === "done")
    inBackground(startFirstRefreshDeck(reply.unitId), "First refresher deck could not start")
  return { chatId, messageId: reply.messageId }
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
): Promise<ShownSection | null> {
  const { chatId } = input
  if (!chatId || !asksForSection(input)) return null
  const reply = await client.mutation(api.receivedLessons.next, {
    chatId,
    clientMessageId: input.clientMessageId,
    message: input.message,
    ...(input.after ? { after: input.after } : {}),
  })
  return reply && shownSection(chatId, reply)
}
