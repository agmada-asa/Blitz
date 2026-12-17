/**
 * Checks the upload route's result contract: a duplicate still being read is
 * pending with HTTP 202, and a file already on disk (as on a retry) is not
 * reported as a duplicate source.
 */

import assert from "node:assert/strict"
import test from "node:test"
import { duplicateUploadStatus, sourceUploadResponse } from "../lib/source-upload.ts"

/** Stored-file metadata as `storeOriginalSource` returns it for bytes already on disk. */
const STORED = { key: "Sources/abc-notes.md", sha256: "abc", size: 12, filename: "notes.md", duplicate: true }

test("a duplicate follows its saved job status, whatever its lease", () => {
  assert.equal(duplicateUploadStatus({ ingestionStatus: "running" }), "pending")
  assert.equal(duplicateUploadStatus({ ingestionStatus: "queued" }), "pending")
  assert.equal(duplicateUploadStatus({ ingestionStatus: "completed" }), "ready")
  assert.equal(duplicateUploadStatus({ ingestionStatus: "completed", unsupported: true }), "unsupported")
  // Older sources without a job are ready unless unreadable.
  assert.equal(duplicateUploadStatus({}), "ready")
})

test("a pending upload answers 202 with its status and the older flag", async () => {
  const response = sourceUploadResponse(STORED, {
    status: "pending",
    sourceId: "sources:1",
    duplicate: true,
    unitId: "units:1",
  })
  assert.equal(response.status, 202)
  assert.equal(response.headers.get("cache-control"), "no-store")
  const body = await response.json()
  assert.equal(body.status, "pending")
  assert.equal(body.pending, true)
  assert.equal(body.duplicate, true)
  assert.equal(body.unitId, "units:1")
  assert.equal(body.unsupported, undefined)
})

test("bytes already on disk don't make a new source a duplicate", async () => {
  const response = sourceUploadResponse(STORED, { status: "ready", sourceId: "sources:2" })
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.status, "ready")
  assert.equal(body.duplicate, false)
  assert.equal(body.pending, undefined)
  assert.equal(body.key, STORED.key)
})

test("an unreadable file is unsupported with its reason", async () => {
  const response = sourceUploadResponse(STORED, {
    status: "unsupported",
    sourceId: "sources:3",
    extractionError: "No text layer",
  })
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.status, "unsupported")
  assert.equal(body.unsupported, true)
  assert.equal(body.extractionError, "No text layer")
})
