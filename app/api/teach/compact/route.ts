/**
 * Compact now: summarises a Teach session's model context on the learner's
 * request, from the context sheet in the Teach header. Blitz also compacts by
 * itself once the context passes its threshold; this is the same operation,
 * sooner (`lib/server/teach-compaction.ts`).
 */

import type { Id } from "@/convex/_generated/dataModel"
import { serverConvexClient } from "@/lib/server/convex"
import { isTrustedBlitzOrigin } from "@/lib/server/request-origin"
import { compactTeachSession } from "@/lib/server/teach-compaction"

/** Uses Node.js because compaction resumes the local provider process. */
export const runtime = "nodejs"
/** Compaction can take a few minutes on a long session. */
export const maxDuration = 300

/** The reasons a session can't be held for compacting, as `beginCompaction` words them. */
const REFUSAL =
  /Wait for the reply to finish, then compact\.|Blitz is already compacting this session\.|This session can't be compacted\.|Teach session not found/

/**
 * Compacts one Teach session now.
 *
 * @returns `{ compacted }`, or an error the Teach screen shows as is.
 */
export async function POST(request: Request): Promise<Response> {
  if (!isTrustedBlitzOrigin(request))
    return Response.json({ error: "Open Blitz to compact a session" }, { status: 403 })
  const body = (await request.json().catch(() => null)) as { chatId?: unknown } | null
  const chatId = body?.chatId
  if (typeof chatId !== "string" || !/^[A-Za-z0-9_-]{1,200}$/.test(chatId))
    return Response.json({ error: "Teach session is required" }, { status: 400 })
  try {
    const client = serverConvexClient(() => new Error("Blitz data is unavailable"))
    if (await compactTeachSession(client, chatId as Id<"workspaceChats">, "manual"))
      return Response.json({ compacted: true })
  } catch (error) {
    // Convex errors carry the mutation's learner-facing reason after "Uncaught Error: ".
    const refusal = REFUSAL.exec(error instanceof Error ? error.message : "")?.[0]
    if (refusal) return Response.json({ error: refusal }, { status: 409 })
    console.warn("Teach could not compact a session", {
      message: error instanceof Error ? error.message : "Unknown error",
    })
  }
  return Response.json(
    { error: "The session couldn't be compacted. Try again, or keep going: Blitz compacts it when it gets full." },
    { status: 502 }
  )
}
