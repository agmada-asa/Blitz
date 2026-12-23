/**
 * Creates a lab from a learner's request. The route returns at once with the
 * lab's ID; the agent writes it after the response, and screens follow the run
 * through Convex.
 */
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

/** Starts a lab for a project, or for one of its units. */
export async function POST(request: Request): Promise<Response> {
  const body = await readLabRequest(request)
  if (body instanceof Response) return body
  const { projectId, unitId, request: wanted } = body
  if (!isLabRecordId(projectId) || (unitId !== undefined && !isLabRecordId(unitId)))
    return labError("Choose a project", 400)
  if (typeof wanted !== "string" || !wanted.trim()) return labError("Say what the lab should do", 400)
  if (wanted.trim().length > MAX_LAB_REQUEST_CHARACTERS) return labError("That request is too long. Shorten it.", 400)
  const runId = newLabRunId()
  try {
    const labId = await serverConvexClient().mutation(api.labs.create, {
      projectId: projectId as Id<"projects">,
      ...(unitId ? { unitId: unitId as Id<"units"> } : {}),
      request: wanted,
      runId,
    })
    after(() => runLabBuild(labId, runId))
    return Response.json({ labId })
  } catch {
    return labError("The lab could not be started. Try again.", 503)
  }
}
