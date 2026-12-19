/**
 * Deletes one local project recording. Listing and starting recordings live on
 * the parent `audio` route; trying a failed one again lives on `retry`.
 */

import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import {
  deleteProjectAudio,
  localConvexClient,
} from "@/lib/server/project-audio"
import { isTrustedBlitzOrigin } from "@/lib/server/request-origin"

/** Local project files require the Node runtime. */
export const runtime = "nodejs"

/**
 * Removes a finished or failed recording and its files. Responds 404 when the
 * project or recording is gone, and 400 with a learner-facing reason when the
 * recording is still being made.
 */
export async function DELETE(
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
    const project = await localConvexClient().query(api.projects.getProject, {
      projectId: projectId as Id<"projects">,
    })
    if (!project || !(await deleteProjectAudio(projectId, audioId)))
      return Response.json(
        { error: "This recording no longer exists" },
        { status: 404 }
      )
    return new Response(null, { status: 204 })
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "The recording could not be deleted",
      },
      { status: 400 }
    )
  }
}
