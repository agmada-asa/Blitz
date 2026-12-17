/**
 * Checks the Add material dialog's readiness rules: files, notes and links
 * share them, and a file another upload is still reading is never teachable
 * until its saved status says it's ready.
 */

import assert from "node:assert/strict"
import test from "node:test"
import { uploadRow, withSavedState } from "../lib/client/upload-rows.ts"

test("a new upload is teachable in its unit, a reference book isn't", () => {
  assert.deepEqual(uploadRow("Week 1.pdf", "u1", { status: "ready", sourceId: "s1" }), {
    name: "Week 1.pdf",
    state: "ready",
    sourceId: "s1",
    inThisUnit: true,
    teachable: true,
  })
  const book = uploadRow("Textbook.pdf", "u1", { status: "ready", sourceId: "s2", reference: true })
  assert.equal(book.teachable, false)
  assert.match(book.detail ?? "", /reference book/)
})

test("a duplicate still being read waits, then follows its saved status", () => {
  const row = uploadRow("Notes.md", "u1", {
    status: "pending",
    sourceId: "s3",
    duplicate: true,
    unitId: "u1",
  })
  assert.equal(row.state, "reading")
  assert.equal(row.teachable, undefined)

  // Not loaded yet, or still pending: unchanged and not teachable.
  assert.equal(withSavedState(row, undefined), row)
  assert.equal(withSavedState(row, { readiness: "pending", reference: false }), row)

  const ready = withSavedState(row, { readiness: "ready", reference: false })
  assert.equal(ready.state, "ready")
  assert.equal(ready.teachable, true)

  const book = withSavedState(row, { readiness: "ready", reference: true })
  assert.equal(book.state, "ready")
  assert.equal(book.teachable, undefined)

  assert.equal(withSavedState(row, { readiness: "failed", reference: false }).state, "failed")
  assert.equal(withSavedState(row, { readiness: "unsupported", reference: false }).state, "failed")
})

test("a duplicate kept in another unit isn't taught in this one", () => {
  const row = uploadRow("Slides.pdf", "u1", {
    status: "ready",
    sourceId: "s4",
    duplicate: true,
    unitId: "u2",
  })
  assert.equal(row.teachable, false)
  assert.match(row.detail ?? "", /another unit/)
})

test("an unreadable upload is a failed row with its reason", () => {
  const row = uploadRow("Scan.pdf", "u1", {
    status: "unsupported",
    sourceId: "s5",
    extractionError: "This PDF has no text layer.",
  })
  assert.equal(row.state, "failed")
  assert.equal(row.detail, "This PDF has no text layer.")
})

test("rows that weren't waiting ignore saved status", () => {
  const row = uploadRow("Week 2.pdf", "u1", { status: "ready", sourceId: "s6" })
  assert.equal(withSavedState(row, { readiness: "failed", reference: false }), row)
})
