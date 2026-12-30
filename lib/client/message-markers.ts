/**
 * Works out the marks a long chat has for jumping between the messages the
 * learner sent, and which one they are reading. `components/chat/message-markers.tsx`
 * draws them as ticks beside the chat, and `sent-messages-dialog.tsx` as a list from
 * its menu.
 */

import { dayLabel } from "../day-groups.ts"

/** One message the learner sent. */
export type MessageMarker = {
  id: string
  /** What it says, on one line. The list cuts it to fit. */
  label: string
  /** All of what it says, on one line, to search. */
  text: string
  /** When it was sent, in milliseconds. */
  sentAt: number
}

/** The messages sent on one day. */
export type MarkedDay = { label: string; markers: MessageMarker[] }

/** The parts of a saved message a marker is made from. */
type MarkedMessage = { id: string; role: string; content: string; createdAt: number }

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
  return sent.map(({ id, content, createdAt }) => {
    const text = onOneLine(content)
    return { id, label: text.slice(0, LABEL_LENGTH) || "Message without text", text, sentAt: createdAt }
  })
}

/** Turns line breaks and runs of spaces into single spaces. */
function onOneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim()
}

/** Finds the messages that say something, in either case, however it is spaced. All of them for an empty search. */
export function searchMarkers(
  markers: readonly MessageMarker[],
  search: string
): readonly MessageMarker[] {
  const wanted = onOneLine(search).toLowerCase()
  return wanted ? markers.filter(({ text }) => text.toLowerCase().includes(wanted)) : markers
}

/**
 * Splits messages into the days they were sent, in the order given.
 *
 * @param now - The current time, in milliseconds.
 * @param locale - Formats the dates; the reader's own when left out.
 */
export function markersByDay(
  markers: readonly MessageMarker[],
  now: number,
  locale?: string
): MarkedDay[] {
  const days: MarkedDay[] = []
  for (const marker of markers) {
    const label = dayLabel(marker.sentAt, now, locale)
    const day = days.at(-1)
    if (day?.label === label) day.markers.push(marker)
    else days.push({ label, markers: [marker] })
  }
  return days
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

/** How many ticks either side of the pointer grow towards it. */
const SWELL = 3

/**
 * Works out how a tick looks: longest and solid for the message being read, then
 * the one pointed at, with those near the pointer growing towards it.
 *
 * @param index - The tick's place on the rail.
 * @param at.reading - The place of the message being read.
 * @param at.pointed - The place of the tick under the pointer, when there is one.
 * @returns Its width in pixels and how solid it is.
 */
export function tickLook(
  index: number,
  { reading, pointed }: { reading: number; pointed: number | undefined }
): { width: number; opacity: number } {
  if (index === reading) return { width: 24, opacity: 1 }
  if (index === pointed) return { width: 20, opacity: 0.9 }
  const near = pointed === undefined ? 0 : Math.max(0, 1 - Math.abs(index - pointed) / SWELL)
  return { width: 14 + near * 5, opacity: 0.3 + near * 0.3 }
}
