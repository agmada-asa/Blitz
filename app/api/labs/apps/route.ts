/**
 * Makes an app lab from the Labs page: picks its folder, then has an agent
 * build it in a chat of its own. Returns once that chat has started; screens
 * follow the rest through Convex.
 */
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { labFolderName, labRequestMessage } from "@/lib/labs/app"
import { MAX_LAB_REQUEST_CHARACTERS } from "@/lib/labs/lab"
import { serverConvexClient } from "@/lib/server/convex"
import { startLabWork } from "@/lib/server/labs/app-build"
import { labFolderNames } from "@/lib/server/labs/app-folders"
import { isLabRecordId, labError, readLabRequest } from "@/lib/server/labs/request"

/** Uses Node.js because it reads the project's folder. */
export const runtime = "nodejs"

/** Starts a lab for a project, or for one of its units. */
export async function POST(request: Request): Promise<Response> {
  const body = await readLabRequest(request)
  if (body instanceof Response) return body
  const { projectId, unitId, request: wanted } = body
  if (!isLabRecordId(projectId) || (unitId !== undefined && !isLabRecordId(unitId)))
    return labError("Choose a project", 400)
  if (typeof wanted !== "string" || !wanted.trim()) return labError("Say what the lab should do", 400)
  if (wanted.trim().length > MAX_LAB_REQUEST_CHARACTERS) return labError("That request is too long. Shorten it.", 400)
  const client = serverConvexClient()
  const project = projectId as Id<"projects">
  try {
    // A lab still being made has no folder yet, so its name is taken from the list too.
    const listed = await client.query(api.labs.list, { projectId: project })
    const taken = [...((await labFolderNames(projectId)) ?? []), ...(listed?.labs.flatMap((lab) => lab.folder ?? []) ?? [])]
    const folder = labFolderName(wanted, taken)
    const { labId, unitTitle } = await client.mutation(api.labApps.create, {
      projectId: project,
      ...(unitId ? { unitId: unitId as Id<"units"> } : {}),
      request: wanted,
      folder,
    })
    const started = await startLabWork(client, {
      labId,
      projectId: project,
      message: labRequestMessage(wanted, folder, unitTitle ?? undefined),
    })
    if ("error" in started) {
      await client.mutation(api.labs.remove, { labId })
      return labError(started.error, 503)
    }
    return Response.json({ labId, chatId: started.chatId })
  } catch (error) {
    console.error("A lab could not be started", error)
    return labError("The lab could not be started. Try again.", 503)
  }
}
