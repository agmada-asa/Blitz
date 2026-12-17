/**
 * Turns upload results into the Add material dialog's progress rows, and
 * settles a row that was still being read once its saved status arrives.
 * Kept apart from the dialog so the readiness rules can be tested directly.
 */

import type { SourceUploadResult } from "../source-upload.ts"

/** Shown when a file that was still being read failed. */
const PREPARE_FAILED = "This file could not be prepared. Try again."

/** Shown for a saved original with no readable text. */
const UNREADABLE = "Blitz can't read this file type yet."

/** Shown for a book too long to teach as one unit. */
const REFERENCE_NOTE = "Saved as a reference book that backs up every unit"

/**
 * One file's progress through the upload. `reading` means it was accepted
 * but is still being read, so it can't be taught yet.
 */
export type UploadRow = {
  name: string
  state: "waiting" | "uploading" | "reading" | "ready" | "failed"
  detail?: string
  sourceId?: string
  /** The source is in the chosen unit, so it is taught there once ready. */
  inThisUnit?: boolean
  /** Ready, in the chosen unit, and not a reference book. */
  teachable?: boolean
}

/** Saved state of one source, as `preparation.sourceStates` returns it. */
export type SavedSourceState = {
  readiness: "ready" | "pending" | "unsupported" | "failed"
  reference: boolean
  /** Still in the unit the status was asked about; it may move while being read. */
  inUnit?: boolean
}

/**
 * Returns the row for an accepted upload of `name` to `unitId`.
 * An unsupported file is a failed row with its reason.
 */
export function uploadRow(name: string, unitId: string, result: SourceUploadResult): UploadRow {
  const row: UploadRow = { name, state: "ready", sourceId: result.sourceId }
  if (result.status === "unsupported")
    return { ...row, state: "failed", detail: result.extractionError || UNREADABLE }
  // A duplicate counts for this unit only when its existing copy is here.
  const inThisUnit = !result.duplicate || result.unitId === unitId
  if (result.status === "pending")
    return { ...row, state: "reading", inThisUnit, detail: "Still being read" }
  const detail = result.reference
    ? REFERENCE_NOTE
    : !inThisUnit
      ? "Already in another unit of this project"
      : result.duplicate
        ? "Already in this project"
        : undefined
  return { ...row, inThisUnit, teachable: inThisUnit && !result.reference, ...(detail ? { detail } : {}) }
}

/**
 * Applies the saved state of a row that was still being read: `undefined`
 * while the state is loading, `null` once it has loaded without this source,
 * which means it was deleted. Rows that were not waiting, or are still
 * pending, are returned unchanged.
 */
export function withSavedState(
  row: UploadRow,
  saved: SavedSourceState | null | undefined
): UploadRow {
  if (row.state !== "reading" || saved === undefined) return row
  if (saved === null) return { ...row, state: "failed", detail: "Removed before it was read" }
  if (saved.readiness === "pending") return row
  if (saved.readiness === "failed") return { ...row, state: "failed", detail: PREPARE_FAILED }
  if (saved.readiness === "unsupported") return { ...row, state: "failed", detail: UNREADABLE }
  // Another upload may have found it is a whole book while reading it.
  if (saved.reference) return { ...row, state: "ready", teachable: false, detail: REFERENCE_NOTE }
  // It may have been moved out of the unit while it was being read.
  const inThisUnit = saved.inUnit ?? row.inThisUnit
  // Only a duplicate is ever pending, so a ready one was already in the module.
  return {
    ...row,
    state: "ready",
    inThisUnit,
    teachable: inThisUnit,
    detail: inThisUnit ? "Already in this project" : "Already in another unit of this project",
  }
}

/**
 * Groups the sources of rows that came back still being read into status
 * reads of at most `size`, keyed by each read's first source. Rows are only
 * ever appended within a visit, so a full read keeps its key, and its
 * subscription, as more files are added.
 */
export function statusReads(rows: UploadRow[], size: number): Record<string, string[]> {
  const ids = [
    ...new Set(rows.flatMap((row) => (row.state === "reading" && row.sourceId ? [row.sourceId] : []))),
  ]
  const reads: Record<string, string[]> = {}
  for (let start = 0; start < ids.length; start += size) {
    const chunk = ids.slice(start, start + size)
    reads[chunk[0]] = chunk
  }
  return reads
}

/**
 * Collects saved states from the status reads' results, keyed like
 * {@link statusReads}. Only sources whose own read has loaded appear: with
 * their state, or `null` when that read left them out because they were
 * deleted. A read still loading or failed leaves its sources waiting.
 */
export function savedStates(
  reads: Record<string, string[]>,
  results: Record<string, unknown>
): Map<string, SavedSourceState | null> {
  const states = new Map<string, SavedSourceState | null>()
  for (const [key, ids] of Object.entries(reads)) {
    const result = results[key]
    if (!Array.isArray(result)) continue
    const byId = new Map(
      (result as Array<SavedSourceState & { sourceId: string }>).map((state) => [String(state.sourceId), state])
    )
    for (const id of ids) states.set(id, byId.get(id) ?? null)
  }
  return states
}
