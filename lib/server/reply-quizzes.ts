/**
 * Re-reads the quizzes in one saved assistant reply for the server routes that
 * score or save them (Teach answers and saving a chat quiz to a unit).
 *
 * The quizzes come from the stored reply rather than the browser, so a request
 * cannot change a question or its answer key. Only that one message is read,
 * never the whole transcript.
 */

import type { ConvexHttpClient } from "convex/browser"
import { api } from "../../convex/_generated/api.js"
import type { Id } from "../../convex/_generated/dataModel.js"
import { findQuizBlocks, type QuizBlock } from "../interactive-blocks.ts"

/**
 * Loads the quizzes in one saved assistant reply.
 *
 * @param client Server Convex client.
 * @param chatId The chat the reply must belong to.
 * @param messageId The assistant reply holding the quizzes.
 * @returns The reply's quizzes in document order, or null when the message is
 *   missing, belongs to another chat, or is not an assistant reply.
 */
export async function savedReplyQuizzes(
  client: Pick<ConvexHttpClient, "query">,
  chatId: Id<"workspaceChats">,
  messageId: Id<"workspaceChatMessages">
): Promise<QuizBlock[] | null> {
  const reply = await client.query(api.workspaceChats.assistantReply, {
    chatId,
    messageId,
  })
  return reply ? findQuizBlocks(reply.content) : null
}
