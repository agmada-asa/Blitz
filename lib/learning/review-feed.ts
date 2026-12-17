/**
 * Keeps the Review screen's loaded cards in order across pages: merging each
 * new page by card key and dropping cards the learner has moved past once a
 * long session holds too many. Plain functions, so they can be tested without
 * rendering the screen (`components/feed/feed.tsx`).
 */

import type { FeedCard, FeedResponse } from "./client-contracts.ts"

/**
 * Most cards kept in memory. Cards behind the one on screen are never shown
 * again, so older ones are dropped once a long session passes this.
 */
export const MAX_RETAINED_CARDS = 120

/**
 * Identifies one appearance of a card. The same item can come back in a
 * later round with a new key; older servers send no key, so the ID stands in.
 */
export function feedCardKey(card: FeedCard): string {
  return card.key ?? card.id
}

/**
 * Combines one feed page with the cards and filter options already loaded.
 * Cards merge by key, so a retried page adds nothing twice while a repeat in
 * a later round is kept as a new card.
 */
export function mergeFeedResponses(
  current: FeedResponse | null,
  next: FeedResponse
): FeedResponse {
  const cards = new Map(
    (current?.cards ?? []).map((card) => [feedCardKey(card), card])
  )
  for (const card of next.cards) cards.set(feedCardKey(card), card)
  const projects = new Map(
    (current?.projects ?? []).map((project) => [project.id, project])
  )
  for (const project of next.projects) projects.set(project.id, project)
  const topics = new Map(
    (current?.topics ?? []).map((topic) => [topic.id, topic])
  )
  for (const topic of next.topics) topics.set(topic.id, topic)
  return {
    cards: [...cards.values()],
    projects: [...projects.values()],
    topics: [...topics.values()],
    isDone: next.isDone,
    continueCursor: next.continueCursor ?? null,
  }
}

/**
 * Drops cards before the one on screen once more than `MAX_RETAINED_CARDS`
 * are loaded, never the card on screen or any after it.
 * @param cards Loaded cards in feed order.
 * @param activeIndex Index of the card on screen.
 * @returns The kept cards and how many were dropped from the front, which the
 *   caller subtracts from its card index.
 */
export function trimFeedCards(
  cards: FeedCard[],
  activeIndex: number
): { cards: FeedCard[]; dropped: number } {
  const dropped = Math.max(
    0,
    Math.min(activeIndex, cards.length - MAX_RETAINED_CARDS)
  )
  return { cards: dropped ? cards.slice(dropped) : cards, dropped }
}
