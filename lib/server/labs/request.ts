/** Checks shared by the lab routes: where a request came from and the shape of its body. */
import type { Id } from "../../../convex/_generated/dataModel.js"
import { isTrustedBlitzOrigin } from "../request-origin.ts"
import { parseAttachedProjects, parseInlineAttachments } from "../workspace-chat.ts"
import type { LabAttached } from "./app-build.ts"

/** Most files that can go with one request for a lab. */
const MAX_LAB_FILES = 20

/** Whether a value looks like a Convex document ID. */
export function isLabRecordId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9]{1,64}$/.test(value)
}

/** Returns a JSON error response. */
export function labError(error: string, status: number): Response {
  return Response.json({ error }, { status })
}

/**
 * Reads what was attached to a request for a lab, in the shape the chat's composer sends.
 * @param projectId The lab's own project, which the agent has anyway, so it is left out.
 * @returns The files and other projects, or nothing when there are none.
 * @throws When something can't be attached, with a reason for the learner.
 */
export function readLabAttached(body: Record<string, unknown>, projectId: Id<"projects">): LabAttached | undefined {
  const projectIds = parseAttachedProjects(body.projectIds ?? []).filter((id) => id !== projectId)
  const files = parseInlineAttachments(body.attachments ?? []).map(({ documentId, label, mimeType }) => {
    // Only saved files outlast the request, so a lab that has to be tried again still has them.
    if (!documentId) throw new Error("Only saved files can be attached")
    return { documentId, label, ...(mimeType ? { mimeType } : {}) }
  })
  if (files.length > MAX_LAB_FILES) throw new Error(`Attach at most ${MAX_LAB_FILES} files`)
  return projectIds.length || files.length ? { projectIds, files } : undefined
}

/**
 * Decides where more work on a lab is done, and what goes with it.
 *
 * It carries on in the lab's chat, except that a chat keeps its model, so one
 * whose model is gone would only fail again and a new chat takes its place.
 * What was attached is sent again to make the lab again even in the same
 * chat, which recalls only its newest few files if it has to start over.
 */
export function labWorkContext(
  lab: {
    state: { chatId: Id<"workspaceChats"> | null; modelGone: boolean }
    attached: LabAttached | null
  },
  kind: "change" | "fix" | "create"
): { chatId?: Id<"workspaceChats">; attached?: LabAttached } {
  return {
    ...(lab.state.chatId && !lab.state.modelGone ? { chatId: lab.state.chatId } : {}),
    ...(kind === "create" && lab.attached ? { attached: lab.attached } : {}),
  }
}

/**
 * Reads a lab request's body.
 * @returns The body, or the response to send when it didn't come from Blitz or isn't an object.
 */
export async function readLabRequest(request: Request): Promise<Record<string, unknown> | Response> {
  if (!isTrustedBlitzOrigin(request)) return labError("Open Blitz to use labs", 403)
  const body: unknown = await request.json().catch(() => null)
  return body && typeof body === "object" ? (body as Record<string, unknown>) : labError("The request was empty", 400)
}
