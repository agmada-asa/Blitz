/**
 * Reads which single span of a file a request asks for, so the source route can
 * send part of a PDF. Anything it cannot honour exactly means the whole file.
 */

/** An inclusive span of a file's bytes. */
export type ByteRange = { start: number; end: number }

/** A validator that changes whenever the file on disk is rewritten or replaced. */
export function fileEtag(info: { size: number; mtimeMs: number }): string {
  return `"${info.size.toString(36)}-${Math.floor(info.mtimeMs * 1000).toString(36)}"`
}

/**
 * Parses the `Range` and `If-Range` headers: one range, including `bytes=500-`
 * and the suffix form `bytes=-500`.
 *
 * @returns The span, clipped to the file; `"unsatisfiable"` when it holds none of
 * the file's bytes; or null when the whole file should be sent (no header,
 * another unit, several ranges, malformed, or `If-Range` naming another copy).
 */
export function requestedRange(
  headers: Headers,
  { size, etag }: { size: number; etag: string }
): ByteRange | "unsatisfiable" | null {
  // A range of an older copy must not be spliced onto this file.
  const ifRange = headers.get("if-range")
  if (ifRange && ifRange !== etag) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(headers.get("range")?.trim() ?? "")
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
