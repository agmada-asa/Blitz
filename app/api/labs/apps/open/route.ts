/** Opens a lab: starts it if need be, and says where a page can show it. */
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { serverConvexClient } from "@/lib/server/convex"
import { labFolderPath, readLabManifest } from "@/lib/server/labs/app-folders"
import { openLabApp } from "@/lib/server/labs/app-server"
import { isLabRecordId, labError, readLabRequest } from "@/lib/server/labs/request"

/** Uses Node.js because it starts the lab's own server. */
export const runtime = "nodejs"

/** Returns the lab's port and key, or why it didn't start with the end of its output. */
export async function POST(request: Request): Promise<Response> {
  const body = await readLabRequest(request)
  if (body instanceof Response) return body
  if (!isLabRecordId(body.labId)) return labError("Choose a lab", 400)
  const client = serverConvexClient()
  const lab = await client.query(api.labApps.get, { labId: body.labId as Id<"labs"> })
  if (!lab) return labError("This lab was deleted.", 404)
  const folder = await labFolderPath(lab.projectId, lab.folder)
  const opened = await openLabApp(body.labId, folder, async () => (await readLabManifest(folder))?.start)
  // It may have been fixed since Blitz last tried it.
  if (!("error" in opened))
    await client
      .mutation(api.labApps.opened, { labId: body.labId as Id<"labs"> })
      .catch((error: unknown) => console.warn("A lab's error could not be cleared", error))
  return Response.json(opened, { status: "error" in opened ? 502 : 200 })
}
