/** Checks shared by the routes that make and add `.blitz` files. */
import type { ShareChoice, ShareTarget } from "@/lib/share/contents"
import { SHARE_PARTS, type SharePart } from "@/lib/share/format"
import { isTrustedBlitzOrigin } from "../request-origin"
import { ShareArchiveError } from "./archive"
import { ShareError } from "./export"

/** Whether a value looks like the ID of something in Blitz: a Convex document, or a recording's UUID. */
export function isRecordId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9-]{1,64}$/.test(value)
}

/** Returns a JSON error response. */
export function shareFailure(error: string, status: number): Response {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } })
}

/** Turns away a request from another site. Nothing when it is Blitz's own. */
export function refuseOutsider(request: Request): Response | null {
  return isTrustedBlitzOrigin(request) ? null : shareFailure("Open Blitz to share.", 403)
}

/** Reads a request's JSON body, or an empty object when it has none. */
export async function readShareBody(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = await request.json().catch(() => null)
  return body && typeof body === "object" ? (body as Record<string, unknown>) : {}
}

/** Reads what is to be shared. Null when the request doesn't say. */
export function readShareTarget(body: Record<string, unknown>): ShareTarget | null {
  const { kind, projectId, id } = body
  if (kind !== "project" && kind !== "unit" && kind !== "paper" && kind !== "lab" && kind !== "recording") return null
  return isRecordId(projectId) && isRecordId(id) ? { kind, projectId, id } : null
}

/** Reads what was ticked. */
export function readShareChoice(body: Record<string, unknown>): ShareChoice {
  /** Keeps a list only when it is one. */
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
  return {
    unitIds: list(body.unitIds).filter(isRecordId),
    parts: list(body.parts).filter((part): part is SharePart => SHARE_PARTS.includes(part as SharePart)),
  }
}

/** Answers with why something couldn't be done: its own reason when there is one for the learner. */
export function shareProblem(error: unknown, fallback: string): Response {
  if (error instanceof ShareError || error instanceof ShareArchiveError) return shareFailure(error.message, 400)
  console.error(fallback, error)
  return shareFailure(fallback, 500)
}
