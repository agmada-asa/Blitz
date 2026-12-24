/**
 * Turns one open local file into an HTTP response: whole, a single byte range
 * (206 or 416), or 304 when the browser's copy is still current. Every route
 * that serves a stored file shares it, after its own access check.
 */
import type { FileHandle } from "node:fs/promises"

/** Bytes read from disk for each chunk sent. */
const CHUNK_BYTES = 64 * 1024

/** An inclusive span of a file's bytes. */
type ByteRange = { start: number; end: number }

/**
 * Parses a `Range` header holding one byte range, including `bytes=500-` and the
 * suffix form `bytes=-500`.
 *
 * @returns The span, clipped to the file; `"unsatisfiable"` when it starts past
 * the end; or null when there is no usable single range and the whole file
 * should be sent (no header, another unit, several ranges or malformed).
 */
export function parseByteRange(
  value: string | null,
  size: number
): ByteRange | "unsatisfiable" | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(value?.trim() ?? "")
  if (!match) return null
  const [, first, last] = match
  if (!first) {
    if (!last) return null
    const length = Number(last)
    if (!length || !size) return "unsatisfiable"
    return { start: Math.max(0, size - length), end: size - 1 }
  }
  const start = Number(first)
  if (last && Number(last) < start) return null
  if (start >= size) return "unsatisfiable"
  return { start, end: last ? Math.min(Number(last), size - 1) : size - 1 }
}

/** A strong validator that changes whenever the file on disk is rewritten or replaced. */
export function fileEtag(info: { size: number; mtimeMs: number }): string {
  return `"${info.size.toString(36)}-${Math.floor(info.mtimeMs * 1000).toString(36)}"`
}

/** Whether an `If-None-Match` header names this validator, ignoring weakness. */
function matchesEtag(header: string | null, etag: string): boolean {
  return Boolean(
    header
      ?.split(",")
      .map((value) => value.trim().replace(/^W\//, ""))
      .some((value) => value === "*" || value === etag)
  )
}

/**
 * Reads a bounded file range and closes its handle once, including when the
 * browser abandons it.
 *
 * @param header Sent in place of the file's own first bytes.
 */
function fileRangeStream(
  handle: FileHandle,
  start: number,
  end: number,
  header: Uint8Array = new Uint8Array()
): ReadableStream<Uint8Array> {
  let position = start
  let closed = false
  let closing: Promise<void> | undefined

  /** Closes the file at most once. */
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
        const buffer = Buffer.allocUnsafe(Math.min(CHUNK_BYTES, remaining))
        const { bytesRead } = await handle.read(
          buffer,
          0,
          buffer.length,
          position
        )
        if (closed) return
        // A file cut short under us must fail, not look complete.
        if (!bytesRead) throw new Error("File changed while it was being sent")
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

/**
 * Answers a GET for an open file and takes ownership of its handle, which is
 * closed once the body ends or when no body is sent.
 *
 * Callers must have checked access first: a 304 lets the browser show its copy.
 *
 * @param file.etag Enables revalidation and `If-Range`; omit for content that is never cached.
 * @param file.header Sent in place of the file's own first bytes.
 * @param headers Sent with every response, such as content type and cache policy.
 */
export async function fileResponse(
  request: Request,
  file: {
    handle: FileHandle
    size: number
    etag?: string
    header?: Uint8Array
  },
  headers: Record<string, string>
): Promise<Response> {
  const { handle, size, etag } = file
  const sent = new Headers(headers)
  sent.set("accept-ranges", "bytes")
  if (etag) sent.set("etag", etag)

  if (etag && matchesEtag(request.headers.get("if-none-match"), etag)) {
    await handle.close()
    return new Response(null, { status: 304, headers: sent })
  }

  // A range of an older copy must not be spliced onto this file.
  const ifRange = request.headers.get("if-range")
  const range =
    ifRange && ifRange !== etag
      ? null
      : parseByteRange(request.headers.get("range"), size)
  if (range === "unsatisfiable") {
    await handle.close()
    sent.set("content-range", `bytes */${size}`)
    // The body is this error, not the file it describes.
    sent.delete("content-disposition")
    sent.set("content-type", "text/plain; charset=utf-8")
    return new Response("Requested range is outside the file", {
      status: 416,
      headers: sent,
    })
  }

  const start = range?.start ?? 0
  const end = range?.end ?? size - 1
  sent.set("content-length", String(end - start + 1))
  if (range) {
    sent.set("content-range", `bytes ${start}-${end}/${size}`)
    // Next compresses text responses, which would corrupt a partial one.
    sent.set(
      "cache-control",
      [sent.get("cache-control"), "no-transform"].filter(Boolean).join(", ")
    )
  }
  if (request.method === "HEAD") {
    await handle.close()
    return new Response(null, { status: range ? 206 : 200, headers: sent })
  }
  return new Response(fileRangeStream(handle, start, end, file.header), {
    status: range ? 206 : 200,
    headers: sent,
  })
}
