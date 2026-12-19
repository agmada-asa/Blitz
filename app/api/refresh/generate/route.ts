/**
 * Starts writing a refresher deck for one unit from its taught lesson.
 *
 * The route records a run and returns at once; the tutor writes the cards
 * after the response with `after()`, and the Refresh screen follows the run
 * through Convex. Cards are checked against the lesson before they are saved.
 */

import { after } from "next/server"

import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { serverConvexClient } from "@/lib/server/convex"
import { runRefreshDeck } from "@/lib/server/refresh-deck"
import { isTrustedBlitzOrigin } from "@/lib/server/request-origin"

/** Uses Node.js because the run starts a local provider process. */
export const runtime = "nodejs"
/** Allows the background run up to ten minutes. */
export const maxDuration = 600

/** Starts a refresher run for a unit and returns its ID immediately. */
export async function POST(request: Request): Promise<Response> {
  if (!isTrustedBlitzOrigin(request))
    return Response.json({ error: "Open Blitz to write refresher cards" }, { status: 403 })
  const body = (await request.json().catch(() => null)) as { unitId?: unknown } | null
  if (typeof body?.unitId !== "string" || !/^[A-Za-z0-9]{1,64}$/.test(body.unitId))
    return Response.json({ error: "Choose a unit" }, { status: 400 })
  const unitId = body.unitId as Id<"units">
  try {
    const started = await serverConvexClient().mutation(api.refresh.start, { unitId })
    if (started.untaught)
      return Response.json({ error: "Learn this unit first, then refresh it." }, { status: 409 })
    const { deckId, alreadyRunning } = started
    if (!alreadyRunning) after(() => runRefreshDeck(unitId, deckId))
    return Response.json({ deckId, alreadyRunning })
  } catch {
    return Response.json({ error: "The cards could not be started. Try again." }, { status: 503 })
  }
}
