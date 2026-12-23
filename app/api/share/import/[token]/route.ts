/** Shows, adds or lets go of a `.blitz` file that was opened. */
import type { Id } from "@/convex/_generated/dataModel"
import { serverConvexClient } from "@/lib/server/convex"
import { addShare, dropShare, stagedShare } from "@/lib/server/share/import"
import { isRecordId, readShareBody, refuseOutsider, shareFailure, shareProblem } from "@/lib/server/share/request"

/** Uses Node.js because the file is on disk. */
export const runtime = "nodejs"

/** The token names the opened file. */
type Context = { params: Promise<{ token: string }> }

/** Returns what is in the file again, for one the Mac app opened. */
export async function GET(request: Request, context: Context): Promise<Response> {
  const refused = refuseOutsider(request)
  if (refused) return refused
  const staged = await stagedShare((await context.params).token)
  return staged ? Response.json(staged) : shareFailure("This file isn't here any more. Open it again.", 404)
}

/** Adds everything in the file to `projectId`, or to a new project when that is null. */
export async function POST(request: Request, context: Context): Promise<Response> {
  const refused = refuseOutsider(request)
  if (refused) return refused
  const { projectId } = await readShareBody(request)
  if (projectId !== null && !isRecordId(projectId)) return shareFailure("Choose where to add it.", 400)
  try {
    const { token } = await context.params
    return Response.json(await addShare(serverConvexClient(), token, projectId as Id<"projects"> | null))
  } catch (error) {
    return shareProblem(error, "Blitz couldn't add this. Nothing was changed. Try again.")
  }
}

/** Deletes the copy, when the learner decides against it. */
export async function DELETE(request: Request, context: Context): Promise<Response> {
  const refused = refuseOutsider(request)
  if (refused) return refused
  await dropShare((await context.params).token)
  return new Response(null, { status: 204 })
}
