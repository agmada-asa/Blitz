/**
 * Checks that a PDF which never finishes closing doesn't hold up the next one,
 * and that its worker is stopped only once nothing else is open in it.
 */

import assert from "node:assert/strict"
import test from "node:test"
import type { PDFDocumentLoadingTask } from "pdfjs-dist/types/src/display/api"

import { openPdf, pdfWorkerFree, queueTaskDestroy } from "../lib/client/pdf-worker.ts"

/** Stands in for a browser's worker, noting when it is stopped. */
class FakeWorker {
  stopped = false
  terminate(): void {
    this.stopped = true
  }
}

test("a PDF that never closes is given up on, and the next gets a new worker", async (t) => {
  const real = globalThis.Worker
  globalThis.Worker = FakeWorker as unknown as typeof Worker
  t.after(() => {
    globalThis.Worker = real
  })
  const first = new FakeWorker()
  const pdfjs = {
    GlobalWorkerOptions: { workerPort: first as unknown as Worker | null },
    /** Opens a document that closes at once, or never. */
    getDocument: (source: { url?: string | URL }) =>
      ({
        destroy: () => (source.url === "stuck" ? new Promise<void>(() => undefined) : Promise.resolve()),
      }) as unknown as PDFDocumentLoadingTask,
  }

  const other = openPdf(pdfjs, { url: "fine" })
  void queueTaskDestroy(openPdf(pdfjs, { url: "stuck" }))
  await pdfWorkerFree()
  assert.notEqual(pdfjs.GlobalWorkerOptions.workerPort, first)
  // Another document is still open in the old one.
  assert.equal(first.stopped, false)
  await queueTaskDestroy(other)
  assert.equal(first.stopped, true)

  const second = pdfjs.GlobalWorkerOptions.workerPort
  await queueTaskDestroy(openPdf(pdfjs, { url: "fine" }))
  assert.equal(pdfjs.GlobalWorkerOptions.workerPort, second)
  assert.equal((second as unknown as FakeWorker).stopped, false)
})
