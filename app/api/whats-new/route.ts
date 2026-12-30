/** Says which released version of Blitz is running, for the What's new tour (`components/whats-new.tsx`). */

import { readReleaseVersion } from "@/lib/server/release-version"

/** Uses Node.js to read the release's files. */
export const runtime = "nodejs"

/** A build can get its version after it was installed, so never cache it. */
export const dynamic = "force-dynamic"

/** Returns `{ version }`, which is null for a Blitz that isn't a released version. */
export async function GET(): Promise<Response> {
  return Response.json(
    { version: (await readReleaseVersion()) ?? null },
    { headers: { "Cache-Control": "no-store" } }
  )
}
