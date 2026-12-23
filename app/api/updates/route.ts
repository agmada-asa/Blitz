/** Saves the Beta updates choice in Settings (`lib/server/update-settings.ts`). */

import { LearningApiError, readLearningJson } from "@/lib/server/learning-api"
import { isTrustedBlitzOrigin } from "@/lib/server/request-origin"
import { saveBetaUpdates } from "@/lib/server/update-settings"

/** Uses Node.js to write the Blitz home's configuration and signal the updater. */
export const runtime = "nodejs"

/**
 * Takes `{ beta: boolean }` and answers with what was saved. Another site's
 * page is refused with 403, and a Blitz without the choice answers 409.
 */
export async function POST(request: Request): Promise<Response> {
  if (!isTrustedBlitzOrigin(request))
    return Response.json({ error: "This change is not allowed" }, { status: 403 })
  try {
    const body = (await readLearningJson(request)) as { beta?: unknown } | null
    if (typeof body?.beta !== "boolean")
      return Response.json({ error: "Say whether Beta updates is on" }, { status: 400 })
    if (!(await saveBetaUpdates(body.beta)))
      return Response.json({ error: "This Blitz doesn't have Beta updates" }, { status: 409 })
    return Response.json({ beta: body.beta })
  } catch (error) {
    if (error instanceof LearningApiError)
      return Response.json({ error: error.message }, { status: error.status })
    return Response.json({ error: "The setting couldn't be saved" }, { status: 500 })
  }
}
