/**
 * Verifies what search finds inside things with the real Convex queries over an
 * in-memory database: which files, lessons, chats and questions come back, and
 * which are left out. Also where words are said in a recording, and that a
 * question opened from search is asked first.
 */

import assert from "node:assert/strict"
import test from "node:test"

/** A stored document in the in-memory tables. */
type Row = Record<string, unknown> & { _id: string }
/** Rows per table name, in creation order. */
type Tables = Record<string, Row[]>
/** A Convex query handler called with the in-memory reader. */
type Handler = (ctx: { db: ReturnType<typeof memoryDb> }, args: Record<string, unknown>) => Promise<unknown>

/**
 * Builds the reader these queries use. A full-text index hands back rows with
 * any of the words, whole, or starting with the last one, as Convex's does.
 */
function memoryDb(tables: Tables) {
  return {
    get: async (id: string) => Object.values(tables).flat().find((row) => row._id === id) ?? null,
    query: (table: string) => {
      let rows = tables[table] ?? []
      const builder = {
        eq: (field: string, value: unknown) => {
          rows = rows.filter((row) => row[field] === value)
          return builder
        },
        lt: (field: string, value: number) => {
          rows = rows.filter((row) => (row[field] as number) < value)
          return builder
        },
        search: (field: string, text: string) => {
          const words = text.toLowerCase().split(" ")
          const last = words.at(-1)!
          rows = rows.filter((row) => {
            const own = String(row[field]).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
            return own.some((word) => words.includes(word) || word.startsWith(last))
          })
          return builder
        },
      }
      /** Narrows the rows as an index range does. */
      const narrow = (_index: string, range?: (q: typeof builder) => unknown) => {
        range?.(builder)
        return chain
      }
      const chain = {
        withIndex: narrow,
        withSearchIndex: narrow,
        order: (direction: "asc" | "desc") => {
          if (direction === "desc") rows = [...rows].reverse()
          return chain
        },
        collect: async () => rows,
        take: async (limit: number) => rows.slice(0, limit),
        first: async () => rows[0] ?? null,
        async *[Symbol.asyncIterator]() {
          yield* rows
        },
      }
      return chain
    },
  }
}

/** Imports the files under test, resolving `@/` and extensionless imports. */
async function load() {
  type Next = (specifier: string, context: unknown) => { url: string }
  const { registerHooks } = (await import("node:module")) as unknown as {
    registerHooks: (hooks: { resolve: (specifier: string, context: unknown, next: Next) => unknown }) => {
      deregister: () => void
    }
  }
  const root = new URL("../", import.meta.url)
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      const local = specifier.startsWith("@/") ? new URL(specifier.slice(2), root).href : specifier
      if (local !== specifier || specifier.startsWith("."))
        for (const suffix of ["", ".ts", ".js"]) {
          try {
            return next(local + suffix, context)
          } catch {
            /* Try the next extension. */
          }
        }
      return next(specifier, context)
    },
  })
  try {
    const [search, practice, recordings] = await Promise.all([
      import("../convex/search.ts"),
      import("../convex/practice.ts"),
      import("../lib/server/search-recordings.ts"),
    ])
    /** Reaches the function behind a registered query. */
    const handler = (query: unknown): Handler => (query as { _handler: Handler })._handler
    return {
      files: handler(search.files),
      conversations: handler(search.conversations),
      questions: handler(search.questions),
      drill: handler(practice.drill),
      whereSaid: recordings.whereSaid,
    }
  } finally {
    hooks.deregister()
  }
}

const { files, conversations, questions, drill, whereSaid } = await load()

/** One open project, and one put away. */
const projects: Row[] = [
  { _id: "open", title: "Networks" },
  { _id: "archived", title: "Old", archivedAt: 1 },
]

test("files come back once each, with every page that matches", async () => {
  const text = "[Page 1] Delay adds up. [Page 2] A leaky bucket limits it. [Page 3] More on the leaky bucket."
  /** The stretch of the text one page covers. */
  const page = (value: string, startOffset: number, endOffset: number) => ({ kind: "page", value, startOffset, endOffset })
  const chunk = (more: object): Row => ({
    _id: Math.random().toString(),
    projectId: "open",
    sourceId: "s1",
    sourceFilename: "Week 1.pdf",
    startOffset: 100,
    text,
    references: [page("1", 100, 124), page("2", 124, 160), page("3", 160, 100 + text.length)],
    ...more,
  })
  const db = memoryDb({
    projects,
    sourceChunks: [chunk({}), chunk({}), chunk({ sourceId: "s2", projectId: "archived" }), chunk({ sourceId: "s3", text: "A leaky tap.", references: [] })],
  })
  const found = (await files({ db }, { text: "leaky bucket" })) as Array<Record<string, unknown>>
  assert.equal(found.length, 1, "not the archived project's, nor one with only some of the words")
  assert.deepEqual([found[0].sourceId, found[0].part, found[0].parts], ["s1", "page", [2, 3]])
  assert.ok(!String(found[0].passage).includes("[Page"))
  assert.deepEqual(await files({ db }, { text: "((" }), [])
  assert.equal(((await files({ db }, { text: "bucket week" })) as unknown[]).length, 1, "its name can have one of the words")
})

/** A chat, and one message of it. */
const chat = (id: string, more: object = {}): Row => ({ _id: id, title: "Chat", purpose: "chat", projectId: "open", updatedAt: 5, ...more })
const message = (id: string, chatId: string, content: string, more: object = {}): Row => ({
  _id: id,
  chatId,
  content,
  role: "assistant",
  status: "completed",
  createdAt: Number(id.replace(/\D/g, "")) || 0,
  ...more,
})

test("chats are found at the message with the words, without archived ones or unfinished replies", async () => {
  const db = memoryDb({
    projects,
    workspaceChats: [chat("c1"), chat("c2", { isArchived: true }), chat("c3", { projectId: "archived" }), chat("c4", { projectId: undefined }), chat("c5"), chat("c6", { title: "Leaky buckets by name" })],
    workspaceChatMessages: [
      message("m1", "c1", "Nothing here"),
      message("m2", "c1", "The **leaky bucket** limits a sender"),
      message("m3", "c2", "leaky bucket"),
      message("m4", "c3", "leaky bucket"),
      message("m5", "c4", "leaky bucket", { role: "user" }),
      message("m6", "c5", "leaky bucket", { status: "running" }),
    ],
  })
  type Found = { chats: Array<{ chatId: string; messageId: string | null; passage: string }> }
  const all = (await conversations({ db }, { text: "leaky bucket" })) as Found
  assert.deepEqual(all.chats.map(({ chatId, messageId }) => [chatId, messageId]), [["c1", "m2"], ["c4", "m5"], ["c6", null]])
  assert.equal(all.chats[0].passage, "The leaky bucket limits a sender")
  const one = (await conversations({ db }, { text: "leaky bucket", projectId: "open" })) as Found
  assert.deepEqual(one.chats.map(({ chatId }) => chatId), ["c1", "c6"])
})

test("lessons are found by section, leaving out checks, replaced replies and older sessions", async () => {
  const outline = { sections: [{ id: "s1", title: "Policing" }, { id: "s2", title: "Delay" }] }
  const lesson = { purpose: "teach", unitId: "u1", title: "Traffic", teachOutline: outline }
  const db = memoryDb({
    projects,
    workspaceChats: [chat("old", { ...lesson, updatedAt: 1 }), chat("new", { ...lesson, updatedAt: 9 })],
    workspaceChatMessages: [
      message("m1", "old", "```section\ns1\n```\nleaky bucket, before starting over"),
      message("m2", "new", "```section\ns1\n```\nThe leaky bucket as first taught"),
      message("m3", "new", "What is a leaky bucket?", { role: "user" }),
      message("m4", "new", "A leaky bucket holds tokens"),
      message("m5", "new", "```section\ns2\n```\nThe leaky bucket and delay, first try"),
      message("m6", "new", "```section\ns2\n```\nDelay taught again", { replacesMessageId: "m5" }),
    ],
  })
  const { lessons } = (await conversations({ db }, { text: "leaky bucket" })) as { lessons: Array<Record<string, unknown>> }
  assert.deepEqual(lessons.map(({ sectionId, messageId }) => [sectionId, messageId]), [["s1", "m2"]])
  const near = (await conversations({ db }, { text: "holds tokens" })) as { lessons: Array<Record<string, unknown>> }
  assert.deepEqual(near.lessons.map(({ sectionId }) => sectionId), ["s1"], "an answer belongs to the section before it")
})

/** A practice question on a unit. */
const question = (id: string, text: string, more: object = {}): Row => ({
  _id: id,
  projectId: "open",
  unitId: "u1",
  conceptId: `k-${id}`,
  type: "single-choice",
  title: "Policing",
  question: text,
  options: [{ id: "a", text: "Yes" }, { id: "b", text: "No" }],
  correctOptionId: "a",
  body: "Because tokens run out.",
  createdAt: 1,
  ...more,
})

test("questions come without their answers, and never from an exam", async () => {
  const db = memoryDb({
    projects,
    learningItems: [
      question("q1", "What does a leaky bucket limit?"),
      question("q2", "What does a leaky bucket limit?", { origin: "exam" }),
      question("q3", "What does a leaky bucket limit?", { archivedAt: 1 }),
      question("q4", "What does a leaky bucket limit?", { projectId: "archived" }),
      question("q5", "What does a leaky bucket limit?", { unitId: undefined }),
    ],
  })
  const found = (await questions({ db }, { text: "leaky bucket" })) as Array<Record<string, unknown>>
  assert.deepEqual(found.map(({ itemId }) => itemId), ["q1"])
  const shown = JSON.stringify(found)
  for (const secret of ["correct", "explanation", "tokens run out"]) assert.ok(!shown.includes(secret), secret)
})

test("what is archived, long or not a learner's to open doesn't hide what is", async () => {
  /** Makes this many rows, best match first as the index gives them. */
  const many = (count: number, make: (index: number) => Row) => Array.from({ length: count }, (_, index) => make(index))
  const passage = (id: string, sourceId: string, projectId = "open"): Row => ({
    _id: id, projectId, sourceId, sourceFilename: `${sourceId}.pdf`, startOffset: 0, text: "A leaky bucket.", references: [],
  })
  const db = memoryDb({
    projects,
    sourceChunks: [...many(200, (i) => passage(`a${i}`, "old", "archived")), ...many(200, (i) => passage(`b${i}`, "book")), passage("c", "notes")],
    learningItems: [...many(200, (i) => question(`e${i}`, "A leaky bucket?", { origin: "exam" })), question("mine", "A leaky bucket?")],
    workspaceChats: [chat("away", { isArchived: true }), chat("kept")],
    workspaceChatMessages: [...many(200, (i) => message(`m${i}`, "away", "leaky bucket")), message("m900", "kept", "leaky bucket")],
  })
  const args = { text: "leaky bucket" }
  assert.deepEqual(((await files({ db }, args)) as Array<{ sourceId: string }>).map(({ sourceId }) => sourceId), ["book", "notes"])
  assert.deepEqual(((await questions({ db }, args)) as Array<{ itemId: string }>).map(({ itemId }) => itemId), ["mine"])
  const { chats } = (await conversations({ db }, args)) as { chats: Array<{ chatId: string }> }
  assert.deepEqual(chats.map(({ chatId }) => chatId), ["kept"])
})

test("a project's lesson is found however many newer chats it has", async () => {
  const later = Array.from({ length: 300 }, (_, index) => chat(`n${index}`, { isArchived: index % 3 === 0 }))
  const db = memoryDb({
    projects,
    workspaceChats: [chat("lesson", { purpose: "teach", unitId: "u1", title: "Traffic" }), ...later],
    workspaceChatMessages: [message("m1", "lesson", "```section\ns1\n```\nA leaky bucket"), message("m2", "n299", "leaky bucket")],
  })
  const found = (await conversations({ db }, { text: "leaky bucket", projectId: "open" })) as Record<"chats" | "lessons", Array<Record<string, unknown>>>
  assert.deepEqual([found.lessons.map(({ messageId }) => messageId), found.chats.map(({ messageId }) => messageId)], [["m1"], ["m2"]])
})

test("every section of a lesson is found, in one project as in all", async () => {
  const sections = Array.from({ length: 8 }, (_, index) => ({ id: `s${index}`, title: `Part ${index}` }))
  const own = Array.from({ length: 12 }, (_, index) => message(`m${index}`, "lesson", "leaky bucket?", { role: "user" }))
  const db = memoryDb({
    projects,
    workspaceChats: [chat("lesson", { purpose: "teach", unitId: "u1", title: "Traffic", teachOutline: { sections } })],
    workspaceChatMessages: [...own, ...sections.map(({ id }, index) => message(`m${20 + index}`, "lesson", `\`\`\`section\n${id}\n\`\`\`\nA leaky bucket`))],
  })
  for (const projectId of [undefined, "open"]) {
    const { lessons } = (await conversations({ db }, { text: "leaky bucket", projectId })) as { lessons: unknown[] }
    assert.equal(lessons.length, 8)
  }
})

test("a project's many lessons leave room for its chats", async () => {
  const ids = Array.from({ length: 40 }, (_, index) => `l${index}`)
  const db = memoryDb({
    projects,
    workspaceChats: [chat("c"), ...ids.map((id) => chat(id, { purpose: "teach", unitId: id }))],
    workspaceChatMessages: [message("m1", "c", "leaky bucket"), ...ids.flatMap((id) => Array.from({ length: 50 }, (_, index) => message(`${id}m${index}`, id, "leaky bucket")))],
  })
  const { chats } = (await conversations({ db }, { text: "leaky bucket", projectId: "open" })) as { chats: unknown[] }
  assert.equal(chats.length, 1)
})

test("long lessons with some of the words don't hide an older one with them all, or a chat", async () => {
  // As Convex does, the best match of a lesson comes first.
  const ids = Array.from({ length: 25 }, (_, index) => `l${index}`)
  const sections = Array.from({ length: 8 }, (_, index) => index)
  const long = { citations: [{ text: "x".repeat(80_000) }] }
  const db = memoryDb({
    projects,
    workspaceChats: [...ids.map((id) => chat(id, { purpose: "teach", unitId: id })), chat("c")],
    workspaceChatMessages: [
      ...ids.flatMap((id) => sections.map((index) => message(`${id}m${index}`, id, `\`\`\`section\ns${index}\n\`\`\`\n${id === "l0" && !index ? "sliding" : "congestion"} window`, long))),
      message("m9999", "c", "sliding window"),
    ],
  })
  type Result = { lessons: Array<{ unitId: string }>; chats: unknown[] }
  const exact = (await conversations({ db }, { text: "sliding window", projectId: "open" })) as Result
  assert.deepEqual([exact.lessons.map(({ unitId }) => unitId), exact.chats.length], [["l0"], 1])
})

test("chats with some of the words don't hide an older one with them all", async () => {
  /** Makes chats that say only one of the words, over and over, and an older one that says both. */
  const make = (count: number, each: number, lessons: number) => {
    const long = { citations: [{ text: "x".repeat(75_000) }] }
    const newer = Array.from({ length: count }, (_, index) => `n${index}`)
    const taught = Array.from({ length: lessons }, (_, index) => `l${index}`)
    return memoryDb({
      projects,
      workspaceChats: [chat("exact"), ...newer.map((id) => chat(id)), ...taught.map((id) => chat(id, { purpose: "teach", unitId: id }))],
      workspaceChatMessages: [
        message("m9999", "exact", "sliding window"),
        ...newer.flatMap((id) => Array.from({ length: each }, (_, index) => message(`${id}m${index}`, id, "congestion window"))),
        ...taught.flatMap((id) => Array.from({ length: 8 }, (_, index) => message(`${id}m${index}`, id, `\`\`\`section\ns${index}\n\`\`\`\ncongestion window`, long))),
      ],
    })
  }
  for (const [count, each, lessons] of [[70, 12, 0], [150, 6, 0], [25, 12, 25], [0, 0, 37], [0, 0, 110]]) {
    const { chats } = (await conversations({ db: make(count, each, lessons) }, { text: "sliding window", projectId: "open" })) as { chats: Array<{ chatId: string }> }
    assert.deepEqual(chats.map(({ chatId }) => chatId), ["exact"], `${count} chats of ${each}, ${lessons} lessons`)
  }
})

test("chats with some of the words don't crowd out a lesson's sections", async () => {
  const taught = Array.from({ length: 5 }, (_, index) => `l${index}`)
  const talked = Array.from({ length: 100 }, (_, index) => `n${index}`)
  const twelve = Array.from({ length: 12 }, (_, index) => index)
  const db = memoryDb({
    projects,
    workspaceChats: [...talked.map((id) => chat(id)), ...taught.map((id) => chat(id, { purpose: "teach", unitId: id }))],
    workspaceChatMessages: [
      ...talked.flatMap((id) => twelve.map((index) => message(`${id}m${index}`, id, "congestion window"))),
      ...taught.flatMap((id) => twelve.map((index) => message(`${id}m${index}`, id, `\`\`\`section\ns${index}\n\`\`\`\nsliding window`))),
    ],
  })
  const { lessons } = (await conversations({ db }, { text: "sliding window", projectId: "open" })) as { lessons: unknown[] }
  assert.equal(lessons.length, 60)
})

test("a project's many matching sections don't use up its chats' places", async () => {
  const ids = Array.from({ length: 20 }, (_, index) => `l${index}`)
  const db = memoryDb({
    projects,
    workspaceChats: [chat("c"), ...ids.map((id) => chat(id, { purpose: "teach", unitId: id }))],
    workspaceChatMessages: [
      message("m9999", "c", "leaky bucket"),
      ...ids.flatMap((id) => Array.from({ length: 8 }, (_, index) => message(`${id}m${index}`, id, `\`\`\`section\ns${index}\n\`\`\`\nleaky bucket`))),
    ],
  })
  const found = (await conversations({ db }, { text: "leaky bucket", projectId: "open" })) as { lessons: Array<{ unitId: string }>; chats: unknown[] }
  assert.equal(found.chats.length, 1)
  assert.equal(new Set(found.lessons.map(({ unitId }) => unitId)).size, 20, "every lesson is there")
})

test("one long chat doesn't hide the others", async () => {
  const db = memoryDb({
    projects,
    workspaceChats: [chat("long"), chat("short")],
    workspaceChatMessages: [...Array.from({ length: 300 }, (_, index) => message(`m${index}`, "long", "leaky bucket")), message("m900", "short", "leaky bucket")],
  })
  const { chats } = (await conversations({ db }, { text: "leaky bucket" })) as { chats: Array<{ chatId: string }> }
  assert.deepEqual(chats.map(({ chatId }) => chatId), ["long", "short"])
})

test("a search stops before it reads more than a query may", async () => {
  const saved = [{ providerEvents: [{ output: "x".repeat(900_000) }] }, { citations: [{ text: "x".repeat(900_000) }] }]
  const ids = Array.from({ length: 30 }, (_, index) => `c${index}`)
  const db = memoryDb({
    projects,
    workspaceChats: ids.map((id) => chat(id)),
    workspaceChatMessages: ids.map((id, index) => message(`m${index}`, id, "leaky bucket", saved[index % 2])),
  })
  for (const projectId of [undefined, "open"]) {
    const { chats } = (await conversations({ db }, { text: "leaky bucket", projectId })) as { chats: unknown[] }
    assert.equal(chats.length, 9, "nine replies are over eight million bytes, whatever is saved on them")
  }
})

test("a question opened from search is asked first, and one that has gone is ignored", async () => {
  const tables = {
    units: [{ _id: "u1", projectId: "open", title: "Traffic" }],
    learningItems: ["q1", "q2", "q3", "q4"].map((id) => question(id, `About ${id}?`)),
    conceptReviews: [],
  }
  const args = { projectId: "open", unitId: "u1", now: 10, limit: 3 }
  /** Lists the questions of a drill. */
  const asked = async (firstItemId?: string) =>
    ((await drill({ db: memoryDb(tables) }, { ...args, firstItemId })) as Array<{ itemId: string }>).map(({ itemId }) => itemId)
  const usual = await asked()
  const wanted = ["q1", "q2", "q3", "q4"].find((id) => !usual.includes(id))!
  const opened = await asked(wanted)
  assert.equal(opened[0], wanted)
  assert.equal(new Set(opened).size, 3)
  assert.deepEqual(await asked("gone"), usual)
})

test("words said across a few lines are found where they start", () => {
  const lines = ["Welcome back.", "The leaky", "bucket limits a sender.", "Goodbye."].map((text, index) => ({ startSeconds: index * 5, text }))
  assert.equal(whereSaid(lines, "leaky bucket")?.seconds, 5)
  assert.equal(whereSaid(lines, "welcome goodbye"), null, "too far apart to be about both")
  assert.equal(whereSaid(lines, "traffic sender", "Traffic")?.seconds, 10, "its title can have one of the words")
  assert.equal(whereSaid(lines, "traffic", "Traffic"), null, "a title alone is found by name instead")
  assert.equal(whereSaid([], "leaky"), null)
})
