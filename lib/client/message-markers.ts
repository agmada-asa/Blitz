/**
 * Works out the marks a long chat has for jumping between the messages the
 * learner sent, and which one they are reading. `components/chat/message-markers.tsx`
 * draws them, as ticks beside the chat or a list in its menu.
 */

/** One message the learner sent. */
export type MessageMarker = {
  id: string
  /** What it says, on one line. The list cuts it to fit. */
  label: string
}

/** The parts of a saved message a marker is made from. */
type MarkedMessage = { id: string; role: string; content: string }

/** How many messages the learner must have sent before a chat is long enough to need marks. */
export const MARKED_CHAT_MESSAGES = 4

/** Longest label kept, in characters. A list shows two lines at most. */
const LABEL_LENGTH = 240

/**
 * Lists the learner's messages in a chat, oldest first.
 *
 * @returns Nothing for a chat too short to get lost in.
 */
export function messageMarkers(messages: readonly MarkedMessage[]): MessageMarker[] {
  const sent = messages.filter(({ role }) => role === "user")
  if (sent.length < MARKED_CHAT_MESSAGES) return []
  return sent.map(({ id, content }) => ({
    id,
    label: content.replace(/\s+/g, " ").trim().slice(0, LABEL_LENGTH) || "Message without text",
  }))
}

/**
 * Finds the message being read: the last one that starts in the top third of the
 * screen or above it, since its reply fills the rest.
 *
 * @param tops - Where each message starts, in pixels below the top of the screen, in order.
 * @param height - Height of the screen.
 * @param atEnd - Whether the chat is scrolled to its end, where the last message
 *   can be too low to reach that third.
 * @returns Its place in `tops`; the first when all are further down, and -1 with none.
 */
export function messageBeingRead(
  tops: readonly number[],
  height: number,
  atEnd: boolean
): number {
  if (atEnd || !tops.length) return tops.length - 1
  return Math.max(0, tops.findLastIndex((top) => top <= height / 3))
}

/**
 * Finds the tick at a height on the rail, whose ticks share it evenly.
 *
 * @param offset - Pixels from the rail's top, which can be just outside it.
 * @param height - The rail's height.
 * @param count - How many ticks it has.
 */
export function tickAt(offset: number, height: number, count: number): number {
  if (height <= 0) return 0
  return Math.min(count - 1, Math.max(0, Math.floor((offset / height) * count)))
}
