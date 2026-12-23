/**
 * Says whether the lifelike voices are on the computer running Blitz, and downloads them when asked.
 * `GET` returns a `LifelikeStatus`; `POST` starts the download, which carries on in the background, and
 * returns the same.
 */

import { downloadLifelike, lifelikeStatus } from "@/lib/server/lifelike-voices"
import { isTrustedBlitzOrigin } from "@/lib/server/request-origin"
import { canSpeakLifelike } from "@/lib/server/speech-support"

/** The download starts a process and writes files, so it needs Node. */
export const runtime = "nodejs"
/** The answer depends on the computer it runs on and changes during a download, so it's never cached. */
export const dynamic = "force-dynamic"

/** Returns the current status, never stored by the browser. */
function statusResponse(status = 200): Response {
  return Response.json(lifelikeStatus(), { status, headers: { "Cache-Control": "no-store" } })
}

/** Reports whether the voices are here, or on their way. */
export function GET(): Response {
  return statusResponse()
}

/** Starts the download, or joins the one that's running. */
export function POST(request: Request): Response {
  if (!isTrustedBlitzOrigin(request))
    return Response.json(
      { error: "Speech requests must come from this Blitz app." },
      { status: 403 }
    )
  if (!canSpeakLifelike)
    return Response.json(
      { error: "These voices need an Apple silicon Mac." },
      { status: 400 }
    )
  void downloadLifelike().catch(() => undefined)
  return statusResponse(202)
}
