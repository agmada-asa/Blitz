/** Covers what can be attached to a request for a lab. No server, database or agent is used. */
import assert from "node:assert/strict"
import test from "node:test"

import type { Id } from "../convex/_generated/dataModel.js"
import { labWorkContext, readLabAttached } from "../lib/server/labs/request.ts"

const PROJECT = "project1" as Id<"projects">

test("a request for a lab keeps its files and other projects", () => {
  assert.deepEqual(
    readLabAttached(
      {
        projectIds: ["project2", PROJECT],
        attachments: [
          { kind: "file", label: "Notes.pdf", documentId: "document1" },
          { kind: "file", label: "Sketch.png", documentId: "document2", mimeType: "image/png" },
        ],
      },
      PROJECT
    ),
    {
      // The agent works in the lab's own project already.
      projectIds: ["project2"],
      files: [
        { documentId: "document1", label: "Notes.pdf" },
        { documentId: "document2", label: "Sketch.png", mimeType: "image/png" },
      ],
    }
  )
})

test("making a lab again sends its files again, and leaves a chat whose model is gone", () => {
  const chatId = "chat1" as Id<"workspaceChats">
  const attached = { projectIds: ["project2" as Id<"projects">], files: [] }
  const lab = { state: { chatId, modelGone: false }, attached }
  assert.deepEqual(labWorkContext(lab, "create"), { chatId, attached })
  assert.deepEqual(labWorkContext(lab, "change"), { chatId })
  const gone = { state: { chatId, modelGone: true }, attached }
  assert.deepEqual(labWorkContext(gone, "create"), { attached })
  assert.deepEqual(labWorkContext(gone, "change"), {})
})

test("a request for a lab with nothing attached stores nothing", () => {
  assert.equal(readLabAttached({}, PROJECT), undefined)
  assert.equal(readLabAttached({ projectIds: [PROJECT], attachments: [] }, PROJECT), undefined)
})

test("a request for a lab takes only saved files, and not too many", () => {
  const file = (index: number) => ({ kind: "file", label: `${index}.txt`, documentId: `document${index}` })
  assert.throws(
    () => readLabAttached({ attachments: [{ kind: "file", label: "Pasted", text: "Words" }] }, PROJECT),
    /Only saved files/
  )
  assert.throws(
    () => readLabAttached({ attachments: Array.from({ length: 21 }, (_, index) => file(index)) }, PROJECT),
    /at most 20/
  )
  assert.throws(() => readLabAttached({ projectIds: ["a", "b", "c", "d"] }, PROJECT), /at most 3 projects/)
})
