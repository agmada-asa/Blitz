/**
 * Deletes one failed research proposal (a web source search that could not
 * be prepared). It mirrors the retry route beside it; Convex refuses any
 * proposal that has not failed.
 */

import { serverConvexClient } from "@/lib/server/convex"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { LearningApiError, readLearningJson } from "@/lib/server/learning-api"
import { isTrustedBlitzOrigin } from "@/lib/server/request-origin"

/** Uses Node.js for the server-side Convex HTTP client. */
export const runtime = "nodejs"

/** Reads a bounded identifier from a delete request. */
function requiredId(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 200)
    throw new LearningApiError(`${label} is invalid`, 400)
  return value.trim()
}

/**
 * Deletes the failed proposal named by `projectId` and `requestId`. One that
 * is already gone counts as deleted. A proposal that has not failed is
 * refused with 409, since it is still running or holds a ready result.
 * Requests from another site's page are refused with 403.
 */
export async function POST(request: Request): Promise<Response> {
  if (!isTrustedBlitzOrigin(request))
    return Response.json(
      { error: "Research request is not allowed" },
      { status: 403 }
    )
  try {
    const body = await readLearningJson(request)
    if (!body || typeof body !== "object")
      throw new LearningApiError("Delete request is invalid", 400)
    const input = body as Record<string, unknown>
    const result = await serverConvexClient(
      () => new LearningApiError("Research service is unavailable", 503)
    ).mutation(api.research.remove, {
      projectId: requiredId(input.projectId, "Project ID") as Id<"projects">,
      requestId: requiredId(input.requestId, "Request ID"),
    })
    return Response.json(result)
  } catch (error) {
    if (error instanceof LearningApiError)
      return Response.json({ error: error.message }, { status: error.status })
    // Convex prefixes thrown messages with request details; keep the known reason.
    if (
      error instanceof Error &&
      error.message.includes("Only a failed search can be deleted")
    )
      return Response.json(
        { error: "Only a failed search can be deleted." },
        { status: 409 }
      )
    return Response.json(
      { error: "Research service is unavailable" },
      { status: 503 }
    )
  }
}
