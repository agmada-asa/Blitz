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
 * Applies the saved state of a row that was still being read. Rows that
 * were not waiting, or whose state hasn't loaded or is still pending, are
 * returned unchanged.
 */
export function withSavedState(row: UploadRow, saved: SavedSourceState | undefined): UploadRow {
  if (row.state !== "reading" || !saved || saved.readiness === "pending") return row
  if (saved.readiness === "failed") return { ...row, state: "failed", detail: PREPARE_FAILED }
  if (saved.readiness === "unsupported") return { ...row, state: "failed", detail: UNREADABLE }
  // Another upload may have found it is a whole book while reading it.
  if (saved.reference) return { ...row, state: "ready", detail: REFERENCE_NOTE }
  // Only a duplicate is ever pending, so a ready one was already in the module.
  return {
    ...row,
    state: "ready",
    teachable: row.inThisUnit,
    detail: row.inThisUnit ? "Already in this project" : "Already in another unit of this project",
  }
}
