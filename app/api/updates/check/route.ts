/** Asks the updater to check for updates now, for Settings (`lib/server/update-status.ts`). */

import { LearningApiError, readLearningJson } from "@/lib/server/learning-api"
import { isTrustedBlitzOrigin } from "@/lib/server/request-origin"
import { askForUpdate } from "@/lib/server/update-status"

/** Uses Node.js to signal the updater's process. */
export const runtime = "nodejs"

/**
 * Takes `{ retry: boolean }`, where `retry` tries a failed version again, and
 * answers `{ requestedAt }` once the updater has been asked. The check's
 * progress and result are in `GET /api/updates`. Another site's page is refused
 * with 403, and a Blitz whose updater can't be asked answers 409.
 */
export async function POST(request: Request): Promise<Response> {
  if (!isTrustedBlitzOrigin(request))
    return Response.json({ error: "This change is not allowed" }, { status: 403 })
  try {
    const body = (await readLearningJson(request)) as { retry?: unknown } | null
    const requestedAt = await askForUpdate(body?.retry === true)
    return requestedAt
      ? Response.json({ requestedAt })
      : Response.json({ error: "This Blitz can't check for updates now" }, { status: 409 })
  } catch (error) {
    if (error instanceof LearningApiError)
      return Response.json({ error: error.message }, { status: error.status })
    return Response.json({ error: "Couldn't check for updates" }, { status: 500 })
  }
}
