/** Checks the text copies a chat's agent opens: their links, where they go, when they change, and the list of them. */
import assert from "node:assert/strict"
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"

import type { ConvexHttpClient } from "convex/browser"
import { getFunctionName } from "convex/server"

import type { Id } from "../convex/_generated/dataModel.js"
import {
  citationKey,
  citedIds,
  markedText,
  passageId,
  readPassageId,
} from "../lib/citable-text.ts"
import { sourcePassages, topicScorer } from "../lib/citations.ts"
import { prepareCourseFiles, textCopy } from "../lib/server/chat-turn/course-files.ts"
import { createFoundCitations } from "../lib/server/chat-turn/found-citations.ts"

/** One of a module's files, as the database holds it. */
type Source = { id: string; filename: string; text: string; unit?: string; order?: number; relativeKey?: string }

let root: string
let savedRoot: string | undefined

before(async () => {
  root = await mkdtemp(join(tmpdir(), "blitz-course-"))
  savedRoot = process.env.BLITZ_DATA_DIR
  process.env.BLITZ_DATA_DIR = join(root, "data")
})

after(async () => {
  if (savedRoot === undefined) delete process.env.BLITZ_DATA_DIR
  else process.env.BLITZ_DATA_DIR = savedRoot
  await rm(root, { recursive: true, force: true })
})

/** An exam the learner has sat, as `exam.satPapers` returns it. */
type Exam = {
  id: string
  title: string
  submittedAt: number
  awarded: number
  available: number
  marked: boolean
  about: string
  questions: { number: string; text: string }[]
}

/** A database holding one module, which counts how many texts were read. */
function database(module: { title: string; sources: Source[]; exams?: Exam[] | Error }) {
  const reads: string[] = []
  const client = {
    query: async (reference: Parameters<typeof getFunctionName>[0], args: Record<string, string>) => {
      if (getFunctionName(reference) === "exam:satPapers") {
        if (module.exams instanceof Error) throw module.exams
        return module.exams ?? []
      }
      if (getFunctionName(reference) === "courseFiles:list")
        return args.projectId === "gone"
          ? null
          : {
              title: module.title,
              files: module.sources.map(({ id, filename, text, unit, order, relativeKey }) => ({
                sourceId: id,
                filename,
                group: { order: order ?? 0, title: unit ?? "Week 1" },
                relativeKey: relativeKey ?? null,
                key: text ? citationKey(id, text) : null,
              })),
              cursor: null,
            }
      reads.push(args.sourceId)
      const source = module.sources.find(({ id }) => id === args.sourceId)
      if (!source || source.text === "deleted") return null
      return { key: citationKey(source.id, source.text), text: source.text, sections: [], cursor: null }
    },
  } as unknown as ConvexHttpClient
  return { client, reads }
}

test("a passage's ID depends on its file and text, and can be read back", () => {
  const key = citationKey("source-1", "Some text")
  assert.match(key, /^[a-z0-9]{8}$/)
  assert.equal(citationKey("source-1", "Some text"), key)
  assert.notEqual(citationKey("source-2", "Some text"), key)
  assert.notEqual(citationKey("source-1", "Some text."), key)
  assert.deepEqual(readPassageId(passageId(key, 7)), { key, index: 7 })
  assert.deepEqual(readPassageId(passageId(key, 0, 12)), { key, index: 0, chunk: 12 })
  for (const other of ["ab12lx9k3f20_3", "p_1", `${key}_`, `${key}_x1`, ""]) assert.equal(readPassageId(other), undefined)
  // Thousands of files don't share a key.
  assert.equal(new Set(Array.from({ length: 20_000 }, (_, index) => citationKey(`s${index}`, "x"))).size, 20_000)
})

test("each passage of a copy sits under the link that cites it", () => {
  const text = "[Page 1]\nFirst.\n\n[Page 2]\nSecond."
  const key = citationKey("s", text)
  assert.equal(
    markedText(key, sourcePassages(text)),
    `cite as [Page 1](citation:${key}_0)\n[Page 1]\nFirst.\n\ncite as [Page 2](citation:${key}_1)\n[Page 2]\nSecond.`
  )
  // A heading can't break the link it becomes.
  assert.match(markedText(key, [{ label: "Use [x](y) and `z`", text: "T" }]), /^cite as \[Use x \(y\) and z\]\(citation:/)
})

test("a long upload is all in its copy, with links only where a citation can be found", () => {
  const page = (number: number) => `[Page ${number}]\nWords on page ${number}.`
  const whole = Array.from({ length: 20 }, (_, index) => page(index + 1)).join("\n\n")
  const start = `${whole.slice(0, whole.indexOf("[Page 11]") + 15)}\n[Preview ends here.]`
  const copy = textCopy("book.pdf", "d", start, whole)
  assert.match(copy, /Words on page 20\./)
  const linked = [...citedIds(copy)].length
  const known = sourcePassages(start)
  const parts = sourcePassages(whole)
  assert.ok(linked >= 9 && linked < 11)
  for (let index = 0; index < linked; index += 1) assert.equal(known[index].text, parts[index].text)
})

test("copies go in the module's folder once, are cloned to a chat's, and follow every change", async () => {
  const projectId = "project-abcde" as Id<"projects">
  const course = {
    title: "Networks / 2nd year",
    sources: [
      { id: "s1", filename: "week 1.pdf", text: "[Page 1]\nPackets." },
      { id: "s2", filename: "week 1.pdf", text: "[Page 1]\nSame name.", unit: "Week 2", order: 2 },
      { id: "s3", filename: "diagram.png", text: "", unit: "Week 2", order: 2, relativeKey: "Sources/x-diagram.png" },
    ] as Source[],
  }
  const { client, reads } = database(course)
  const chat = join(root, "chat")
  await mkdir(chat)
  const prepare = (workspaceDirectory: string) =>
    prepareCourseFiles(client, { projectIds: [projectId], workspaceDirectory, workingProjectId: undefined })

  const first = (await prepare(chat))!
  assert.equal(
    first.listing,
    "MODULE: Networks / 2nd year\nFolder: attachments/course/Networks-2nd-year-abcde/\n" +
      "Week 1:\n- week 1.pdf.txt\nWeek 2:\n- week 1.pdf (2).txt\n- diagram.png (no text could be read)"
  )
  assert.equal(first.sources.get(citationKey("s2", course.sources[1].text)), "s2")
  const folder = join(chat, "attachments", "course", "Networks-2nd-year-abcde")
  assert.deepEqual((await readdir(folder)).sort(), ["week 1.pdf (2).txt", "week 1.pdf.txt"])
  assert.match(await readFile(join(folder, "week 1.pdf.txt"), "utf8"), /cite as \[Page 1\]\(citation:[a-z0-9]{8}_0\)\n\[Page 1\]\nPackets\./)

  // Nothing is read or written again while nothing changed, whichever chat asks.
  const written = (await stat(join(folder, "week 1.pdf.txt"))).mtimeMs
  assert.equal((await prepare(chat))!.id, first.id)
  const other = join(root, "other")
  await mkdir(other)
  await prepare(other)
  assert.deepEqual(reads.sort(), ["s1", "s2"])
  assert.equal((await stat(join(folder, "week 1.pdf.txt"))).mtimeMs, written)

  // An edited file, a deleted one and a renamed module. A file of someone else's is left alone.
  await writeFile(join(folder, "mine.txt"), "Mine")
  course.title = "Computer networks"
  course.sources = [{ ...course.sources[0], text: "[Page 1]\nDatagrams." }]
  const changed = (await prepare(chat))!
  assert.notEqual(changed.id, first.id)
  assert.deepEqual(await readdir(join(chat, "attachments", "course")), ["Computer-networks-abcde"])
  const moved = join(chat, "attachments", "course", "Computer-networks-abcde")
  assert.deepEqual((await readdir(moved)).sort(), ["mine.txt", "week 1.pdf.txt"])
  assert.match(await readFile(join(moved, "week 1.pdf.txt"), "utf8"), /Datagrams\./)
})

test("an exam the learner sat is a file to open, listed with its marks and written again once it changes", async () => {
  const exam: Exam = {
    id: "e1",
    title: "Mock 1/2: Trees",
    submittedAt: Date.UTC(2026, 11, 30, 12),
    awarded: 3,
    available: 8,
    marked: false,
    about: "Exam: Mock 1/2",
    questions: [
      { number: "1", text: "Question 1\n\nLearner's answer: A" },
      { number: "2", text: "Question 2\n\nLearner's answer: B" },
    ],
  }
  const course = {
    title: "Exams",
    sources: [{ id: "x1", filename: "a.md", text: "Notes." }] as Source[],
    exams: [exam, { ...exam, id: "e2" }],
  }
  const { client } = database(course)
  const chat = join(root, "exams")
  await mkdir(chat)
  const prepare = async () =>
    (await prepareCourseFiles(client, {
      projectIds: ["project-exams" as Id<"projects">],
      workspaceDirectory: chat,
      workingProjectId: undefined,
    }))!
  const first = await prepare()
  assert.match(
    first.listing,
    /- a\.md\.txt\nExams they have sat[^\n]*:\n- Mock 1-2- Trees results\.txt \(3 of 8 marks so far, not all marked, sat 30 December 2026\)\n- Mock 1-2- Trees results \(2\)\.txt \(/
  )
  // Nothing in it is course material, so nothing in it can be cited.
  assert.deepEqual([...first.sources.values()], ["x1"])
  const folder = join(chat, "attachments", "course", "Exams-exams")
  const path = join(folder, "Mock 1-2- Trees results.txt")
  assert.match(await readFile(path, "utf8"), /Exam: Mock 1\/2[\s\S]*Question 1[\s\S]*Learner's answer: A[\s\S]*Question 2/)

  // Marking finishes on one, and the other is deleted.
  course.exams = [{ ...exam, awarded: 5, marked: true, questions: [{ number: "1", text: "Question 1\n\nMarked now" }] }]
  const marked = await prepare()
  assert.notEqual(marked.id, first.id)
  assert.match(marked.listing, /\(5 of 8 marks, sat/)
  assert.match(await readFile(path, "utf8"), /Marked now/)
  assert.deepEqual((await readdir(folder)).sort(), ["Mock 1-2- Trees results.txt", "a.md.txt"])
})

test("a module's files are still there when its exams can't be read", async (t) => {
  const warn = t.mock.method(console, "warn", () => {})
  const { client } = database({
    title: "Heavy",
    sources: [{ id: "h1", filename: "a.md", text: "Notes." }],
    exams: new Error("Too many bytes read"),
  })
  const chat = join(root, "heavy")
  await mkdir(chat)
  const files = await prepareCourseFiles(client, {
    projectIds: ["project-heavy" as Id<"projects">],
    workspaceDirectory: chat,
    workingProjectId: undefined,
  })
  assert.match(files!.listing, /- a\.md\.txt$/)
  assert.equal(warn.mock.callCount(), 1)
})

test("two chats that start together share the work", async () => {
  const { client, reads } = database({
    title: "Maths",
    sources: Array.from({ length: 30 }, (_, index) => ({ id: `m${index}`, filename: `${index}.md`, text: `Note ${index}` })),
  })
  const folders = await Promise.all(
    ["one", "two", "three"].map(async (name) => {
      const folder = join(root, name)
      await mkdir(folder)
      return folder
    })
  )
  const projectIds = ["project-maths" as Id<"projects">]
  await Promise.all(
    folders.map((workspaceDirectory) =>
      prepareCourseFiles(client, { projectIds, workspaceDirectory, workingProjectId: undefined })
    )
  )
  assert.equal(reads.length, 30)
  for (const folder of folders)
    assert.equal((await readdir(join(folder, "attachments", "course", "Maths-maths"))).length, 30)
})

test("a file that can't be copied doesn't cost the rest, and a link out of the folder is never followed", async () => {
  const projectIds = ["project-broke" as Id<"projects">]
  const { client } = database({
    title: "Physics",
    sources: [
      { id: "ok", filename: "a.md", text: "Heat." },
      { id: "no", filename: "b.md", text: "deleted" },
    ],
  })
  const chat = join(root, "broken")
  await mkdir(chat)
  const files = (await prepareCourseFiles(client, { projectIds, workspaceDirectory: chat, workingProjectId: undefined }))!
  assert.match(files.listing, /- a\.md\.txt\n- b\.md \(no text could be read\)$/)

  const linked = join(root, "linked")
  const outside = join(root, "outside")
  await Promise.all([mkdir(linked), mkdir(outside)])
  await symlink(outside, join(linked, "attachments"))
  const options = { projectIds, workspaceDirectory: linked, workingProjectId: undefined }
  assert.equal(await prepareCourseFiles(client, options), undefined)
  assert.deepEqual(await readdir(outside), [])

  assert.equal(await prepareCourseFiles(client, { ...options, projectIds: ["gone" as Id<"projects">] }), undefined)
})

test("a question is scored by the words that name its topic", () => {
  const passage = (label: string, text: string) => ({ label, text, startOffset: 0, endOffset: text.length })
  const score = topicScorer("Can you explain more about how the page fault works?")
  assert.equal(score(passage("Page 1", "You can use this and more about how it works.")), 1)
  assert.ok(score(passage("Page 2", "A page fault is raised.")) >= 2)
  assert.equal(topicScorer("Explain that again, more simply please")(passage("Page 1", "Explain that again simply")), 0)
  const slide = topicScorer("What does slide 3 say?")
  assert.ok(slide(passage("Slide 3", "x")) > slide(passage("Slide 13", "x")))
})

test("citations a reply finds itself are looked for once, and again only after a failure", async () => {
  const asked: { id: string; sourceId?: string }[][] = []
  let fail = false
  const client = {
    mutation: async (_: unknown, { cited }: { cited: { id: string; sourceId?: string }[] }) => {
      asked.push(cited)
      if (fail) throw new Error("Busy")
      return []
    },
  } as unknown as ConvexHttpClient
  const found = createFoundCitations(client, {
    chatId: "c" as Id<"workspaceChats">,
    messageId: "m" as Id<"workspaceChatMessages">,
  })
  const link = (id: string) => `[Page 1](citation:${id})`
  await found.check(link("aaaaaaaa_1"))
  assert.equal(asked.length, 0)
  found.expect(["aaaaaaaa_1"], new Map([["bbbbbbbb", "s2" as Id<"sources">]]))
  // One still being written isn't looked for, and one with its underscore escaped is.
  await found.check(`${link("aaaaaaaa_1")} ${link("bbbbbbbb\\_2")} [Page 3](citation:bbbbbbbb_3`)
  assert.deepEqual(asked, [[{ id: "bbbbbbbb_2", sourceId: "s2" }]])
  await found.check(link("bbbbbbbb_2"))
  assert.equal(asked.length, 1)
  fail = true
  await found.check(link("cccccccc_1"))
  fail = false
  await found.check(link("cccccccc_1"))
  assert.deepEqual(asked.slice(1), [[{ id: "cccccccc_1" }], [{ id: "cccccccc_1" }]])
  await found.check(Array.from({ length: 20 }, (_, index) => link(`dddddddd_${index}`)).join(" "))
  assert.deepEqual(asked.slice(3).map(({ length }) => length), [8, 8, 4])
})
