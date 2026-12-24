/**
 * Joins the two halves a browser reads of one chat, `workspaceChats.transcript`
 * and `workspaceChats.liveReply`, back into what `workspaceChats.get` returns.
 * `components/chat/use-saved-chat.ts` subscribes to them.
 */

/** What placing a message in a transcript needs. */
type Placed = { id: string; createdAt: number }

/**
 * Puts the reply being written into its place in the transcript.
 *
 * @param transcript - The chat without that reply: null when the chat is gone,
 *   undefined while loading.
 * @param reply - That reply: null when the transcript already holds every
 *   message, undefined while loading.
 * @returns undefined until both have loaded, so a transcript never shows
 *   without its last message; null for a deleted chat; otherwise the chat.
 *   Messages keep the objects they came in, and a message is listed once.
 */
export function mergeSavedChat<
  Message extends Placed,
  Chat extends { messages: Message[] },
>(
  transcript: Chat | null | undefined,
  reply: Message | null | undefined
): Chat | null | undefined {
  if (transcript === undefined || reply === undefined) return undefined
  if (transcript === null || reply === null) return transcript
  const others = transcript.messages.filter((message) => message.id !== reply.id)
  const after = others.findIndex((message) => message.createdAt > reply.createdAt)
  const at = after < 0 ? others.length : after
  return {
    ...transcript,
    messages: [...others.slice(0, at), reply, ...others.slice(at)],
  }
}
