/**
 * Streams a local project recording with browser seeking support. A podcast that
 * is still being made is served as it was after `?through=<audio bytes>`, which
 * its item's `audioUrl` asks for: a complete, seekable file of that length.
 */

import { promises as fs } from "node:fs"

import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { fileResponse } from "@/lib/server/file-response"
import {
  completedProjectAudio,
  localConvexClient,
  openProjectAudioThrough,
} from "@/lib/server/project-audio"

/** Local project files require the Node runtime. */
export const runtime = "nodejs"

/** Opens a finished recording, which is served as it is on disk. */
async function openCompletedAudio(projectId: string, audioId: string) {
  const recording = await completedProjectAudio(projectId, audioId)
  if (!recording) return null
  const file = await fs.open(recording.path, "r")
  return {
    file,
    header: undefined,
    size: (await file.stat()).size,
    filename: `${recording.item.kind}-${audioId}.wav`,
  }
}

/** Serves a finished recording, or what has been made of one, belonging to an existing project. */
export async function GET(
  request: Request,
  context: { params: Promise<{ projectId: string; audioId: string }> }
): Promise<Response> {
  let opened: fs.FileHandle | undefined
  try {
    const { projectId, audioId } = await context.params
    const project = await localConvexClient().query(api.projects.getProject, {
      projectId: projectId as Id<"projects">,
    })
    if (!project)
      return Response.json({ error: "Project not found" }, { status: 404 })
    const query = new URL(request.url).searchParams
    const through = query.get("through")
    const recording =
      through === null
        ? await openCompletedAudio(projectId, audioId)
        : await openProjectAudioThrough(
            projectId,
            audioId,
            Number(through),
            Number(query.get("retry") ?? 0)
          )
    if (!recording)
      return Response.json({ error: "Audio is not ready" }, { status: 404 })
    opened = recording.file
    // Only a finished recording has a name to download it under.
    const filename = "filename" in recording ? recording.filename : undefined
    const download = query.has("download") && filename
    return await fileResponse(
      request,
      { handle: recording.file, size: recording.size, header: recording.header },
      {
        "Content-Type": "audio/wav",
        "Cache-Control": "private, no-store",
        ...(download
          ? { "Content-Disposition": `attachment; filename="${filename}"` }
          : {}),
      }
    )
  } catch (error) {
    await opened?.close()
    return Response.json(
      {
        error: error instanceof Error ? error.message : "Audio is unavailable",
      },
      { status: 400 }
    )
  }
}
