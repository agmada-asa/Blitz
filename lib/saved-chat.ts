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
 * @param writing - That reply, or nothing when none is being written; undefined
 *   while loading.
 * @returns undefined until both have loaded, so a transcript never shows
 *   without its last message; null for a deleted chat; otherwise the chat.
 *   Messages keep the objects they came in, and a message is listed once.
 */
export function mergeSavedChat<
  Message extends Placed,
  Chat extends { messages: Message[] },
>(
  transcript: Chat | null | undefined,
  writing: Message[] | undefined
): Chat | null | undefined {
  if (transcript === undefined || writing === undefined) return undefined
  if (transcript === null || !writing.length) return transcript
  const written = new Set(writing.map((message) => message.id))
  return {
    ...transcript,
    messages: [
      ...transcript.messages.filter((message) => !written.has(message.id)),
      ...writing,
    ].sort((a, b) => a.createdAt - b.createdAt),
  }
}
