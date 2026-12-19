/**
 * Starts a failed local project recording again with its original request.
 * Like the parent `audio` POST, it returns as soon as the background job is
 * queued; the Listen page polls the list for progress.
 */

import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import {
  localConvexClient,
  retryProjectAudio,
} from "@/lib/server/project-audio"
import { isTrustedBlitzOrigin } from "@/lib/server/request-origin"

/** Local generation and project files require the Node runtime. */
export const runtime = "nodejs"

/**
 * Queues the failed recording again and returns it. Responds 404 when the
 * project or recording is gone, and 400 with a learner-facing reason when it
 * has not failed or another recording is still being made.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ projectId: string; audioId: string }> }
): Promise<Response> {
  if (!isTrustedBlitzOrigin(request))
    return Response.json(
      { error: "Audio request is not allowed" },
      { status: 403 }
    )
  try {
    const { projectId, audioId } = await context.params
    const client = localConvexClient()
    const project = await client.query(api.projects.getProject, {
      projectId: projectId as Id<"projects">,
    })
    const item = project
      ? await retryProjectAudio(projectId, project.title, client, audioId)
      : null
    if (!item)
      return Response.json(
        { error: "This recording no longer exists" },
        { status: 404 }
      )
    return Response.json({ item }, { status: 202 })
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "The recording could not start again",
      },
      { status: 400 }
    )
  }
}
