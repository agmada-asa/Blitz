/**
 * Answers the local supervisor's liveness probe without rendering a page.
 *
 * The updater also reads `activeChatRuns` and holds a server restart until no
 * chat reply is streaming and no lab is being written (see
 * `electron/auto-update.mjs`). Labs share the chats' count because the updater
 * doing the waiting is the installed one, which may be older than this server.
 */

import { activeChatRunCount } from "@/lib/server/chat-run-registry"
import { activeLabRunCount } from "@/lib/server/labs/running"

/** Never cache the probe; a stale success would hide a stuck server. */
export const dynamic = "force-dynamic"

/** Returns a tiny success response with the number of chat replies and labs in progress. */
export function GET(): Response {
  return Response.json(
    { ok: true, activeChatRuns: activeChatRunCount() + activeLabRunCount() },
    { headers: { "Cache-Control": "no-store" } }
  )
}
