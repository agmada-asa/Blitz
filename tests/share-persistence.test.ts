/**
 * Runs the database side of sharing on an in-memory database: a unit is read,
 * added to another project, and its lesson taught there without the tutor.
 */
import assert from "node:assert/strict"
import { test } from "node:test"

import { shareLesson, type SharedMessage } from "../lib/share/lesson.ts"
import { TEACH_QUICK_REPLIES } from "../lib/teach.ts"

type Row = { _id: string; _creationTime: number; table: string; [field: string]: unknown }
type Handler = (ctx: unknown, args: Record<string, unknown>) => Promise<unknown>
type Range = { field: string; test: (value: unknown) => boolean }

/** An in-memory stand-in for Convex's database, with the index ranges sharing uses. */
class MemoryDb {
  rows = new Map<string, Row>()
  next = 0

  /** Finds a row. */
  async get(id: string) {
    return this.rows.get(id) ?? null
  }

  /** Adds a row. */
  async insert(table: string, fields: Record<string, unknown>) {
    const _id = `${table}:${this.next++}`
    this.rows.set(_id, { _id, _creationTime: this.next, table, ...fields })
    return _id
  }

  /** Changes a row, dropping fields set to undefined as Convex does. */
  async patch(id: string, fields: Record<string, unknown>) {
    const row = this.rows.get(id)
    assert.ok(row, `Patch of missing ${id}`)
    for (const [field, value] of Object.entries(fields)) {
      if (value === undefined) delete row[field]
      else row[field] = value
    }
  }

  /** Removes a row. */
  async delete(id: string) {
    assert.ok(this.rows.delete(id), `Delete of missing ${id}`)
  }

  /** Lists a table. */
  table(table: string) {
    return [...this.rows.values()].filter((row) => row.table === table)
  }

  /** Starts a read. Rows come in the order of the index's last field when it is a time or an order. */
  query(table: string) {
    const ranges: Range[] = []
    let by = "_creationTime"
    let backwards = false
    const read = () => {
      const found = this.table(table).filter((row) => ranges.every(({ field, test }) => test(row[field])))
      found.sort((a, b) => Number(a[by] ?? 0) - Number(b[by] ?? 0) || a._creationTime - b._creationTime)
      return backwards ? found.reverse() : found
    }
    const q = Object.fromEntries(
      (["eq", "gt", "gte", "lt", "lte"] as const).map((name) => [
        name,
        (field: string, value: never) => {
          const compare = {
            eq: (a: never) => a === value,
            gt: (a: never) => a > value,
            gte: (a: never) => a >= value,
            lt: (a: never) => a < value,
            lte: (a: never) => a <= value,
          }
          ranges.push({ field, test: compare[name] as (value: unknown) => boolean })
          return q
        },
      ])
    )
    const cursor = {
      withIndex: (name: string, build?: (range: unknown) => unknown) => {
        by = ["createdAt", "updatedAt", "startedAt", "order", "ordinal"].find((field) => name.endsWith(field)) ?? by
        build?.(q)
        return cursor
      },
      order: (direction: string) => {
        backwards = direction === "desc"
        return cursor
      },
      collect: async () => read(),
      take: async (count: number) => read().slice(0, count),
      first: async () => read()[0] ?? null,
      unique: async () => read()[0] ?? null,
      async *[Symbol.asyncIterator]() {
        yield* read()
      },
    }
    return cursor
  }
}

/** Loads the Convex modules, which import each other without extensions. */
async function load() {
  type Next = (specifier: string, context: unknown) => { url: string }
  const { registerHooks } = (await import("node:module")) as unknown as {
    registerHooks: (hooks: { resolve: (specifier: string, context: unknown, next: Next) => { url: string } }) => {
      deregister: () => void
    }
  }
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      try {
        return next(specifier, context)
      } catch (error) {
        if (specifier.startsWith("."))
          for (const suffix of [".js", ".ts"])
            try {
              return next(specifier + suffix, context)
            } catch {
              // Try the next extension.
            }
        throw error
      }
    },
  })
  try {
    /** Loads a module's functions as plain handlers. */
    const handlers = async (path: string) => {
      const loaded = (await import(path)) as Record<string, { _handler?: Handler }>
      return Object.fromEntries(
        Object.entries(loaded).flatMap(([name, fn]) => (fn?._handler ? [[name, fn._handler]] : []))
      ) as Record<string, Handler>
    }
    return {
      sharing: await handlers("../convex/sharing.ts"),
      received: await handlers("../convex/receivedLessons.ts"),
      units: await handlers("../convex/units.ts"),
    }
  } finally {
    hooks.deregister()
  }
}

const outline = {
  title: "Packets",
  sections: [
    { id: "s1", title: "Layers", concepts: ["Layering"] },
    { id: "s2", title: "Delay" },
  ],
}

/** Makes a project with a unit, one source and a lesson that has only its first section. */
async function sender(db: MemoryDb) {
  const projectId = await db.insert("projects", { title: "Networks", createdAt: 1 })
  const unitId = await db.insert("units", { projectId, title: "Packets", order: 1, createdAt: 1, updatedAt: 1 })
  const sourceId = await db.insert("sources", {
    projectId,
    unitId,
    filename: "week 1.pdf",
    kind: "pdf",
    extractedText: "Routers store packets.",
    status: "ready",
    contentHash: "a".repeat(64),
    createdAt: 1,
  })
  const chatId = await db.insert("workspaceChats", {
    projectId,
    unitId,
    purpose: "teach",
    title: "Teach: Packets",
    teachOutline: outline,
    status: "idle",
    updatedAt: 1,
  })
  const opening = `\`\`\`outline\n${JSON.stringify(outline)}\n\`\`\`\n\n\`\`\`precheck\n\`\`\`\n\nWhat do you know?`
  const citation = { id: "c1", filename: "week 1.pdf", label: "Page 1", text: "Routers store packets.", startOffset: 0, endOffset: 22, sourceId, projectId }
  for (const [index, [role, content]] of [
    ["user", TEACH_QUICK_REPLIES.start],
    ["assistant", opening],
    ["user", TEACH_QUICK_REPLIES.precheckDone],
    ["assistant", "```section\ns1\n```\n\nLayers [Page 1](citation:c1)."],
  ].entries())
    await db.insert("workspaceChatMessages", {
      chatId,
      role,
      content,
      clientMessageId: `m${index}`,
      status: "completed",
      createdAt: index + 1,
      updatedAt: index + 1,
      ...(index === 3 ? { citations: [citation] } : {}),
    })
  return { projectId, unitId, sourceId }
}

test("a unit read from one project teaches its written section in another, with no tutor", async () => {
  const { sharing, received, units } = await load()
  const db = new MemoryDb()
  const ctx = {
    db,
    scheduler: { runAfter: async () => undefined },
    runMutation: (_fn: unknown, args: Record<string, unknown>) => units.recordTeachProgress(ctx, args),
  }
  const from = await sender(db)

  const project = (await sharing.project(ctx, { projectId: from.projectId })) as {
    sources: Array<{ id: string; unitIds: string[]; textLength: number }>
  }
  assert.deepEqual(project.sources[0].unitIds, [from.unitId])
  assert.equal(project.sources[0].textLength, 22)
  const read = (await sharing.lesson(ctx, { unitId: from.unitId })) as {
    outline: typeof outline
    messages: SharedMessage[]
    waiting: []
  }
  const lesson = shareLesson(read.outline, read.messages, new Map([[from.sourceId, "s1"]]), read.waiting)
  assert.equal(lesson.sections.length, 1)

  const projectId = await db.insert("projects", { title: "Mine", createdAt: 2 })
  const [unitId] = (await sharing.addUnits(ctx, { projectId, titles: ["Packets"] })) as string[]
  const added = (await sharing.addSource(ctx, {
    projectId,
    unitIds: [unitId],
    filename: "week 1.pdf",
    kind: "pdf",
    reference: false,
    text: "Routers store packets.",
    fingerprint: "share:1",
  })) as { sourceId: string; created: boolean }
  assert.equal(added.created, true)
  const again = (await sharing.addSource(ctx, {
    projectId,
    unitIds: [unitId],
    filename: "copy.pdf",
    kind: "pdf",
    reference: false,
    text: "Routers store packets.",
    fingerprint: "share:1",
  })) as { sourceId: string; created: boolean; joined: string[] }
  assert.deepEqual(again, { sourceId: added.sourceId, created: false, joined: [] })

  // A file that couldn't be read here isn't in the lesson, so it's new once it can be.
  await sharing.addSource(ctx, {
    projectId,
    unitIds: [unitId],
    filename: "week 1.key",
    kind: "text",
    reference: false,
    text: "",
    fingerprint: "share:2",
  })
  const chatId = (await sharing.addLesson(ctx, { unitId, outline, opening: lesson.opening })) as string
  assert.deepEqual((await db.get(chatId))!.teachCoveredSourceIds, [added.sourceId])
  await sharing.addLessonPart(ctx, { chatId, sectionId: "s1", content: lesson.sections[0].content, citations: [] })
  await assert.rejects(sharing.addLessonPart(ctx, { chatId, sectionId: "s9", content: "x", citations: [] }))

  const shown = (await received.next(ctx, { chatId, clientMessageId: "n1", message: TEACH_QUICK_REPLIES.skipPrecheck })) as {
    sectionId: string
  } | null
  assert.equal(shown?.sectionId, "s1")
  const chat = (await db.get(chatId))!
  assert.deepEqual(chat.teachTaughtSectionIds, ["s1"])
  const messages = db.table("workspaceChatMessages").filter((row) => row.chatId === chatId)
  assert.match(String(messages.at(-1)!.content), /Layers/)
  // The second section wasn't in the file, so the tutor writes it.
  assert.equal(await received.next(ctx, { chatId, clientMessageId: "n2", message: TEACH_QUICK_REPLIES.next }), null)
  // The same request twice adds one reply.
  assert.equal(await received.next(ctx, { chatId, clientMessageId: "n1", message: TEACH_QUICK_REPLIES.skipPrecheck }), null)
})

test("a failed turn doesn't hold up a section the file came with", async () => {
  const { sharing, received, units } = await load()
  const db = new MemoryDb()
  const ctx = {
    db,
    scheduler: { runAfter: async () => undefined },
    runMutation: (_fn: unknown, args: Record<string, unknown>) => units.recordTeachProgress(ctx, args),
  }
  const { unitId } = await sender(db)
  const chatId = (await sharing.addLesson(ctx, { unitId, outline, opening: "x" })) as string
  const content = "```section\ns1\n```\n\nLayers."
  await sharing.addLessonPart(ctx, { chatId, sectionId: "s1", content, citations: [] })
  const skip = { chatId, clientMessageId: "n1", message: TEACH_QUICK_REPLIES.skipPrecheck }
  Object.assign(db.rows.get(chatId)!, { status: "running" })
  assert.equal(await received.next(ctx, skip), null)
  Object.assign(db.rows.get(chatId)!, { status: "failed", lastError: "Offline" })
  assert.ok(await received.next(ctx, skip))
  const chat = (await db.get(chatId))!
  assert.equal(chat.status, "idle")
  assert.equal(chat.lastError, undefined)
})

test("a file the project keeps as a reference stays one, whatever happens to the addition", async () => {
  const { sharing } = await load()
  const db = new MemoryDb()
  const ctx = { db, scheduler: { runAfter: async () => undefined } }
  const { projectId, unitId } = await sender(db)
  const book = await db.insert("sources", {
    projectId,
    filename: "book.pdf",
    kind: "pdf",
    role: "reference",
    extractedText: "All of it.",
    status: "ready",
    importFingerprint: "share:book",
    createdAt: 1,
  })
  const added = (await sharing.addSource(ctx, {
    projectId,
    unitIds: [unitId],
    filename: "book.pdf",
    kind: "pdf",
    reference: false,
    text: "All of it.",
    fingerprint: "share:book",
  })) as { sourceId: string; joined: string[] }
  assert.deepEqual(added, { sourceId: book, created: false, joined: [] })
  await sharing.leaveUnits(ctx, { sourceId: book, unitIds: added.joined })
  assert.equal(db.rows.get(book)!.role, "reference")
})

test("undoing an addition leaves the project as it was", async () => {
  const { sharing } = await load()
  const db = new MemoryDb()
  const ctx = { db, scheduler: { runAfter: async () => undefined } }
  const { projectId, unitId: own, sourceId } = await sender(db)
  const before = JSON.stringify([...db.rows.values()])
  const [unitId] = (await sharing.addUnits(ctx, { projectId, titles: ["Packets"] })) as string[]
  const joined = (await sharing.addSource(ctx, {
    projectId,
    unitIds: [unitId],
    filename: "week 1.pdf",
    kind: "pdf",
    reference: false,
    text: "Routers store packets.",
    fingerprint: "share:1",
    hash: "a".repeat(64),
  })) as { sourceId: string; joined: string[] }
  assert.equal(joined.sourceId, sourceId)
  const chatId = (await sharing.addLesson(ctx, { unitId, outline, opening: "x" })) as string
  await sharing.addLessonPart(ctx, { chatId, sectionId: "s1", content: "x", citations: [] })
  const good = { concept: "Delay", type: "true-false", question: "Is it?", options: [], correctOptionIds: ["true"], explanation: "" }
  const keyless = { ...good, type: "single-choice", correctOptionIds: ["z"], options: [{ id: "a", text: "A" }] }
  assert.equal(await sharing.addQuestions(ctx, { unitId, questions: [good, keyless], recaps: [] }), 1)
  // Marked, so notifications don't announce it as questions written here.
  assert.deepEqual(db.table("questionGenerations").map((run) => run.received), [true])

  await sharing.leaveUnits(ctx, { sourceId, unitIds: joined.joined })
  await sharing.undoUnit(ctx, { unitId })
  const source = db.rows.get(sourceId)!
  delete source.unitAddedAt
  assert.equal(source.unitId, own)
  assert.equal(JSON.stringify([...db.rows.values()]), before)
})
