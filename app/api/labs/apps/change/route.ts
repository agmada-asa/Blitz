/**
 * Has an agent change a lab, fix one that won't start, or make one again
 * whose first attempt stopped. It carries on in the chat that made the lab.
 */
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { labChangeMessage, labFixMessage, labRequestMessage, MAX_LAB_REQUEST_CHARACTERS } from "@/lib/labs/app"
import { serverConvexClient } from "@/lib/server/convex"
import { startLabWork } from "@/lib/server/labs/app-build"
import { isLabRecordId, labError, readLabRequest } from "@/lib/server/labs/request"

/** Uses Node.js to match the chat route it calls. */
export const runtime = "nodejs"

/** Starts the work, unless some is already under way. */
export async function POST(request: Request): Promise<Response> {
  const body = await readLabRequest(request)
  if (body instanceof Response) return body
  const { labId, kind, request: wanted } = body
  if (!isLabRecordId(labId)) return labError("Choose a lab", 400)
  if (kind !== "change" && kind !== "fix" && kind !== "create") return labError("Choose what to do", 400)
  const text = typeof wanted === "string" ? wanted.trim() : ""
  if (kind === "change" && !text) return labError("Say what to change", 400)
  if (kind === "change" && text.length > MAX_LAB_REQUEST_CHARACTERS)
    return labError("That request is too long. Shorten it.", 400)
  const client = serverConvexClient()
  const lab = await client.query(api.labApps.get, { labId: labId as Id<"labs"> })
  if (!lab) return labError("This lab was deleted.", 404)
  const claimed = await client.mutation(api.labApps.claim, { labId: labId as Id<"labs"> })
  if (claimed === "gone") return labError("This lab was deleted.", 404)
  if (claimed === "busy") return labError("Blitz is already working on this lab.", 409)
  const title = lab.title ?? lab.folder
  const message =
    kind === "change"
      ? labChangeMessage(text, title, lab.folder)
      : kind === "fix"
        ? labFixMessage(title, lab.folder, text)
        : labRequestMessage(lab.request, lab.folder, lab.unitTitle ?? undefined)
  const started = await startLabWork(client, {
    labId: labId as Id<"labs">,
    projectId: lab.projectId,
    message,
    // A chat that got as far as starting has what was attached; a new one needs it again.
    ...(lab.state.chatId
      ? { chatId: lab.state.chatId }
      : kind === "create" && lab.attached
        ? { attached: lab.attached }
        : {}),
  })
  return started.error ? labError(started.error, 503) : Response.json({ started: true })
}
