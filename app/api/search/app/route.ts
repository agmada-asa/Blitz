/**
 * Gives search what it needs from the server besides the learner's material:
 * the guide's sections, and which settings this copy of Blitz has.
 */

import { guideSections } from "@/lib/guide-sections"
import type { GuideSection } from "@/lib/search-entries"
import { guideBody, readBlitzGuide } from "@/lib/server/blitz-guide"
import { canSpeak, canSpeakLifelike } from "@/lib/server/speech-support"
import { readBetaUpdates } from "@/lib/server/update-settings"
import { readUpdateStatus } from "@/lib/server/update-status"
import type { UpdateStatus } from "@/lib/update-status"

/** The guide and the updater's files are read with Node, afresh each time. */
export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** What search is told about this copy of Blitz. */
export type SearchApp = {
  guide: GuideSection[]
  /** Whether it can speak at all, and in the lifelike voices. */
  speech: { speaks: boolean; lifelike: boolean }
  /** What the updater is doing, on a Blitz that updates itself. */
  updates?: UpdateStatus
  /** The Beta updates choice, where there is one. */
  beta?: boolean
}

/** Returns the guide and the settings there are here. */
export async function GET(): Promise<Response> {
  const [guide, updates, beta] = await Promise.all([readBlitzGuide(), readUpdateStatus(), readBetaUpdates()])
  const app: SearchApp = {
    guide: guide ? guideSections(guideBody(guide)) : [],
    speech: { speaks: canSpeak, lifelike: canSpeakLifelike },
    updates,
    beta,
  }
  return Response.json(app, { headers: { "Cache-Control": "private, no-store" } })
}
