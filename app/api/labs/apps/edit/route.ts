/** Changes a lab's name and description, without an agent and without restarting it. */
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { serverConvexClient } from "@/lib/server/convex"
import { labFolderPath, writeLabDetails } from "@/lib/server/labs/app-folders"
import { isLabRecordId, labError, readLabRequest } from "@/lib/server/labs/request"

/** Uses Node.js because it writes the lab's `lab.json`. */
export const runtime = "nodejs"

/** Saves the name and description, unless an agent is working on the lab and could write over them. */
export async function POST(request: Request): Promise<Response> {
  const body = await readLabRequest(request)
  if (body instanceof Response) return body
  if (!isLabRecordId(body.labId)) return labError("Choose a lab", 400)
  if (typeof body.title !== "string" || !body.title.trim()) return labError("Give the lab a name", 400)
  if (typeof body.summary !== "string") return labError("The description could not be read", 400)
  const labId = body.labId as Id<"labs">
  try {
    const client = serverConvexClient()
    const lab = await client.query(api.labApps.get, { labId })
    if (!lab) return labError("This lab was deleted.", 404)
    if (lab.state.workingSince !== null) return labError("Blitz is working on this lab. Try again when it has finished.", 409)
    // The folder is the record of what a lab is called, so it is written before the page is told.
    const saved = await writeLabDetails(await labFolderPath(lab.projectId, lab.folder), {
      title: body.title,
      summary: body.summary,
    })
    if (!saved) return labError("Its folder is missing or has no lab.json.", 409)
    await client.mutation(api.labApps.describe, { labId, title: saved.title, summary: saved.summary })
    return Response.json({ saved: true })
  } catch (error) {
    console.error("A lab could not be renamed", error)
    return labError("The lab could not be saved. Try again.", 503)
  }
}
