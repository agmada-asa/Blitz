/** Checks that an import that didn't finish is taken back, and what stays private in a file's cards and addresses. */
import assert from "node:assert/strict"
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

import { readUndoNotes, recoverShares, UNDO_FILE, UndoLog, undoSteps, type UndoStep } from "../lib/server/share/undo.ts"
import { shareCards, type SharedMessage } from "../lib/share/lesson.ts"
import { shareUrl } from "../lib/share/url.ts"

/** Makes a step that names itself. */
const paper = (paperId: string) => ({ kind: "paper", paperId }) as unknown as UndoStep

test("what was added is taken back newest first, and what fails is tried again", async () => {
  const done: string[] = []
  let refusals = 2
  /** Refuses to take back the project until its parts have gone, as deleting a large one does. */
  const perform = async (step: UndoStep) => {
    const id = (step as unknown as { paperId: string }).paperId
    if (id === "project" && refusals-- > 0) throw new Error("Too large to delete at once")
    done.push(id)
  }
  assert.equal(await undoSteps([paper("project"), paper("a"), paper("b")], perform, [0, 1, 1]), true)
  assert.deepEqual(done, ["b", "a", "project"])
  const never = async () => {
    throw new Error("The database is gone")
  }
  assert.equal(await undoSteps([paper("a")], never, [0, 1]), false)
})

test("notes left by a crash are read up to the line it cut short", () => {
  const text = `{"pid":42}\n{"kind":"paper","paperId":"a"}\n{"kind":"paper","pap`
  assert.deepEqual(readUndoNotes(text), { pid: 42, steps: [paper("a")] })
  assert.deepEqual(readUndoNotes(""), { pid: null, steps: [] })
})

test("an import Blitz was closed in the middle of is taken back at the next start", async () => {
  const root = await mkdtemp(join(tmpdir(), "blitz-share-undo-"))
  try {
    for (const name of ["crashed", "elsewhere", "waiting"]) await mkdir(join(root, name))
    const log = new UndoLog(join(root, "crashed"))
    await log.start()
    await log.add(paper("a"))
    // Another Blitz that is still running is adding this one.
    await writeFile(join(root, "elsewhere", UNDO_FILE), `{"pid":${process.ppid}}\n{"kind":"paper","paperId":"b"}\n`)
    const done: string[] = []
    /** Notes what was taken back. */
    const perform = async (step: UndoStep) => void done.push((step as unknown as { paperId: string }).paperId)
    await recoverShares(perform, root, [0])
    assert.deepEqual(done, ["a"])
    // One the learner hasn't decided about has no notes, and stays.
    assert.deepEqual((await readdir(root)).sort(), ["elsewhere", "waiting"])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("cards go only from a lesson where nothing was asked", () => {
  const outline = { title: "Packets", sections: [{ id: "s1", title: "Layers" }, { id: "s2", title: "Delay" }] }
  /** Makes a saved message. */
  const message = (id: string, role: "user" | "assistant", content: string) =>
    ({ id, role, status: "completed", content, clientMessageId: id, citations: [] }) as unknown as SharedMessage
  const lesson = [
    message("m1", "user", "Teach me this unit."),
    message("m2", "assistant", "```section\ns1\n```\n\nLayers wrap data."),
    message("m3", "user", "Teach section 2: Delay"),
    message("m4", "assistant", "```section\ns2\n```\n\nDelay adds up."),
  ]
  const deck = {
    intro: { lede: "l", thread: "t" },
    sections: [{ id: "s1", title: "Layers", why: "w" }],
    cards: [{ sectionId: "s1", concept: "c", front: "f", idea: "i", passage: "Layers wrap data.", citations: [] }],
  }
  assert.equal(shareCards(deck, { outline }, lesson), deck)
  // A question the tutor answered by moving to another section leaves no extra reply behind it.
  const asked = [message("m0", "user", "I failed this last year"), ...lesson.slice(1)]
  assert.equal(shareCards(deck, { outline }, asked), null)
  assert.equal(shareCards(deck, { outline }, [...lesson, message("m5", "assistant", "Since you failed last year")]), null)
  // A lesson that has gone can't be checked.
  assert.equal(shareCards(deck, null, []), null)
})

test("a shared address can't let anyone in", () => {
  assert.equal(shareUrl("https://me:pw@canvas.example/files/1/download?verifier=abc#p2"), "https://canvas.example/files/1/download")
  assert.equal(shareUrl("https://www.youtube.com/watch?v=abc123&list=mine"), "https://www.youtube.com/watch?v=abc123")
  assert.equal(shareUrl("file:///etc/passwd"), undefined)
  assert.equal(shareUrl(undefined), undefined)
})
