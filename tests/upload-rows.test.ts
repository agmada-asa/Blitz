/**
 * Checks the Add material dialog's readiness rules: files, notes and links
 * share them, and a file another upload is still reading is never teachable
 * until its saved status says it's ready.
 */

import assert from "node:assert/strict"
import test from "node:test"
import {
  savedStates,
  statusReads,
  uploadRow,
  withSavedState,
  type UploadRow,
} from "../lib/client/upload-rows.ts"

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
  assert.equal(book.teachable, false)

  assert.equal(withSavedState(row, { readiness: "failed", reference: false }).state, "failed")
  assert.equal(withSavedState(row, { readiness: "unsupported", reference: false }).state, "failed")
})

test("a pending file deleted or moved away isn't taught here", () => {
  const row = uploadRow("Notes.md", "u1", {
    status: "pending",
    sourceId: "s7",
    duplicate: true,
    unitId: "u1",
  })
  const removed = withSavedState(row, null)
  assert.equal(removed.state, "failed")
  assert.equal(removed.teachable, undefined)

  const moved = withSavedState(row, { readiness: "ready", reference: false, inUnit: false })
  assert.equal(moved.state, "ready")
  assert.equal(moved.teachable, false)
  assert.match(moved.detail ?? "", /another unit/)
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

test("status reads cover every waiting row, beyond the first read", () => {
  const rows: UploadRow[] = Array.from({ length: 51 }, (_, index) => ({
    name: `File ${index}.md`,
    state: index === 50 ? "ready" : "reading",
    sourceId: `s${index}`,
  }))
  // A repeat of a waiting source is read once.
  rows.push({ name: "Again.md", state: "reading", sourceId: "s0" })

  const reads = statusReads(rows, 16)
  assert.deepEqual(Object.keys(reads), ["s0", "s16", "s32", "s48"])
  assert.deepEqual(reads.s48, ["s48", "s49"])
  assert.equal(Object.values(reads).flat().length, 50)

  // Adding rows keeps every full read's key and sources.
  const more = statusReads([...rows, { name: "Late.md", state: "reading", sourceId: "s99" }], 16)
  assert.deepEqual(more.s0, reads.s0)
  assert.deepEqual(more.s48, ["s48", "s49", "s99"])

  // Only loaded reads settle their sources; a missing one was deleted.
  const states = savedStates(reads, {
    s0: reads.s0.map((sourceId) => ({ sourceId, readiness: "ready", reference: false })),
    s16: new Error("read failed"),
    s48: [{ sourceId: "s48", readiness: "pending", reference: false }],
  })
  assert.equal(states.get("s15")?.readiness, "ready")
  assert.equal(states.has("s16"), false)
  assert.equal(states.has("s32"), false)
  assert.equal(states.get("s48")?.readiness, "pending")
  assert.equal(states.get("s49"), null)
})
