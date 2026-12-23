/** Deletes a lab: stops it and any work on it, and removes its folder with the learner's work in it. */
import type { Id } from "@/convex/_generated/dataModel"
import { serverConvexClient } from "@/lib/server/convex"
import { removeLab } from "@/lib/server/labs/app-remove"
import { isLabRecordId, labError, readLabRequest } from "@/lib/server/labs/request"

/** Uses Node.js because it deletes the lab's folder. */
export const runtime = "nodejs"

/** Deletes the lab, first stopping an agent that is working on it. */
export async function POST(request: Request): Promise<Response> {
  const body = await readLabRequest(request)
  if (body instanceof Response) return body
  if (!isLabRecordId(body.labId)) return labError("Choose a lab", 400)
  try {
    const removed = await removeLab(serverConvexClient(), body.labId as Id<"labs">)
    return removed === "busy"
      ? labError("Blitz couldn't stop the work on this lab. Try again in a moment.", 409)
      : Response.json({ removed: true })
  } catch (error) {
    console.error("A lab could not be deleted", error)
    return labError("The lab could not be deleted. Try again.", 503)
  }
}
