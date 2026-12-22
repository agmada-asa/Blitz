/**
 * Shares the refresher deck validator between the schema and the mutation that
 * saves a deck, so both accept exactly the shape `lib/refresh.ts` produces.
 */
import { v } from "convex/values"

import { citationFields } from "./citationFields"

/** One flashcard in a refresher deck; see `RefreshCard` in `lib/refresh.ts`. */
export const refreshCardFields = v.object({
  sectionId: v.string(),
  concept: v.string(),
  front: v.string(),
  idea: v.string(),
  example: v.optional(v.string()),
  fromLesson: v.optional(v.string()),
  watchOut: v.optional(v.string()),
  /** The lesson's own explanation, given to Ask Blitz with the card. */
  passage: v.string(),
  citations: v.array(citationFields),
})

/** A finished refresher deck; see `RefreshDeck` in `lib/refresh.ts`. */
export const refreshDeckFields = v.object({
  intro: v.object({ lede: v.string(), thread: v.string() }),
  sections: v.array(v.object({ id: v.string(), title: v.string(), why: v.string() })),
  cards: v.array(refreshCardFields),
})
