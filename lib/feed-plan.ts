/**
 * Chooses the cards of one Review feed page from each unit's ranking data.
 * `convex/practice.ts` reads that data a module at a time, because every
 * question of a large account is more than one Convex query may read, and
 * `lib/server/review-feed.ts` joins the modules and ranks them here.
 * Dependency-free, like `drill.ts`, so server code and tests can share it.
 */

import { selectDrillQuestions, type DrillCandidate } from "./drill.ts"

/** Most recently shown items avoided when the feed starts a new round. */
const FEED_ROUND_GAP = 8

/** What ranking needs from one unit: its questions and recaps, without their text. */
export type FeedUnitRanking = {
  unitId: string
  /** Practice questions, in the order they were created. */
  questions: DrillCandidate[]
  /** Recap items with the concept each one recaps, in the order they were created. */
  recaps: Array<{ itemId: string; conceptId: string }>
}

/**
 * Picks a page: missed and weak material first, leaving out items already shown
 * in this feed session until everything has been shown, and putting a concept's
 * recap before a question on it while the concept is not yet strong.
 *
 * @param units Every unit with material, in feed order; ties in the ranking keep it.
 * @param seen Item IDs already shown in this session, newest last.
 * @param now Current time for review due dates.
 * @param limit Most questions on the page; recaps come on top.
 * @returns The page's item IDs in order, and whether there is any question at all.
 */
export function planFeedPage(
  units: readonly FeedUnitRanking[],
  seen: readonly string[],
  now: number,
  limit: number
): { itemIds: string[]; hasMaterial: boolean } {
  const questions = units.flatMap((unit) => unit.questions)
  // A later recap of the same concept replaces an earlier one.
  const recaps = new Map(
    units.flatMap((unit) => unit.recaps.map((recap) => [recap.conceptId, recap.itemId] as const))
  )

  const seenSet = new Set(seen)
  let pool = questions.filter((question) => !seenSet.has(question.itemId))
  let roundSeen = seenSet
  if (!pool.length && questions.length) {
    // Everything has been shown: start a new round, skipping the most recent few.
    roundSeen = new Set(seen.slice(-FEED_ROUND_GAP))
    pool = questions.filter((question) => !roundSeen.has(question.itemId))
    if (!pool.length) pool = questions
  }

  const byId = new Map(questions.map((question) => [question.itemId, question]))
  const itemIds: string[] = []
  const placedRecaps = new Set<string>()
  let questionsSinceRecap = 2
  for (const id of selectDrillQuestions(pool, now, limit)) {
    const { conceptId, strength } = byId.get(id)!
    const recap = recaps.get(conceptId)
    if (
      recap !== undefined &&
      strength !== "strong" &&
      questionsSinceRecap >= 2 &&
      !placedRecaps.has(conceptId) &&
      !roundSeen.has(recap)
    ) {
      itemIds.push(recap)
      placedRecaps.add(conceptId)
      questionsSinceRecap = 0
    }
    itemIds.push(id)
    questionsSinceRecap += 1
  }
  return { itemIds, hasMaterial: questions.length > 0 }
}
