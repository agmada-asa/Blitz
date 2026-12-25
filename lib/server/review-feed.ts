/**
 * Reads one page of the Review feed from Convex in parts: the started units,
 * then each module's ranking data, then the chosen cards. One query holding
 * every question would pass Convex's 16 MB read limit on a large account, and
 * it could not be cached, because it takes the session and the clock. The
 * ranking reads take neither, so later pages read only what changed.
 */

import type { ConvexHttpClient } from "convex/browser"

import { api } from "../../convex/_generated/api.js"
import type { Id } from "../../convex/_generated/dataModel.js"
import { isMissingFunctionError } from "../convex-errors.ts"
import { planFeedPage, type FeedUnitRanking } from "../feed-plan.ts"
import type { FeedCard, FeedResponse } from "../learning/client-contracts.ts"

/**
 * Module reads in flight at once, to leave the backend room for other queries.
 * With 60 modules, eight at once more than doubled another screen's query time
 * while a page loaded; four costs the page little and the other screen less.
 */
const MODULE_READS_AT_ONCE = 4

/** One page as `practice.feed` returned it, before the route adds its cursor. */
export type ReviewFeedPage = Pick<FeedResponse, "cards" | "projects" | "topics"> & {
  hasMaterial: boolean
}

/** What to read a page for; the fields mean what they do in `practice.feed`. */
export type ReviewFeedRequest = {
  projectId?: Id<"projects">
  seen: string[]
  position: number
  limit: number
  now: number
}

/**
 * Makes one attempt at a page.
 * @returns The page, and whether a chosen item was gone by the time it was read.
 */
async function readOnce(
  client: ConvexHttpClient,
  { projectId, seen, position, limit, now }: ReviewFeedRequest
): Promise<{ page: ReviewFeedPage; stale: boolean }> {
  const { units, projects } = await client.query(api.practice.feedModules, { projectId })
  const moduleIds = [...new Set(units.map((unit) => unit.projectId))]
  const byUnit = new Map<string, FeedUnitRanking>()
  for (let start = 0; start < moduleIds.length; start += MODULE_READS_AT_ONCE) {
    const modules = await Promise.all(
      moduleIds
        .slice(start, start + MODULE_READS_AT_ONCE)
        .map((id) => client.query(api.practice.feedCandidates, { projectId: id }))
    )
    for (const part of modules.flat()) {
      // A very large unit comes in several parts.
      const held = byUnit.get(part.unitId)
      byUnit.set(part.unitId, {
        unitId: part.unitId,
        questions: held ? held.questions.concat(part.questions) : part.questions,
        recaps: held ? held.recaps.concat(part.recaps) : part.recaps,
      })
    }
  }
  // Modules are read one by one, but ties are broken in the order of all units.
  const ranked = units.flatMap((unit) => byUnit.get(unit.id) ?? [])
  const { itemIds, hasMaterial } = planFeedPage(ranked, seen, now, limit)
  const read = itemIds.length ? await client.query(api.practice.feedCards, { ids: itemIds }) : []
  const cards = read
    .filter((card) => card !== null)
    .map((card, index) => ({ ...card, key: `${card.id}:${position + index}` }) as FeedCard)

  const titles = new Map(projects.map((project) => [project.id, project.title]))
  const studied = new Set(
    units.filter((unit) => byUnit.has(unit.id)).map((unit) => String(unit.projectId))
  )
  return {
    page: {
      cards,
      projects: [...studied].map((id) => ({ id, title: titles.get(id) ?? "" })),
      topics: [],
      hasMaterial,
    },
    stale: cards.length < itemIds.length,
  }
}

/**
 * Returns one page of the Review feed. When an item is deleted between being
 * chosen and being read, the page is chosen again from the newer data. For a
 * moment after an update the database can still have only the previous
 * version's functions; the page then comes from the single query it does have.
 */
export async function readReviewFeedPage(
  client: ConvexHttpClient,
  request: ReviewFeedRequest
): Promise<ReviewFeedPage> {
  try {
    const first = await readOnce(client, request)
    return first.stale ? (await readOnce(client, request)).page : first.page
  } catch (error) {
    if (!isMissingFunctionError(error)) throw error
    return (await client.query(api.practice.feed, request)) as ReviewFeedPage
  }
}
