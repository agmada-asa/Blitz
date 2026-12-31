/**
 * Checks the MCP tools that read, make and delete things, against a fake Blitz:
 * stubbed app routes and a Convex client that records mutations. They cover
 * what each tool sends, and that a half-named or ambiguous target is never
 * deleted. No running app is needed.
 */

import assert from "node:assert/strict"
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { getFunctionName } from "convex/server"
import { BlitzError, findUnit, organise } from "../mcp/blitz.mjs"
import {
  addPastPaper,
  findSources,
  importSources,
  makeMockExam,
  makeRecording,
  openShared,
  organiseChat,
  retry,
  setGoal,
  share,
} from "../mcp/make.mjs"
import { lessonSections, readExam, searchMaterial } from "../mcp/read.mjs"
import { remove, restartLesson } from "../mcp/remove.mjs"

/** A source as `units.listForProject` returns it, with only the fields the tools read. */
const source = (id: string, filename: string, unsupported = false) => ({
  id,
  filename,
  unsupported,
  createdAt: 1,
})

/** One module: two weeks that share a file, an empty week, and a reference book. */
const PATH = {
  units: [
    {
      id: "u1",
      title: "Week 1",
      sources: [source("s1", "Slides.pdf"), source("s2", "Notes.md")],
      teach: { status: "completed" },
    },
    { id: "u2", title: "Week 2", sources: [source("s2", "Notes.md")], teach: null },
    { id: "u3", title: "Week 10", sources: [], teach: null },
  ],
  unsortedSources: [source("s5", "Old.key", true)],
  referenceSources: [source("s4", "Textbook.pdf")],
}

/** Answers for the queries the tools make, by function name. */
const QUERIES: Record<string, unknown> = {
  "units:listForProject": PATH,
  "exam:listPapers": [{ id: "e1", title: "2025 paper", attemptCount: 2 }],
  "labs:list": { labs: [{ id: "l1", title: "SQL lab", folder: "sql-lab", app: {} }] },
  "research:listForProject": [
    {
      requestId: "r1",
      request: "tree examples",
      status: "ready",
      proposal: { sources: [{ title: "A" }, { title: "B" }] },
    },
  ],
  "projects:listProjects": [],
  "workspaceChats:list": [
    { id: "c1", title: "Joins", projectId: "p1", projectTitle: "Databases" },
    { id: "c2", title: "Loose chat" },
  ],
  // The first result was added earlier; the second has never been.
  "research:listImports": [{ sourceIndex: 0, status: "imported" }],
}

/** Chats by id, including ones too old for the list, as `workspaceChats.get` returns them. */
const CHATS: Record<string, unknown> = {
  c1: { id: "c1", title: "Joins", purpose: null },
  old: { id: "old", title: "Joins", purpose: null },
  lesson: { id: "lesson", title: "Week 1", purpose: "teach" },
}

/** A request the app received. */
type Sent = { method: string; path: string; body: unknown; headers: Headers }

/**
 * Builds a fake Blitz with one module, "Databases".
 *
 * @param routes Answers for app routes, by path; anything else answers `{}`.
 * @returns The fake, the requests it got other than reads of the module list, and the mutations.
 */
function fakeBlitz(t: test.TestContext, routes: Record<string, () => Response> = {}) {
  const sent: Sent[] = []
  const mutations: [string, unknown][] = []
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit = {}) => {
    const path = String(url).replace("http://blitz.test", "")
    const method = init.method ?? "GET"
    if (path === "/api/projects" && method === "GET")
      return Response.json([{ id: "p1", title: "Databases", createdAt: 1 }])
    sent.push({
      method,
      path,
      body: typeof init.body === "string" ? JSON.parse(init.body) : null,
      headers: new Headers(init.headers),
    })
    return routes[path]?.() ?? Response.json({})
  })
  const blitz = {
    app: "http://blitz.test",
    links: "http://blitz.test",
    convex: {
      query: async (ref: unknown, args: { archived?: boolean; chatId?: string }) => {
        const name = getFunctionName(ref as never)
        if (name === "workspaceChats:get") {
          // Convex refuses an argument that isn't an id.
          if (!(args.chatId! in CHATS)) throw new Error("ArgumentValidationError")
          return CHATS[args.chatId!]
        }
        // The same chats mustn't be listed as archived too.
        if (name === "workspaceChats:list" && args.archived) return []
        assert.ok(name in QUERIES, `unexpected query ${name}`)
        return QUERIES[name]
      },
      mutation: async (ref: unknown, args: unknown) => {
        mutations.push([getFunctionName(ref as never), args])
      },
    },
  }
  return { blitz, sent, mutations }
}

/** Matches an expected refusal whose message says why. */
const refusal = (pattern: RegExp) => (error: Error) =>
  error instanceof BlitzError && pattern.test(error.message)

test("deleting needs a whole title or an id", async (t) => {
  const { blitz, sent, mutations } = fakeBlitz(t)
  const half = [
    { kind: "module", name: "Data" },
    { kind: "unit", module: "Data", name: "Week 1" },
    { kind: "unit", module: "Databases", name: "Week" },
    { kind: "source", module: "Databases", name: "slides" },
    { kind: "exam_paper", module: "Databases", name: "2025" },
    { kind: "lab", module: "Databases", name: "SQL" },
  ]
  for (const input of half)
    await assert.rejects(remove(blitz, input), refusal(/is called/), JSON.stringify(input))
  for (const name of ["", undefined])
    await assert.rejects(remove(blitz, { kind: "module", name }), BlitzError)
  // A chat's title isn't enough, because an older one with the same title isn't listed. A lesson isn't a chat.
  for (const name of ["Joins", "lesson"])
    await assert.rejects(remove(blitz, { kind: "chat", name }), refusal(/needs its id/))
  assert.deepEqual([sent, mutations], [[], []])
})

test("each kind is deleted the way the app deletes it", async (t) => {
  const { blitz, sent, mutations } = fakeBlitz(t)
  const inside = { module: "databases" }
  await remove(blitz, { kind: "unit", ...inside, name: "week 1", move_to: "Week 2" })
  await remove(blitz, { kind: "unit", ...inside, name: "u2" })
  await remove(blitz, { kind: "exam_paper", ...inside, name: "2025 paper" })
  await remove(blitz, { kind: "chat", name: "old" })
  await remove(blitz, { kind: "source", ...inside, name: "Slides.pdf" })
  await remove(blitz, { kind: "lab", ...inside, name: "SQL lab" })
  await remove(blitz, { kind: "source_search", ...inside, name: "r1" })
  await remove(blitz, { kind: "module", name: "Databases" })
  assert.deepEqual(mutations, [
    ["units:remove", { unitId: "u1", moveSourcesTo: "u2" }],
    ["units:remove", { unitId: "u2", moveSourcesTo: null }],
    ["exam:deletePaper", { paperId: "e1" }],
    ["workspaceChats:remove", { chatId: "old" }],
  ])
  assert.deepEqual(
    sent.map(({ path, body }) => [path, body]),
    [
      ["/api/sources/delete", { projectId: "p1", sourceId: "s1" }],
      ["/api/labs/apps/remove", { labId: "l1" }],
      ["/api/research/proposals/delete", { projectId: "p1", requestId: "r1" }],
      ["/api/projects", { action: "delete", projectId: "p1" }],
    ]
  )
})

test("only a unit with a lesson starts over", async (t) => {
  const { blitz, mutations } = fakeBlitz(t)
  assert.match(await restartLesson(blitz, { module: "Databases", unit: "Week 2" }), /no lesson yet/)
  await restartLesson(blitz, { module: "Databases", unit: "Week 1" })
  assert.deepEqual(mutations, [["units:restartTeach", { unitId: "u1" }]])
})

test("sharing a source keeps the units it's in, and says where it was", async (t) => {
  const { blitz, mutations } = fakeBlitz(t)
  const inside = { module: "Databases" }
  await organise(blitz, { action: "share_source", ...inside, source: "Notes.md", unit: "Week 10" })
  await organise(blitz, { action: "make_reference", ...inside, source: "Slides.pdf" })
  await organise(blitz, { action: "create_unit", ...inside, title: "Week 3" })
  assert.deepEqual(mutations, [
    [
      "units:setSourcePlacement",
      {
        sourceId: "s2",
        placement: { place: "units", unitIds: ["u1", "u2", "u3"] },
        expected: { place: "units", unitIds: ["u1", "u2"] },
      },
    ],
    [
      "units:setSourcePlacement",
      {
        sourceId: "s1",
        placement: { place: "reference", unitIds: [] },
        expected: { place: "units", unitIds: ["u1"] },
      },
    ],
    ["units:create", { projectId: "p1", title: "Week 3" }],
  ])
})

test("a mock exam covers every unit with material unless some are named", async (t) => {
  const { blitz, sent } = fakeBlitz(t)
  await makeMockExam(blitz, { module: "Databases" })
  await makeMockExam(blitz, { module: "Databases", units: ["Week 2"], minutes: 30, instructions: "Short" })
  assert.deepEqual(
    sent.map(({ body }) => body),
    [
      { projectId: "p1", unitIds: ["u1", "u2"], minutes: 60 },
      { projectId: "p1", unitIds: ["u2"], minutes: 30, generationGuidance: "Short" },
    ]
  )
})

test("recordings send only what their kind uses", async (t) => {
  const { blitz, sent } = fakeBlitz(t)
  const inside = { module: "Databases" }
  await makeRecording(blitz, { ...inside, kind: "podcast", unit: "Week 1", focus: "Joins" })
  await makeRecording(blitz, { ...inside, kind: "audiobook", source: "Textbook.pdf" })
  await assert.rejects(makeRecording(blitz, { ...inside, kind: "audiobook" }), refusal(/which source/))
  assert.deepEqual(
    sent.map(({ path, body }) => [path, body]),
    [
      ["/api/projects/p1/audio", { kind: "podcast", durationMinutes: 15, unitId: "u1", focus: "Joins" }],
      ["/api/projects/p1/audio", { kind: "audiobook", sourceId: "s4" }],
    ]
  )
})

test("a past paper goes to no unit, and a bad mark scheme stops it before anything is uploaded", async (t) => {
  const { blitz, sent } = fakeBlitz(t, {
    "/api/sources/upload": () => Response.json({ sourceId: `up${sent.length}`, status: "ready" }),
    "/api/practice/exam/papers": () => Response.json({ started: true }),
  })
  const folder = await mkdtemp(join(tmpdir(), "blitz-paper-"))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const file = join(folder, "2025.pdf")
  const scheme = join(folder, "scheme.txt")
  await Promise.all([writeFile(file, "%PDF-"), writeFile(scheme, "1. A")])
  await assert.rejects(
    addPastPaper(blitz, { module: "Databases", file, mark_scheme: join(folder, "scheme.docx") }),
    BlitzError
  )
  assert.equal(sent.length, 0)
  await addPastPaper(blitz, { module: "Databases", file, mark_scheme: scheme })
  assert.equal(sent[0].headers.has("x-blitz-unit-id"), false)
  assert.deepEqual(sent[2].body, { projectId: "p1", sourceId: "up1", solutionsSourceId: "up2" })
})

test("a mark scheme that a paper didn't take isn't left among the sources", async (t) => {
  let fails = false
  const { blitz, sent } = fakeBlitz(t, {
    // The paper was there already and is read again, so it's no duplicate; the mark scheme is new.
    "/api/sources/upload": () =>
      Response.json({
        sourceId: `up${sent.length}`,
        duplicate: false,
        ...(sent.length === 1 ? {} : { created: true }),
      }),
    "/api/practice/exam/papers": () =>
      fails ? Response.json({ error: "Down" }, { status: 503 }) : Response.json({ started: false }),
  })
  const folder = await mkdtemp(join(tmpdir(), "blitz-paper-"))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const file = join(folder, "2025.pdf")
  const scheme = join(folder, "scheme.txt")
  await Promise.all([writeFile(file, "%PDF-"), writeFile(scheme, "1. A")])
  const input = { module: "Databases", file, mark_scheme: scheme }
  assert.match(await addPastPaper(blitz, input), /already in .*scheme\.txt wasn't added/)
  const deleted = () => sent.filter(({ path }) => path === "/api/sources/delete").map(({ body }) => body)
  assert.deepEqual(deleted(), [{ projectId: "p1", sourceId: "up2" }])
  sent.length = 0
  fails = true
  await assert.rejects(addPastPaper(blitz, input), refusal(/Down/))
  assert.deepEqual(deleted(), [{ projectId: "p1", sourceId: "up2" }])
})

test("units that share a title are told apart by id", () => {
  const units = [
    { id: "a", title: "Week 4" },
    { id: "b", title: "week 4" },
    { id: "c", title: "Week 40" },
  ]
  const inside = { title: "Databases" }
  assert.throws(() => findUnit(inside, units, "Week 4"), refusal(/\(id a\).*\(id b\)/))
  assert.equal(findUnit(inside, units, "b").id, "b")
  assert.equal(findUnit(inside, units, "40").id, "c")
})

test("a goal isn't saved when the reminder beside it is wrong", async (t) => {
  const { blitz, mutations } = fakeBlitz(t)
  for (const input of [{ daily_goal: 50, reminder_hour: 25 }, { daily_goal: 5, reminder_hour: 9 }, {}])
    await assert.rejects(setGoal(blitz, input), BlitzError)
  assert.deepEqual(mutations, [])
})

test("a search adds nothing by itself, and results are chosen by the numbers shown", async (t) => {
  const { blitz, sent } = fakeBlitz(t)
  await findSources(blitz, { module: "Databases", request: "tree examples" })
  assert.equal(sent.length, 1)
  assert.equal(sent[0].path, "/api/research/proposals")
  const search = { module: "Databases", search: "r1" }
  for (const numbers of [[], [0], [3], [1.5]])
    await assert.rejects(importSources(blitz, { ...search, numbers }), refusal(/1 to 2/))
  assert.match(await importSources(blitz, { ...search, numbers: [1], unit: "Week 2" }), /Nothing new/)
  assert.equal(sent.length, 1)
  assert.match(await importSources(blitz, { ...search, numbers: [1, 2], unit: "Week 1" }), /Adding 1 source .*left where it is: 1\./)
  assert.deepEqual(sent[1].body, { projectId: "p1", requestId: "r1", sourceIndexes: [1], unitId: "u1" })
})

test("a file Blitz can't read isn't reported as read", async (t) => {
  const { blitz, sent } = fakeBlitz(t)
  await assert.rejects(
    retry(blitz, { kind: "source", module: "Databases", name: "Old.key" }),
    refusal(/couldn't read/)
  )
  assert.deepEqual(sent, [])
})

test("a shared file never replaces one that's there, and leaves the course files out", async (t) => {
  const { blitz, sent } = fakeBlitz(t, {
    "/api/share/export": () => Response.json({ token: "tok", filename: "Databases.blitz", size: 3 }),
    "/api/share/export/tok": () => new Response("new"),
  })
  const folder = await mkdtemp(join(tmpdir(), "blitz-share-"))
  t.after(() => rm(folder, { recursive: true, force: true }))
  await writeFile(join(folder, "Databases.blitz"), "old")
  await share(blitz, { kind: "module", module: "Databases", folder })
  assert.deepEqual((await readdir(folder)).sort(), ["Databases 2.blitz", "Databases.blitz"])
  assert.equal(await readFile(join(folder, "Databases.blitz"), "utf8"), "old")
  assert.equal(await readFile(join(folder, "Databases 2.blitz"), "utf8"), "new")
  const { parts, ...target } = sent[0].body as { parts: string[] }
  assert.deepEqual(target, { kind: "project", id: "p1", projectId: "p1", unitIds: ["u1", "u2", "u3"] })
  assert.equal(parts.includes("originals"), false)
})

test("a shared file that can't be added is let go of", async (t) => {
  const manifest = { title: "Trees", units: [], sources: [], exams: [], labs: [], recordings: [] }
  const { blitz, sent } = fakeBlitz(t, {
    "/api/share/import": () => Response.json({ token: "tok", manifest }),
    "/api/share/import/tok": () => Response.json({ error: "The file is damaged." }, { status: 400 }),
  })
  const folder = await mkdtemp(join(tmpdir(), "blitz-open-"))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const file = join(folder, "Trees.blitz")
  await writeFile(file, "zip")
  await assert.rejects(openShared(blitz, { file }), refusal(/damaged/))
  assert.deepEqual(
    sent.map(({ method, path }) => `${method} ${path}`),
    ["POST /api/share/import", "POST /api/share/import/tok", "DELETE /api/share/import/tok"]
  )
})

test("a chat that has a module stays there", async (t) => {
  const { blitz, mutations } = fakeBlitz(t)
  await assert.rejects(
    organiseChat(blitz, { action: "file", chat: "Joins", module: "Databases" }),
    refusal(/already under Databases/)
  )
  await organiseChat(blitz, { action: "file", chat: "Loose", module: "Databases" })
  await organiseChat(blitz, { action: "archive", chat: "c1" })
  assert.deepEqual(mutations, [
    ["workspaceChats:assignProject", { chatId: "c2", projectId: "p1" }],
    ["workspaceChats:setArchived", { chatId: "c1", archived: true }],
  ])
})

test("a passage names its page, but not its file twice", async (t) => {
  const { blitz } = fakeBlitz(t)
  const passage = (filename: string, label: string) => ({
    text: "A tree.",
    citation: { sourceFilename: filename, references: [{ label }] },
  })
  QUERIES["chatCitations:projectPassages"] = {
    results: [passage("Slides.pdf", "Page 4"), passage("Notes.md", "Notes.md")],
  }
  t.after(() => delete QUERIES["chatCitations:projectPassages"])
  const text = await searchMaterial(blitz, { module: "Databases", query: "tree" })
  assert.match(text, /› Slides\.pdf, Page 4\n/)
  assert.match(text, /› Notes\.md\n/)
})

test("an exam is read whole or a question at a time, and only once it has been sat", async (t) => {
  const { blitz } = fakeBlitz(t)
  const sat = { id: "e1", about: "Result: 2 of 6 marks", questions: [{ number: "1", text: "First" }, { number: "2b", text: "Second" }] }
  QUERIES["exam:satPapers"] = [sat]
  t.after(() => delete QUERIES["exam:satPapers"])
  const paper = { module: "Databases", paper: "2025" }
  const whole = await readExam(blitz, paper)
  assert.match(whole, /practice\/exam\/e1[\s\S]*Result: 2 of 6 marks[\s\S]*First[\s\S]*Second/)
  const one = await readExam(blitz, { ...paper, question: "2B" })
  assert.match(one, /Second/)
  assert.doesNotMatch(one, /First/)
  await assert.rejects(readExam(blitz, { ...paper, question: "9" }), refusal(/no question 9\. It has: 1, 2b\./))
  QUERIES["exam:satPapers"] = []
  assert.match(await readExam(blitz, paper), /hasn't been sat yet/)
})

test("a lesson reads as its sections, with one taught again in its first version's place", () => {
  const reply = (id: string, content: string, extra = {}) => ({
    id,
    role: "assistant",
    status: "completed",
    content,
    ...extra,
  })
  const section = (id: string, text: string) => `\`\`\`section\n${id}\n\`\`\`\n${text}`
  const sections = lessonSections([
    reply("m1", '```outline\n{"title":"T"}\n```\nHere is the plan.'),
    reply("m2", section("s1", "First [notes, p. 2](citation:abc).")),
    { id: "q", role: "user", status: "completed", content: "Why?" },
    reply("m3", "Because."),
    reply("m4", section("s2", "Second.")),
    reply("m5", section("s1", "First, better."), { replacesMessageId: "m2", redoSectionId: "s1" }),
    // Went off course: it taught another section, so s2 keeps its first version, as in the app.
    reply("m6", section("s1", "More."), { replacesMessageId: "m4", redoSectionId: "s2" }),
    reply("m7", section("done", "Recap.")),
    reply("m8", section("s3", "Half"), { status: "failed" }),
  ])
  assert.deepEqual(
    [...sections],
    [
      ["s1", "First, better.\n\nBecause.\n\nMore."],
      ["s2", "Second."],
      ["done", "Recap."],
    ]
  )
})
