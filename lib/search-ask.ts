/**
 * Turns a search into something to ask Blitz. A question is sent as it was
 * typed. A word or two becomes the start of a message that names the lesson and
 * file that match best, for the learner to finish.
 */

import { mentionLabel, type ChatMention } from "./chat-mentions.ts"
import type { SearchFound, SearchQuery, SearchResult } from "./search.ts"

/** Something to ask Blitz. */
export type SearchAsk = {
  text: string
  /** What the names in the text point at. */
  mentions: readonly ChatMention[]
  /** Whether it is ready to send, rather than left for the learner to finish. */
  send: boolean
}

/** Names a result in a message, or nothing for one that can't be named there. */
function mentionOf({ entry }: SearchResult): ChatMention | undefined {
  const { target, projectId } = entry
  if (!projectId) return undefined
  if (target.type === "lesson") return { type: "lesson", id: target.unitId, label: mentionLabel(entry.title), projectId }
  // A message can name a whole lesson, not one of its sections.
  if (target.type === "section") return { type: "lesson", id: target.unitId, label: mentionLabel(entry.where), projectId }
  // Only a file whose text was searched has any for an agent to read.
  if (target.type === "file" && entry.found?.length)
    return { type: "file", id: target.sourceId, label: mentionLabel(entry.title), projectId }
  return undefined
}

/**
 * Writes the message for a search.
 *
 * @param found - What the search found, which a short one names the best of.
 */
export function searchAsk(query: SearchQuery, found: Pick<SearchFound, "results">): SearchAsk {
  if (query.question) return { text: query.text, mentions: [], send: true }
  const named = found.results.flatMap((result) => mentionOf(result) ?? [])
  const lesson = named.find(({ type }) => type === "lesson")
  // Material from another course would only confuse the answer.
  const file = named.find(({ type, projectId }) => type === "file" && (!lesson || projectId === lesson.projectId))
  const mentions = [lesson, file].filter((mention) => mention !== undefined)
  const using = mentions.map(({ label }) => `@${label}`).join(" and ")
  return { text: `Explain ${query.text}${using ? ` using ${using}` : ""} `, mentions, send: false }
}
