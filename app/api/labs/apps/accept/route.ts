/** Records that the learner has agreed to run a lab that came in a `.blitz` file. */
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { serverConvexClient } from "@/lib/server/convex"
import { labFolderPath, syncLabApps } from "@/lib/server/labs/app-folders"
import { acceptSharedLab } from "@/lib/server/labs/app-shared"
import { isLabRecordId, labError, readLabRequest } from "@/lib/server/labs/request"

/** Uses Node.js because it writes to the lab's folder. */
export const runtime = "nodejs"

/** Marks the lab as agreed to. Its page then opens it. */
export async function POST(request: Request): Promise<Response> {
  const body = await readLabRequest(request)
  if (body instanceof Response) return body
  if (!isLabRecordId(body.labId)) return labError("Choose a lab", 400)
  try {
    const client = serverConvexClient()
    const lab = await client.query(api.labApps.get, { labId: body.labId as Id<"labs"> })
    if (!lab) return labError("This lab was deleted.", 404)
    await acceptSharedLab(await labFolderPath(lab.projectId, lab.folder))
    await syncLabApps(client, lab.projectId)
    return Response.json({ accepted: true })
  } catch (error) {
    console.error("A shared lab could not be agreed to", error)
    return labError("Blitz couldn't save that. Try again.", 503)
  }
}
