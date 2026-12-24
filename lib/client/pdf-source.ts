/**
 * Decides how the PDF reader gets a file's bytes. A small file is downloaded
 * whole; a large one is read in byte ranges as PDF.js asks for them, so opening
 * a page of a long document does not wait for the rest.
 */
import type {
  DocumentInitParameters,
  PDFDataRangeTransport,
} from "pdfjs-dist/types/src/display/api"

/**
 * Files up to this size are downloaded whole: ranges cost a round trip for
 * every part of the document, which a small file does not earn back.
 */
export const WHOLE_DOWNLOAD_BYTES = 2 * 1024 * 1024

/** Bytes per range request: larger means fewer round trips but more unused data. */
export const RANGE_CHUNK_BYTES = 256 * 1024

/**
 * Some documents make PDF.js walk every page, one small range and round trip at
 * a time, forwards or backwards. After this many ranges, the rest are fetched in
 * blocks, which is several times fewer trips.
 */
export const SINGLE_RANGES = 16

/** The size of those blocks. */
export const BLOCK_BYTES = 1024 * 1024

/** Shown when a request for part of the file fails. */
export const PDF_DROPPED_MESSAGE =
  "The connection dropped while loading this PDF. Reload it to try again."

/**
 * Starts downloading a PDF and returns what `getDocument` should read it from.
 *
 * The first request asks for the opening bytes, so it names the file's size and
 * current version. The browser revalidates it, which runs the server's access
 * check, and later spans of that same version are read from the browser's cache
 * without asking again. (A HEAD request would empty that cache.)
 *
 * PDF.js is never told that a range failed and would wait for it forever, so
 * `onDropped` must destroy the loading task and offer a reload.
 *
 * @param pdfjs The loaded PDF.js module.
 * @param options.signal Aborts every request, including later ranges.
 * @param options.onDropped Called when a later range request fails or the file changed.
 * @throws When the file cannot be opened.
 */
export async function openPdfSource(
  pdfjs: { PDFDataRangeTransport: typeof PDFDataRangeTransport },
  url: string,
  { signal, onDropped }: { signal: AbortSignal; onDropped: () => void }
): Promise<DocumentInitParameters> {
  const failed = "PDF could not be loaded. Read the Passage tab or try again."
  // Follows the caller's signal by hand: `AbortSignal.any` is missing on older phones.
  const ranges = new AbortController()
  const requests = ranges.signal
  signal.addEventListener("abort", () => ranges.abort(), { once: true })
  if (signal.aborted) ranges.abort()
  const first = await fetch(url, {
    headers: { range: `bytes=0-${RANGE_CHUNK_BYTES - 1}` },
    signal: requests,
  })
  // A server that ignores ranges has already sent the whole file.
  if (first.status === 200)
    return { data: new Uint8Array(await first.arrayBuffer()) }
  const length = Number(first.headers.get("content-range")?.split("/")[1])
  const etag = first.headers.get("etag")
  if (first.status !== 206 || !etag || !length) throw new Error(failed)
  const head = new Uint8Array(await first.arrayBuffer())

  /**
   * Reads one span, from the browser's cache when it holds this version,
   * refusing bytes from any other.
   */
  async function read(begin: number, end: number): Promise<Uint8Array> {
    for (const cache of ["force-cache", "reload"] as const) {
      const response = await fetch(url, {
        cache,
        headers: { range: `bytes=${begin}-${end - 1}` },
        signal: requests,
      })
      if (response.status === 206 && response.headers.get("etag") === etag) {
        const bytes = new Uint8Array(await response.arrayBuffer())
        if (bytes.byteLength !== end - begin) break
        return bytes
      }
      await response.body?.cancel()
    }
    throw new Error(failed)
  }

  if (length <= WHOLE_DOWNLOAD_BYTES) {
    const data = new Uint8Array(length)
    data.set(head)
    if (length > head.byteLength)
      data.set(await read(head.byteLength, length), head.byteLength)
    return { data }
  }

  const transport = new pdfjs.PDFDataRangeTransport(length, null)
  let asked = 0
  const blocks = new Map<number, Promise<Uint8Array>>()
  /** One block of the file, fetched once however many spans fall in it. */
  function block(index: number): Promise<Uint8Array> {
    const found =
      blocks.get(index) ??
      read(index * BLOCK_BYTES, Math.min((index + 1) * BLOCK_BYTES, length))
    blocks.set(index, found)
    return found
  }
  /** Reads one span for PDF.js, by itself or out of the blocks around it. */
  async function span(begin: number, end: number): Promise<Uint8Array> {
    // The opening bytes are already here.
    if (end <= head.byteLength) return head.slice(begin, end)
    if (++asked <= SINGLE_RANGES) return read(begin, end)
    const bytes = new Uint8Array(end - begin)
    const first = Math.floor(begin / BLOCK_BYTES)
    for (let index = first; index * BLOCK_BYTES < end; index += 1) {
      const from = index * BLOCK_BYTES
      const part = await block(index)
      bytes.set(
        part.subarray(Math.max(0, begin - from), end - from),
        Math.max(0, from - begin)
      )
    }
    return bytes
  }
  /** Hands PDF.js one span. */
  transport.requestDataRange = async (begin: number, end: number) => {
    try {
      const bytes = await span(begin, end)
      if (!requests.aborted) transport.onDataRange(begin, bytes)
    } catch {
      if (!requests.aborted) onDropped()
    }
  }
  /** Cancels the ranges still in flight when the document is destroyed. */
  transport.abort = () => ranges.abort()
  return {
    range: transport,
    rangeChunkSize: RANGE_CHUNK_BYTES,
    disableAutoFetch: true,
    disableStream: true,
  }
}
