/** Makes a `.blitz` file of what was ticked in the share dialog. */
import { serverConvexClient } from "@/lib/server/convex"
import { makeShare } from "@/lib/server/share/export"
import {
  readShareBody,
  readShareChoice,
  readShareTarget,
  refuseOutsider,
  shareFailure,
  shareProblem,
} from "@/lib/server/share/request"

/** Uses Node.js because the file is written to disk. */
export const runtime = "nodejs"

/** Writes the file and returns the token it is fetched with. */
export async function POST(request: Request): Promise<Response> {
  const refused = refuseOutsider(request)
  if (refused) return refused
  const body = await readShareBody(request)
  const target = readShareTarget(body)
  if (!target) return shareFailure("Choose something to share.", 400)
  try {
    return Response.json(await makeShare(serverConvexClient(), target, readShareChoice(body)))
  } catch (error) {
    return shareProblem(error, "Blitz couldn't make the file. Try again.")
  }
}
