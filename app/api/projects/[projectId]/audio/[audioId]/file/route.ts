/**
 * Streams a local project recording with browser seeking support. A podcast that
 * is still being made is served as it was after `?through=<audio bytes>`, which
 * its item's `audioUrl` asks for: a complete, seekable file of that length.
 */

import { promises as fs } from "node:fs"

import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import {
  completedProjectAudio,
  localConvexClient,
  openProjectAudioThrough,
} from "@/lib/server/project-audio"

/** Local project files require the Node runtime. */
export const runtime = "nodejs"

/** Parses one standard byte range, rejecting requests outside the file. */
function requestedRange(
  value: string | null,
  size: number
): { start: number; end: number } | null {
  if (!value) return null
  const match = /^bytes=(\d+)-(\d*)$/.exec(value)
  if (!match) throw new Error("Unsupported audio range")
  const start = Number(match[1])
  const end = match[2] ? Number(match[2]) : size - 1
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start > end ||
    end >= size
  )
    throw new Error("Audio range is outside the file")
  return { start, end }
}

/**
 * Reads a bounded file range and closes its handle once, including on seek cancellation.
 * @param header Sent in place of the file's own first bytes.
 */
function fileRangeStream(
  handle: fs.FileHandle,
  start: number,
  end: number,
  header: Uint8Array = new Uint8Array()
): ReadableStream<Uint8Array> {
  let position = start
  let closed = false
  let closing: Promise<void> | undefined

  /** Closes the file at most once when playback ends or the browser abandons a range. */
  function closeFile(): Promise<void> {
    closed = true
    return (closing ??= handle.close())
  }

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (closed) return
      try {
        const remaining = end - position + 1
        if (remaining <= 0) {
          await closeFile()
          controller.close()
          return
        }
        if (position < header.length) {
          const bytes = header.slice(position, Math.min(header.length, end + 1))
          position += bytes.length
          controller.enqueue(bytes)
          return
        }
        const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, remaining))
        const { bytesRead } = await handle.read(
          buffer,
          0,
          buffer.length,
          position
        )
        if (closed) return
        if (!bytesRead) {
          await closeFile()
          controller.close()
          return
        }
        position += bytesRead
        controller.enqueue(buffer.subarray(0, bytesRead))
        if (position > end) {
          await closeFile()
          controller.close()
        }
      } catch (error) {
        if (closed) return
        controller.error(error)
        await closeFile()
      }
    },
    async cancel() {
      await closeFile()
    },
  })
}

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
    const { size } = recording
    const range = requestedRange(request.headers.get("range"), size)
    const start = range?.start ?? 0
    const end = range?.end ?? size - 1
    // Only a finished recording has a name to download it under.
    const filename = "filename" in recording ? recording.filename : undefined
    const download = query.has("download") && filename
    const stream = fileRangeStream(recording.file, start, end, recording.header)
    return new Response(stream, {
      status: range ? 206 : 200,
      headers: {
        "Content-Type": "audio/wav",
        "Content-Length": String(end - start + 1),
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, no-store",
        ...(range ? { "Content-Range": `bytes ${start}-${end}/${size}` } : {}),
        ...(download
          ? { "Content-Disposition": `attachment; filename="${filename}"` }
          : {}),
      },
    })
  } catch (error) {
    await opened?.close()
    const rangeError = error instanceof Error && error.message.includes("range")
    return Response.json(
      {
        error: error instanceof Error ? error.message : "Audio is unavailable",
      },
      { status: rangeError ? 416 : 400 }
    )
  }
}
