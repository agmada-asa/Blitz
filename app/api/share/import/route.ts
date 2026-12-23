/** Opens a `.blitz` file: keeps a copy and says what is in it. Nothing is added yet. */
import { stageShare } from "@/lib/server/share/import"
import { refuseOutsider, shareFailure, shareProblem } from "@/lib/server/share/request"

/** Uses Node.js because the file is kept on disk. */
export const runtime = "nodejs"

/** Takes the file as the body. Returns its manifest, or `problem` when it can't be added. */
export async function POST(request: Request): Promise<Response> {
  const refused = refuseOutsider(request)
  if (refused) return refused
  if (!request.body) return shareFailure("Choose a file.", 400)
  try {
    const staged = await stageShare(request.body)
    return typeof staged === "string" ? Response.json({ problem: staged }, { status: 422 }) : Response.json(staged)
  } catch (error) {
    return shareProblem(error, "Blitz couldn't read this file. Try again.")
  }
}
