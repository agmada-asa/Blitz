/**
 * Lets PDFs be opened one after another. PDF.js draws every document with the
 * same worker, and opening one while another is still being closed breaks both,
 * so whoever closes a document queues it here and whoever opens one waits.
 */

/** Resolves once every document closed so far is. */
let pendingDestroy: Promise<void> = Promise.resolve()

/** Resolves once every document closed so far is, which has to be before another is opened. */
export function pdfWorkerFree(): Promise<void> {
  return pendingDestroy
}

/**
 * Closes a document after any others that are closing.
 *
 * @param task - What PDF.js gave when it was opened, or nothing.
 * @returns Resolves when it has closed.
 */
export function queueTaskDestroy(task: { destroy: () => Promise<void> } | undefined): Promise<void> {
  if (!task) return Promise.resolve()
  const next = pendingDestroy
    .catch(() => undefined)
    .then(() => task.destroy())
    .catch(() => undefined)
  pendingDestroy = next
  return next
}
