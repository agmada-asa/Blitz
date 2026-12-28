/** Checks when a message's files fold into one pill, and the words used for them. */
import assert from "node:assert/strict"
import test from "node:test"

import {
  attachmentCountLabel,
  failedFilesMessage,
  foldsAttachments,
} from "../lib/attachment-groups.ts"

const image = { kind: "file", previewUrl: "/a.png" }
const file = { kind: "file" }
const link = { kind: "link" }

test("three files keep their chips and a fourth folds them", () => {
  assert.deepEqual([0, 1, 3, 4, 28].map(foldsAttachments), [false, false, false, true, true])
})

test("a group is named by what is in it", () => {
  assert.equal(attachmentCountLabel(Array(28).fill(image)), "28 images")
  assert.equal(attachmentCountLabel([image]), "1 image")
  assert.equal(attachmentCountLabel([image, file]), "2 files")
  assert.equal(attachmentCountLabel([image, file, link]), "3 attachments")
})

test("every file that wasn't attached is counted, with the first reason", () => {
  const failed = (...names: string[]) =>
    failedFilesMessage(names.map((name) => ({ name, reason: `${name} is empty.` })))
  assert.equal(failed("a.png"), "a.png wasn't attached. a.png is empty.")
  assert.equal(failed("a.png", "b.png"), "2 files weren't attached: a.png and b.png. a.png is empty.")
  assert.equal(
    failed("a", "b", "c", "d", "e"),
    "5 files weren't attached: a, b, c and 2 more. a is empty."
  )
})
