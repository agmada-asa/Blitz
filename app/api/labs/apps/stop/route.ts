/** Stops a project's running labs, for when the project is about to be deleted. */
import type { Id } from "@/convex/_generated/dataModel"
import { serverConvexClient } from "@/lib/server/convex"
import { stopProjectLabs } from "@/lib/server/labs/app-remove"
import { isLabRecordId, labError, readLabRequest } from "@/lib/server/labs/request"

/** Uses Node.js because the labs are programs this server runs. */
export const runtime = "nodejs"

/** Stops the labs. One that is opened afterwards starts again. */
export async function POST(request: Request): Promise<Response> {
  const body = await readLabRequest(request)
  if (body instanceof Response) return body
  if (!isLabRecordId(body.projectId)) return labError("Choose a project", 400)
  try {
    await stopProjectLabs(serverConvexClient(), body.projectId as Id<"projects">)
    return Response.json({ stopped: true })
  } catch (error) {
    console.error("A project's labs could not be stopped", error)
    return labError("The labs could not be stopped.", 503)
  }
}
