/**
 * Puts a learner's message into words when it was sent without any, as one that
 * holds only annotations, files or a card is. A saved conversation is rebuilt
 * from message text alone, and a request is sent again as text, so a message
 * with none would otherwise vanish from both. It has no server-only imports.
 */

/** Stands for a message that was only what was attached to it. */
export const ATTACHMENTS_ONLY_TEXT = "(Sent with no text, only what was attached.)"

/** One stored chat message, as far as its words need it. */
type RequestMessage = {
  readonly role: "user" | "assistant"
  readonly content: string
  readonly annotations?: readonly {
    readonly selectedText: string
    readonly note: string
  }[]
}

/**
 * Returns what a saved message says.
 *
 * @param message - A stored message. A reply is always its own text, even when empty.
 * @returns Its text; without any, the learner's notes with the words each is about, or
 *   `ATTACHMENTS_ONLY_TEXT` when there are none.
 */
export function requestText({ role, content, annotations }: RequestMessage): string {
  if (role !== "user" || content.trim()) return content
  if (!annotations?.length) return ATTACHMENTS_ONLY_TEXT
  return annotations
    .map(({ selectedText, note }) => `On your words "${selectedText}": ${note}`)
    .join("\n\n")
}
