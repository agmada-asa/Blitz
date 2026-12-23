/**
 * Says what the computer running Blitz can do with speech, and sets it up when asked. `GET` returns a
 * `SpeechStatus`; `POST` starts the setup, which carries on in the background, and returns the same.
 */

import { isTrustedBlitzOrigin } from "@/lib/server/request-origin"
import { speechStatus, startSpeechSetup } from "@/lib/server/speech-setup"
import { canSpeak } from "@/lib/server/speech-support"

/** Setup starts processes and writes files, so it needs Node. */
export const runtime = "nodejs"
/** The answer depends on the computer it runs on and changes during setup, so it's never cached. */
export const dynamic = "force-dynamic"

/** Returns the current status, never stored by the browser. */
async function statusResponse(status = 200): Promise<Response> {
  return Response.json(await speechStatus(), {
    status,
    headers: { "Cache-Control": "no-store" },
  })
}

/** Reports what speech can do here and whether it's set up. */
export async function GET(): Promise<Response> {
  return statusResponse()
}

/** Starts the setup, or joins the one that's running. */
export async function POST(request: Request): Promise<Response> {
  if (!isTrustedBlitzOrigin(request))
    return Response.json(
      { error: "Speech requests must come from this Blitz app." },
      { status: 403 }
    )
  if (!canSpeak)
    return Response.json(
      { error: "Speech isn't available on this computer yet." },
      { status: 400 }
    )
  startSpeechSetup()
  return statusResponse(202)
}
