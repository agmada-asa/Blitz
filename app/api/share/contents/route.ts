/** Lists what a project, unit, paper, lab or recording has to share, for the share dialog. */
import { serverConvexClient } from "@/lib/server/convex"
import { shareContents } from "@/lib/server/share/export"
import { readShareBody, readShareTarget, refuseOutsider, shareFailure, shareProblem } from "@/lib/server/share/request"

/** Uses Node.js because labs and recordings are in the project's folder. */
export const runtime = "nodejs"

/** Returns the contents with roughly how much each adds to the file. */
export async function POST(request: Request): Promise<Response> {
  const refused = refuseOutsider(request)
  if (refused) return refused
  const target = readShareTarget(await readShareBody(request))
  if (!target) return shareFailure("Choose something to share.", 400)
  try {
    return Response.json(await shareContents(serverConvexClient(), target))
  } catch (error) {
    return shareProblem(error, "Blitz couldn't read what there is to share. Try again.")
  }
}
