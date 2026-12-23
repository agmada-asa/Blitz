/** Deletes an app lab: stops it, and removes its folder with the learner's work in it. */
import { rm } from "node:fs/promises"

import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { serverConvexClient } from "@/lib/server/convex"
import { labFolderPath } from "@/lib/server/labs/app-folders"
import { withLabStopped } from "@/lib/server/labs/app-server"
import { isLabRecordId, labError, readLabRequest } from "@/lib/server/labs/request"

/** Uses Node.js because it deletes the lab's folder. */
export const runtime = "nodejs"

/** Deletes the lab. One an agent is working on has to be stopped first, or it would come back. */
export async function POST(request: Request): Promise<Response> {
  const body = await readLabRequest(request)
  if (body instanceof Response) return body
  if (!isLabRecordId(body.labId)) return labError("Choose a lab", 400)
  const labId = body.labId as Id<"labs">
  const client = serverConvexClient()
  const lab = await client.query(api.labApps.get, { labId })
  if (!lab) return Response.json({ removed: true })
  const claimed = await client.mutation(api.labApps.claim, { labId })
  if (claimed === "gone") return Response.json({ removed: true })
  if (claimed === "busy") return labError("Blitz is working on this lab. Pause it in its chat first.", 409)
  try {
    const folder = await labFolderPath(lab.projectId, lab.folder)
    await withLabStopped(labId, () => rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }))
    await client.mutation(api.labs.remove, { labId })
    return Response.json({ removed: true })
  } catch (error) {
    console.error("A lab could not be deleted", error)
    await client.mutation(api.labApps.setWork, { labId }).catch(() => undefined)
    return labError("The lab could not be deleted. Try again.", 503)
  }
}
