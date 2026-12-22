/** Starts another run on a lab: a change the learner asked for, a fix for an error, or a failed lab again. */
import { after } from "next/server"

import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { MAX_LAB_REQUEST_CHARACTERS } from "@/lib/labs/lab"
import { serverConvexClient } from "@/lib/server/convex"
import { newLabRunId, runLabBuild } from "@/lib/server/labs/build"
import { isLabRecordId, labError, readLabRequest } from "@/lib/server/labs/request"

/** Uses Node.js because the run starts a local provider process. */
export const runtime = "nodejs"
/** Allows a run with its repairs. */
export const maxDuration = 1800

/** Starts the run and returns at once. The lab in use stays as it is until the new version passes. */
export async function POST(request: Request): Promise<Response> {
  const body = await readLabRequest(request)
  if (body instanceof Response) return body
  const { labId, kind, request: wanted } = body
  if (!isLabRecordId(labId)) return labError("Choose a lab", 400)
  if (kind !== "create" && kind !== "change" && kind !== "fix") return labError("Choose what to do", 400)
  if (kind !== "create" && (typeof wanted !== "string" || !wanted.trim()))
    return labError("Say what should change", 400)
  const text = typeof wanted === "string" ? wanted.trim().slice(0, MAX_LAB_REQUEST_CHARACTERS) : undefined
  const id = labId as Id<"labs">
  const runId = newLabRunId()
  try {
    const { started } = await serverConvexClient().mutation(api.labs.startRun, {
      labId: id,
      runId,
      kind,
      ...(text ? { request: text } : {}),
    })
    if (!started) return labError("Blitz is already working on this lab.", 409)
    after(() => runLabBuild(id, runId))
    return Response.json({ started })
  } catch {
    return labError("That could not be started. Try again.", 503)
  }
}
