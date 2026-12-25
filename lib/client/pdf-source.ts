/**
 * Decides how the PDF reader gets a file's bytes. A small file is downloaded
 * whole; a large one is read in byte ranges as PDF.js asks for them, so opening
 * a page of a long document does not wait for the rest. Nothing is kept by the
 * browser: the server answers `no-store`, so every open passes its access check.
 */
import type {
  DocumentInitParameters,
  PDFDataRangeTransport,
} from "pdfjs-dist/types/src/display/api"

/**
 * Files up to this size are downloaded whole, in one request: ranges cost a
 * round trip for every part of the document, which a small file does not earn
 * back.
 */
export const WHOLE_DOWNLOAD_BYTES = 2 * 1024 * 1024

/** Bytes per range request: larger means fewer round trips but more unused data. */
export const RANGE_CHUNK_BYTES = 256 * 1024

/**
 * Some documents make PDF.js walk every page before showing one, a small range
 * and a round trip at a time. After this many ranges with no page drawn yet,
 * everything not already held is fetched at once.
 */
export const RANGES_BEFORE_WHOLE = 8

/** How long every request may go without a byte arriving before giving up. */
export const STALL_MS = 30_000

/** Shown when the file stops arriving. */
export const PDF_DROPPED_MESSAGE =
  "The connection dropped while loading this PDF. Reload it to try again."

/** Shown when the server will not send the file. */
const PDF_FAILED_MESSAGE =
  "PDF could not be loaded. Read the Passage tab or try again."

/**
 * Starts downloading a PDF and returns what `getDocument` should read it from.
 *
 * PDF.js is never told that a range failed and would wait for it forever, so
 * `onDropped` must destroy the loading task and offer a reload.
 *
 * @param pdfjs The loaded PDF.js module.
 * @param options.signal Aborts every request, including later ranges.
 * @param options.onDropped Called when a later range fails, stalls or comes from
 * a file that has since changed.
 * @param options.stallMs Replaces `STALL_MS` in tests.
 * @returns The `source` for `getDocument`, and `drawn`, to call once a page is
 * on screen.
 * @throws When the file cannot be opened.
 */
export async function openPdfSource(
  pdfjs: { PDFDataRangeTransport: typeof PDFDataRangeTransport },
  url: string,
  {
    signal,
    onDropped,
    stallMs = STALL_MS,
  }: { signal: AbortSignal; onDropped: () => void; stallMs?: number }
): Promise<{ source: DocumentInitParameters; drawn: () => void }> {
  // The reader was closed before its first request: ask for nothing.
  if (signal.aborted) throw new Error(PDF_DROPPED_MESSAGE)
  // Follows the caller's signal by hand: `AbortSignal.any` is missing on older phones.
  const requests = new AbortController()
  let closed = false
  let pending = 0
  let watchdog: ReturnType<typeof setTimeout> | undefined
  /** Cancels whatever is in flight and reports nothing more. */
  function close() {
    closed = true
    clearTimeout(watchdog)
    requests.abort()
  }
  signal.addEventListener("abort", close, { once: true })

  /**
   * Restarts the time limit, shared by all requests so that one waiting its turn
   * behind another is not mistaken for a stall.
   */
  function alive() {
    clearTimeout(watchdog)
    if (pending) watchdog = setTimeout(() => requests.abort(), stallMs)
  }

  /** Runs one request under the time limit, reporting any failure in plain words. */
  async function limited<T>(run: () => Promise<T>): Promise<T> {
    pending += 1
    alive()
    try {
      return await run()
    } catch (error) {
      throw error instanceof Error && error.message === PDF_FAILED_MESSAGE
        ? error
        : new Error(PDF_DROPPED_MESSAGE)
    } finally {
      pending -= 1
      alive()
    }
  }

  /**
   * Reads a whole response body, noting each arrival, so that a slow download is
   * given up only when it stops and not for taking long.
   */
  async function receiveAll(response: Response): Promise<Uint8Array> {
    const parts: Uint8Array[] = []
    let size = 0
    const reader = response.body!.getReader()
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      parts.push(value)
      size += value.byteLength
      alive()
    }
    const bytes = new Uint8Array(size)
    let at = 0
    for (const part of parts) {
      bytes.set(part, at)
      at += part.byteLength
    }
    return bytes
  }

  /** Reads exactly `length` bytes of a response body, noting each arrival. */
  async function receive(
    response: Response,
    length: number
  ): Promise<Uint8Array> {
    const bytes = new Uint8Array(length)
    const reader = response.body!.getReader()
    let filled = 0
    while (filled < length) {
      const { value, done } = await reader.read()
      if (done) throw new Error("The file ended early.")
      const part = value.subarray(0, length - filled)
      bytes.set(part, filled)
      filled += part.byteLength
      alive()
    }
    void reader.cancel().catch(() => undefined)
    return bytes
  }

  // Ends the first request once a large file has shown its size and first bytes.
  const first = new AbortController()
  requests.signal.addEventListener("abort", () => first.abort(), { once: true })
  const opening = await limited(async () => {
    const response = await fetch(url, { signal: first.signal })
    if (!response.ok) throw new Error(PDF_FAILED_MESSAGE)
    alive()
    // Not `content-length`: the server streams, so it arrives without one.
    const length = Number(response.headers.get("x-file-size"))
    const etag = response.headers.get("etag")
    if (
      !(length > WHOLE_DOWNLOAD_BYTES) ||
      !etag ||
      response.headers.get("accept-ranges") !== "bytes" ||
      response.headers.has("content-encoding")
    )
      return { whole: await receiveAll(response) }
    const head = await receive(response, RANGE_CHUNK_BYTES)
    first.abort()
    return { head, length, etag }
  })
  if (opening.whole) return { source: { data: opening.whole }, drawn() {} }
  const { head, length, etag } = opening

  /** Fetches one span, refusing bytes from a file that is no longer the same. */
  function range(begin: number, end: number): Promise<Uint8Array> {
    return limited(async () => {
      const response = await fetch(url, {
        headers: { range: `bytes=${begin}-${end - 1}` },
        signal: requests.signal,
      })
      if (response.status !== 206 || response.headers.get("etag") !== etag)
        throw new Error(PDF_FAILED_MESSAGE)
      return receive(response, end - begin)
    })
  }

  /** Spans asked for so far, to tell what is still missing. */
  const held: [number, number][] = [[0, head.byteLength]]
  let rest: { from: number; bytes: Promise<Uint8Array> } | undefined
  let asked = 0
  let drawn = false
  /** Fetches, once, the one span covering everything not asked for yet. */
  function fetchRest(): { from: number; bytes: Promise<Uint8Array> } {
    let from = 0
    let to = length
    for (const [begin, end] of held.sort((a, b) => a[0] - b[0]))
      if (begin <= from) from = Math.max(from, end)
    for (const [begin, end] of held.sort((a, b) => b[1] - a[1]))
      if (end >= to) to = Math.min(to, begin)
    return { from, bytes: range(from, Math.max(to, from + 1)) }
  }
  /** Reads one span for PDF.js, by itself or out of the rest of the file. */
  async function span(begin: number, end: number): Promise<Uint8Array> {
    // The opening bytes are already here.
    if (end <= head.byteLength) return head.slice(begin, end)
    if (!rest && !drawn && ++asked > RANGES_BEFORE_WHOLE) rest = fetchRest()
    if (rest && begin >= rest.from) {
      const bytes = await rest.bytes
      if (end - rest.from <= bytes.byteLength)
        return bytes.slice(begin - rest.from, end - rest.from)
    }
    held.push([begin, end])
    return range(begin, end)
  }

  const transport = new pdfjs.PDFDataRangeTransport(length, null)
  /** Hands PDF.js one span. */
  transport.requestDataRange = async (begin: number, end: number) => {
    try {
      const bytes = await span(begin, end)
      if (!closed) transport.onDataRange(begin, bytes)
    } catch {
      if (!closed) onDropped()
    }
  }
  /** Cancels the ranges still in flight when the document is destroyed. */
  transport.abort = close
  return {
    source: {
      range: transport,
      rangeChunkSize: RANGE_CHUNK_BYTES,
      disableAutoFetch: true,
      disableStream: true,
    },
    /** Ends the watch for a document being read page by page. */
    drawn() {
      drawn = true
    },
  }
}
