/**
 * Opens and closes PDFs, which PDF.js all draws with the same worker. Opening
 * one while another is still being closed breaks both, so whoever closes a
 * document queues it here and whoever opens one waits.
 *
 * A document closed while some of it is still on its way never finishes closing:
 * PDF.js goes on waiting for that part. Later documents then get a new worker.
 */

import type { DocumentInitParameters, PDFDocumentLoadingTask } from "pdfjs-dist/types/src/display/api"

/** What is needed of the loaded PDF.js library. */
type PdfLibrary = {
  getDocument: (source: DocumentInitParameters) => PDFDocumentLoadingTask
  GlobalWorkerOptions: { workerPort: Worker | null }
}

/** How long a document has to close before it is taken to be stuck, in milliseconds. */
const CLOSE_MS = 800

/** The worker each open document is in. */
const openIn = new Map<object, { pdfjs: PdfLibrary; worker: Worker | null }>()

/** Workers with a document stuck in them, kept for as long as others are open there. */
const stuck = new Set<Worker>()

/** Resolves once every document closed so far is, or is given up on. */
let pendingDestroy: Promise<void> = Promise.resolve()

/** Resolves once every document closed so far is, which has to be before another is opened. */
export function pdfWorkerFree(): Promise<void> {
  return pendingDestroy
}

/** Opens a document. Wait for {@link pdfWorkerFree} first, and close it with {@link queueTaskDestroy}. */
export function openPdf(pdfjs: PdfLibrary, source: DocumentInitParameters): PDFDocumentLoadingTask {
  const worker = pdfjs.GlobalWorkerOptions.workerPort
  const task = pdfjs.getDocument(source)
  openIn.set(task, { pdfjs, worker })
  return task
}

/** Gives the documents opened from now on a worker of their own. */
function replaceWorker({ pdfjs, worker }: { pdfjs: PdfLibrary; worker: Worker | null }): void {
  if (!worker) return
  stuck.add(worker)
  // Another stuck document can have seen to it already.
  if (pdfjs.GlobalWorkerOptions.workerPort !== worker) return
  pdfjs.GlobalWorkerOptions.workerPort = new Worker(
    new URL("pdfjs-dist/legacy/build/pdf.worker.mjs", import.meta.url),
    { type: "module" }
  )
}

/** Closes one document, giving up on it when that takes too long. */
async function close(task: { destroy: () => Promise<void> }): Promise<void> {
  const held = openIn.get(task)
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<true>((resolve) => {
    timer = setTimeout(() => resolve(true), CLOSE_MS)
  })
  const isLate = await Promise.race([task.destroy().catch(() => undefined), late])
  clearTimeout(timer)
  openIn.delete(task)
  if (isLate && held) replaceWorker(held)
  for (const worker of stuck) {
    if ([...openIn.values()].some((other) => other.worker === worker)) continue
    worker.terminate()
    stuck.delete(worker)
  }
}

/**
 * Closes a document after any others that are closing.
 *
 * @param task - What {@link openPdf} gave when it was opened, or nothing.
 * @returns Resolves when it has closed.
 */
export function queueTaskDestroy(task: { destroy: () => Promise<void> } | undefined): Promise<void> {
  if (!task) return Promise.resolve()
  pendingDestroy = pendingDestroy.then(() => close(task)).catch(() => undefined)
  return pendingDestroy
}
