/** Checks what a shared lesson carries, and that a received one teaches its written sections without the tutor. */
import assert from "node:assert/strict"
import { test } from "node:test"

import { chosenContents, contentsSize, hasContents, type ShareContents } from "../lib/share/contents.ts"
import {
  readShareManifest,
  SHARE_FORMAT,
  SHARE_PARTS,
  SHARE_VERSION,
  shareFilename,
  shareLessonSchema,
  shareSize,
} from "../lib/share/format.ts"
import { shareLesson, shareReply, type SharedMessage } from "../lib/share/lesson.ts"
import { TEACH_QUICK_REPLIES, type TeachOutline } from "../lib/teach.ts"
import { receivedTeachTarget } from "../lib/teach-updates.ts"

const outline: TeachOutline = {
  title: "Packets",
  sections: [
    { id: "s1", title: "Layers" },
    { id: "s2", title: "Delay" },
    { id: "s3", title: "Loss" },
  ],
}
const plan = ["```outline", JSON.stringify(outline), "```"].join("\n")
const check = ["```precheck", "```", "```quiz", '{"id":"pc1","type":"true-false"}', "```"].join("\n")
const cited = {
  id: "c1",
  filename: "week 1.pdf",
  label: "Page 8",
  text: "A router stores each packet.",
  startOffset: 10,
  endOffset: 38,
  projectId: "p",
  sourceId: "source-a",
}

let clock = 0
/** Makes a finished message, each later than the last. */
function message(role: "user" | "assistant", content: string, more: Partial<SharedMessage> = {}): SharedMessage {
  clock += 1
  return {
    id: `m${clock}`,
    role,
    status: "completed",
    content,
    clientMessageId: `t${clock}`,
    replacesMessageId: null,
    redoSectionId: null,
    citations: [],
    ...more,
  } as SharedMessage
}

/** Marks a reply as teaching a section. */
const section = (id: string, text: string) => `\`\`\`section\n${id}\n\`\`\`\n\n${text}`

test("a shared lesson has its plan and written sections, and nothing the learner said", () => {
  const shared = shareLesson(
    outline,
    [
      message("user", "Start the lesson"),
      message("assistant", `${plan}\n\nA quick check first.\n\n${check}`),
      message("user", "Plan my lesson"),
      message("assistant", section("s1", "Layers wrap data [Page 8](citation:c1)."), { citations: [cited] }),
      message("user", "my secret question"),
      message("assistant", "An answer to my secret question"),
      message("assistant", section("s2", "Delay, half wri"), { status: "failed" }),
    ],
    new Map([["source-a", "s1"]])
  )
  assert.deepEqual(shared.outline, outline)
  assert.match(shared.opening, /quick check/)
  assert.match(shared.opening, /pc1/)
  assert.deepEqual(
    shared.sections.map((entry) => entry.id),
    ["s1"]
  )
  assert.equal(shared.recap, undefined)
  assert.doesNotMatch(JSON.stringify(shared), /secret|source-a|"projectId"/)
  assert.equal(shared.sections[0].citations[0].sourceKey, "s1")
  assert.ok(shareLessonSchema.safeParse(shared).success)
})

test("links to a file that isn't coming are taken out with their label", () => {
  const reply = shareReply("Packets wait [Page 8](citation:c1).", [cited], new Map())
  assert.equal(reply.content, "Packets wait.")
  assert.deepEqual(reply.citations, [])
})

test("sections a lesson came with are passed on even before they are reached", () => {
  const waiting = ["s1", "s2", "s3", "done"].map((sectionId) => ({
    sectionId,
    content: section(sectionId, "Written"),
    citations: [],
  }))
  const shared = shareLesson(outline, [message("assistant", `${plan}\n\n${check}`)], new Map(), waiting)
  assert.equal(shared.sections.length, 3)
  assert.ok(shared.recap)
})

test("a received section is used only when it is what was asked for and not yet taught", () => {
  const state = { outline, plan: null, taughtSectionIds: new Set<string>(), pending: [], sectionIndex: 0 }
  const received = new Set(["s1", "s3", "done"])
  /** Asks with some sections taught. */
  const ask = (message: string, taught: string[] = [], sectionIndex = 0) =>
    receivedTeachTarget(message, { ...state, taughtSectionIds: new Set(taught), sectionIndex }, received, taught.includes("s2"))
  assert.equal(ask(TEACH_QUICK_REPLIES.next), "s1")
  assert.equal(ask(TEACH_QUICK_REPLIES.skipPrecheck), "s1")
  assert.equal(ask("Teach section 3: Loss"), "s3")
  assert.equal(ask("Teach section 2: Delay"), undefined)
  assert.equal(ask("Teach section 1: Layers", ["s1"]), undefined)
  assert.equal(ask("Why is that?"), undefined)
  // The recap doesn't cover a section that was written here.
  assert.equal(ask(TEACH_QUICK_REPLIES.next, ["s1", "s2", "s3"], 2), undefined)
})

test("a manifest says when it is newer, damaged or not one at all", () => {
  const manifest = {
    format: SHARE_FORMAT,
    version: SHARE_VERSION,
    kind: "unit",
    title: " Packets\n",
    createdAt: 1,
    units: [{ key: "u1", title: "Packets", lesson: null, questions: 0, cards: 0 }],
    sources: [],
    exams: [],
    labs: [],
    recordings: [],
  }
  const read = readShareManifest(JSON.stringify(manifest))
  assert.ok(typeof read === "object" && read.title === "Packets")
  assert.equal(readShareManifest(JSON.stringify({ ...manifest, version: 2, units: "?" })), "newer")
  assert.equal(readShareManifest(JSON.stringify({ ...manifest, units: [...manifest.units, ...manifest.units] })), "damaged")
  assert.equal(
    readShareManifest(JSON.stringify({ ...manifest, labs: [{ key: "../../x", title: "x" }] })),
    "damaged"
  )
  assert.equal(readShareManifest("{}"), "not-blitz")
  assert.equal(readShareManifest("nonsense"), "not-blitz")
})

test("filenames are safe everywhere and sizes read naturally", () => {
  assert.equal(shareFilename("COMP/1: Networks?"), "COMP 1 Networks.blitz")
  assert.equal(shareFilename("..."), "Blitz.blitz")
  assert.equal(shareSize(230_400), "230 KB")
  assert.equal(shareSize(4_100_000), "4.1 MB")
})

test("choosing fewer units and parts leaves the rest out", () => {
  const contents: ShareContents = {
    kind: "project",
    title: "Networks",
    units: ["a", "b"].map((id) => ({
      id,
      title: id,
      lesson: { sections: 5, written: 4, size: 1_000 },
      practice: { questions: 8, cards: 3, size: 500 },
    })),
    sources: [
      { id: "1", unitIds: ["a"], reference: false, textSize: 100, originalSize: 9_000 },
      { id: "2", unitIds: ["b"], reference: false, textSize: 100, originalSize: 9_000 },
      { id: "3", unitIds: [], reference: true, textSize: 100, originalSize: 9_000 },
      { id: "4", unitIds: [], reference: false, textSize: 100, originalSize: 9_000 },
    ],
    exams: [{ id: "e", title: "Mock", questions: 3, size: 10 }],
    labs: [
      { id: "l1", title: "Race", unitId: "b", size: 10 },
      { id: "l2", title: "Loose", unitId: null, size: 10 },
    ],
    recordings: [],
  }
  const every = chosenContents(contents, { unitIds: ["a", "b"], parts: [...SHARE_PARTS] })
  assert.equal(every.sources.length, 4)
  assert.equal(every.labs.length, 2)
  const some = chosenContents(contents, { unitIds: ["a"], parts: ["lessons", "labs", "text"] })
  assert.deepEqual(
    some.sources.map((source) => [source.id, source.originalSize]),
    [
      ["1", 0],
      ["3", 0],
    ]
  )
  assert.equal(some.labs.length, 0)
  assert.equal(some.exams.length, 0)
  assert.equal(some.units[0].practice.questions, 0)
  assert.ok(contentsSize(some) < contentsSize(every))
  assert.equal(hasContents(chosenContents(contents, { unitIds: ["a"], parts: [] })), false)
})
