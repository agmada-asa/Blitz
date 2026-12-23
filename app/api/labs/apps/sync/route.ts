/** Brings a project's Labs page up to date with its folder, so labs made or deleted outside Blitz are noticed. */
import type { Id } from "@/convex/_generated/dataModel"
import { serverConvexClient } from "@/lib/server/convex"
import { endStrandedLabWork } from "@/lib/server/labs/app-build"
import { syncLabApps } from "@/lib/server/labs/app-folders"
import { isLabRecordId, labError, readLabRequest } from "@/lib/server/labs/request"

/** Uses Node.js because it reads the project's folder. */
export const runtime = "nodejs"

/** Reads the folder. The page shows what changed through Convex. */
export async function POST(request: Request): Promise<Response> {
  const body = await readLabRequest(request)
  if (body instanceof Response) return body
  if (!isLabRecordId(body.projectId)) return labError("Choose a project", 400)
  try {
    const client = serverConvexClient()
    const projectId = body.projectId as Id<"projects">
    await syncLabApps(client, projectId)
    await endStrandedLabWork(client, projectId)
    return Response.json({ synced: true })
  } catch (error) {
    console.error("A project's labs could not be read", error)
    return labError("The Labs folder could not be read.", 503)
  }
}
