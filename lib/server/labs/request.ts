/** Checks shared by the lab routes: where a request came from and the shape of its body. */
import { isTrustedBlitzOrigin } from "../request-origin.ts"

/** Whether a value looks like a Convex document ID. */
export function isLabRecordId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9]{1,64}$/.test(value)
}

/** Returns a JSON error response. */
export function labError(error: string, status: number): Response {
  return Response.json({ error }, { status })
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
