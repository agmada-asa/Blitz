/** Checks that an import that didn't finish is taken back, and what stays private in a file's cards and addresses. */
import assert from "node:assert/strict"
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

import { hasUndoNotes, readUndoNotes, recoverShares, UNDO_FILE, UndoLog, undoSteps, type UndoStep } from "../lib/server/share/undo.ts"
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
  const text = `{"pid":42,"run":"r"}\n{"kind":"paper","paperId":"a"}\n{"kind":"paper","pap`
  assert.deepEqual(readUndoNotes(text), { pid: 42, run: "r", steps: [paper("a")] })
  assert.deepEqual(readUndoNotes(""), { pid: null, run: null, steps: [] })
})

/** Runs something in a folder of its own. */
async function inFolder(work: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "blitz-share-undo-"))
  try {
    await work(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

/** Notes another run of Blitz left, in a folder of their own. */
async function leaveNotes(root: string, name: string, pid: number) {
  await mkdir(join(root, name))
  const path = join(root, name, UNDO_FILE)
  await writeFile(path, `{"pid":${pid},"run":"earlier"}\n{"kind":"paper","paperId":"${name}"}\n`)
  return path
}

test("an import Blitz was closed in the middle of is taken back at the next start", () =>
  inFolder(async (root) => {
    // One number was given to this Blitz since, and the other to a program that isn't adding anything.
    await leaveNotes(root, "crashed", process.pid)
    await leaveNotes(root, "reused", process.ppid)
    // Another Blitz is adding this one, and shows it by touching its notes.
    const live = await leaveNotes(root, "elsewhere", process.ppid)
    const touching = setInterval(() => void utimes(live, new Date(), new Date()), 20)
    // This Blitz began one before it had finished looking.
    for (const name of ["here", "waiting"]) await mkdir(join(root, name))
    const log = new UndoLog(join(root, "here"))
    await log.start()
    const done: string[] = []
    let answers = 0
    await recoverShares(
      async (step) => {
        assert.ok(answers >= 2, "nothing is taken back before the database answers")
        done.push((step as unknown as { paperId: string }).paperId)
      },
      root,
      {
        tries: [0],
        quietMs: 200,
        ready: async () => {
          if (++answers < 2) throw new Error("Not up yet")
        },
      }
    )
    clearInterval(touching)
    await log.clear()
    assert.deepEqual(done.sort(), ["crashed", "reused"])
    // One the learner hasn't decided about has no notes, and stays.
    assert.deepEqual((await readdir(root)).sort(), ["elsewhere", "here", "waiting"])
  }))

test("notes are followed once, even when something can't be taken back", () =>
  inFolder(async (root) => {
    await leaveNotes(root, "crashed", process.pid)
    let calls = 0
    /** Never manages it. */
    const never = async () => {
      calls += 1
      throw new Error("No")
    }
    await recoverShares(never, root, { tries: [0, 1] })
    // The learner may be using what is left by the next start.
    await recoverShares(never, root, { tries: [0, 1] })
    assert.equal(calls, 2)
    assert.deepEqual(await readdir(root), [])
  }))

test("a file can't be added again while its last import is still to be taken back", () =>
  inFolder(async (root) => {
    const path = await leaveNotes(root, "crashed", process.pid)
    const before = await readFile(path, "utf8")
    const again = new UndoLog(join(root, "crashed"))
    await assert.rejects(again.start(), /still tidying up/)
    assert.equal(await again.undo(async () => assert.fail("it added nothing")), true)
    assert.equal(await readFile(path, "utf8"), before)
    assert.equal(await hasUndoNotes(join(root, "crashed")), true)
  }))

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
