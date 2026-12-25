/**
 * The Review route reads a page in parts (`lib/server/review-feed.ts`) so no
 * query holds a whole account. These run both it and the single
 * `practice.feed` query over random accounts, with the real handlers over an
 * in-memory database, and require the same cards in the same order: ties,
 * recaps, items already seen, several pages, a module filter and archived
 * modules. They also cover an item deleted while a page is being read.
 */
import assert from "node:assert/strict"
import test from "node:test"

import type { ConvexHttpClient } from "convex/browser"
import { getFunctionName } from "convex/server"
import type { FeedCard } from "../lib/learning/client-contracts.ts"
import type { ReviewFeedPage, ReviewFeedRequest } from "../lib/server/review-feed.ts"

/** A stored document. */
type Row = Record<string, unknown> & { _id: string; _creationTime: number }
/** A Convex handler called with the in-memory reader. */
type Handler = (ctx: { db: MemoryDb }, args: Record<string, unknown>) => Promise<unknown>

/** The fields each index orders by after its equality match; creation order breaks ties. */
const INDEX_ORDER: Record<string, string> = { by_project_order: "order", by_project_dueAt: "dueAt" }

/** Just enough of Convex's reader, with its index and creation ordering. */
class MemoryDb {
  tables: Record<string, Row[]> = {}
  private created = 0
  /** Stores a row; rows keep their creation order. */
  seed(table: string, data: Record<string, unknown>) {
    const rows = (this.tables[table] ??= [])
    const row = { ...data, _id: `${table}:${this.created}`, _creationTime: this.created }
    this.created += 1
    rows.push(row)
    return row._id
  }
  /** Removes a row by ID. */
  delete(id: string) {
    for (const [table, rows] of Object.entries(this.tables))
      this.tables[table] = rows.filter((row) => row._id !== id)
  }
  /** Reads one row. */
  async get(id: string) {
    return this.tables[id.split(":")[0]]?.find((row) => row._id === id) ?? null
  }
  /** Test IDs start with their table's name. */
  normalizeId(table: string, id: string) {
    return id.startsWith(`${table}:`) ? id : null
  }
  /** A whole table, or an equality match on an index. */
  query(table: string) {
    const conditions: Array<[string, unknown]> = []
    let order: string | undefined
    const range = {
      eq: (field: string, value: unknown) => (conditions.push([field, value]), range),
    }
    const chain = {
      withIndex: (name: string, build: (q: typeof range) => unknown) => {
        order = INDEX_ORDER[name]
        build(range)
        return chain
      },
      collect: async () => {
        const rows = (this.tables[table] ?? []).filter((row) =>
          conditions.every(([field, value]) => row[field] === value)
        )
        const key = order
        return key ? rows.sort((a, b) => Number(a[key]) - Number(b[key])) : rows
      },
    }
    return chain
  }
}

/** Loads the Convex handlers and the server reader, resolving extensionless imports. */
async function load() {
  type Resolve = (specifier: string, context: unknown) => { url: string }
  const { registerHooks } = (await import("node:module")) as unknown as {
    registerHooks: (hooks: {
      resolve: (specifier: string, context: unknown, next: Resolve) => { url: string }
    }) => { deregister: () => void }
  }
  const hook = registerHooks({
    resolve(specifier, context, next) {
      try {
        return next(specifier, context)
      } catch (error) {
        if (specifier.startsWith("."))
          for (const suffix of [".js", ".ts"]) {
            try {
              return next(specifier + suffix, context)
            } catch {
              /* Try the next extension. */
            }
          }
        throw error
      }
    },
  })
  try {
    const practice = (await import("../convex/practice.ts")) as unknown as Record<string, { _handler: Handler }>
    const server = await import("../lib/server/review-feed.ts")
    return { practice, read: server.readReviewFeedPage }
  } finally {
    hook.deregister()
  }
}

/**
 * A client that runs queries against the in-memory database, copying results as
 * the wire would, with a hook before each call.
 */
function clientFor(
  db: MemoryDb,
  practice: Record<string, { _handler: Handler }>,
  before: (name: string, args: Record<string, unknown>) => void = () => {}
): ConvexHttpClient {
  return {
    query: async (reference: never, args: Record<string, unknown>) => {
      const name = getFunctionName(reference).split(":")[1]
      before(name, args)
      return JSON.parse(JSON.stringify(await practice[name]._handler({ db }, args)))
    },
  } as unknown as ConvexHttpClient
}

/** Small deterministic generator so a failing round can be replayed. */
function generator(seed: number) {
  return (range: number) => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    return Math.floor(seed / 65_536) % range
  }
}

/**
 * Builds a random account. Creation times, orders and due dates come from small
 * ranges so ties are common, units of different modules interleave, and unit
 * order differs from creation order.
 */
function account(random: (range: number) => number) {
  const db = new MemoryDb()
  const projects = Array.from({ length: 1 + random(5) }, (_, index) =>
    db.seed("projects", { title: `Module ${index}`, ...(random(6) === 0 ? { archivedAt: 1 } : {}) })
  )
  const units = Array.from({ length: random(12) }, (_, index) => {
    const projectId = projects[random(projects.length)]
    return {
      projectId,
      id: db.seed("units", {
        projectId,
        title: `Unit ${index}`,
        order: random(100),
        ...(random(5) ? { startedAt: 1 } : {}),
      }),
    }
  })
  const concepts = new Map(projects.map((id) => [id, Array.from({ length: 1 + random(5) }, () => db.seed("concepts", {}))]))
  for (let count = units.length ? random(90) : 0; count > 0; count -= 1) {
    const unit = units[random(units.length)]
    const conceptId = concepts.get(unit.projectId)![random(concepts.get(unit.projectId)!.length)]
    const kind = random(10)
    const answered = random(3)
    db.seed("learningItems", {
      projectId: unit.projectId,
      unitId: unit.id,
      conceptId,
      sourceIds: [],
      title: "Item",
      body: "Recap text",
      createdAt: random(4),
      type: kind === 0 ? "explain" : "true-false",
      ...(kind === 0 ? {} : { question: "Is it?", correctAnswer: true }),
      ...(kind === 1 ? { origin: "exam" } : {}),
      ...(random(12) === 0 ? { archivedAt: 1 } : {}),
      ...(answered ? { lastOutcome: answered === 1 ? "incorrect" : "correct", lastAnsweredAt: random(4) } : {}),
    })
  }
  for (const [projectId, ids] of concepts)
    for (const conceptId of ids) {
      if (!random(3)) continue
      const attemptCount = random(5)
      const correctCount = random(attemptCount + 1)
      db.seed("conceptReviews", {
        projectId,
        conceptId,
        attemptCount,
        correctCount,
        consecutiveCorrect: random(correctCount + 1),
        lastOutcome: random(2) ? "correct" : "incorrect",
        dueAt: random(20),
      })
    }
  return { db, projects }
}

/** The single query's answer, copied as the wire would, without its unused fields. */
async function single(
  db: MemoryDb,
  practice: Record<string, { _handler: Handler }>,
  request: ReviewFeedRequest
): Promise<ReviewFeedPage> {
  return JSON.parse(JSON.stringify(await practice.feed._handler({ db }, request))) as ReviewFeedPage
}

test("reading in parts returns the single query's pages on random accounts", async () => {
  const { practice, read } = await load()
  const random = generator(5)
  const totals = { pages: 0, cards: 0, recaps: 0, rounds: 0, filtered: 0 }
  for (let round = 0; round < 600; round += 1) {
    const { db, projects } = account(random)
    const projectId = random(3) === 0 ? (projects[random(projects.length)] as never) : undefined
    const limit = 1 + random(12)
    let seen: string[] = []
    let position = 0
    for (let page = 0; page < 6; page += 1) {
      const request = { projectId, seen, position, limit, now: random(20) }
      const expected = await single(db, practice, request)
      const actual = await read(clientFor(db, practice), request)
      assert.deepEqual(actual, expected, `round ${round}, page ${page}`)
      totals.pages += 1
      totals.cards += actual.cards.length
      totals.recaps += actual.cards.filter((card: FeedCard) => card.type === "explain").length
      totals.filtered += projectId ? 1 : 0
      totals.rounds += actual.cards.some((card) => seen.includes(card.id)) ? 1 : 0
      seen = [...seen, ...actual.cards.map((card) => card.id)].slice(-30)
      position += actual.cards.length
    }
  }
  // The accounts must actually exercise what is being compared.
  for (const [name, count] of Object.entries(totals)) assert.ok(count > 200, `${name}: ${count}`)
})

test("an item deleted between ranking and reading is replaced, not dropped", async () => {
  const { practice, read } = await load()
  const random = generator(9)
  let deleted = 0
  for (let round = 0; round < 200; round += 1) {
    const { db } = account(random)
    const request = { seen: [], position: 0, limit: 1 + random(8), now: 10 }
    const before = await single(db, practice, request)
    if (!before.cards.length) continue
    const victim = before.cards[random(before.cards.length)].id
    let pending = true
    const client = clientFor(db, practice, (name) => {
      if (name !== "feedCards" || !pending) return
      pending = false
      db.delete(victim)
    })
    const actual = await read(client, request)
    assert.deepEqual(actual, await single(db, practice, request), `round ${round}`)
    assert.ok(!actual.cards.some((card) => card.id === victim))
    deleted += 1
  }
  assert.ok(deleted > 60, `only ${deleted} deletions`)
})

test("a unit with more questions than one list may hold is read in parts", async () => {
  const { practice, read } = await load()
  const db = new MemoryDb()
  const projectId = db.seed("projects", { title: "Module" })
  const unitId = db.seed("units", { projectId, title: "Unit", order: 1, startedAt: 1 })
  const conceptId = db.seed("concepts", {})
  for (let index = 0; index < 8_300; index += 1)
    db.seed("learningItems", {
      projectId, unitId, conceptId, sourceIds: [], title: "Item", body: "", createdAt: index,
      type: "true-false", question: "Is it?", correctAnswer: true,
    })
  const parts = (await practice.feedCandidates._handler({ db }, { projectId })) as Array<{ questions: unknown[] }>
  assert.deepEqual(parts.map((part) => part.questions.length), [8_000, 300])
  const request = { seen: [], position: 0, limit: 10, now: 1 }
  assert.deepEqual(await read(clientFor(db, practice), request), await single(db, practice, request))
})

test("a database still on the previous version's functions serves the page from its one query", async () => {
  const { practice, read } = await load()
  const { db } = account(generator(3))
  const request = { seen: [], position: 0, limit: 5, now: 1 }
  const client = (message: string) =>
    clientFor(db, practice, (name) => {
      if (name !== "feed") throw new Error(message)
    })
  assert.deepEqual(
    await read(client("Could not find public function for 'practice:feedModules'"), request),
    await single(db, practice, request)
  )
  await assert.rejects(read(client("fetch failed"), request), /fetch failed/)
})

test("ranking reads depend only on the module, so later pages can be cached", async () => {
  const { practice, read } = await load()
  const { db } = account(generator(3))
  /** Arguments of every ranking read, per page. */
  const pages: string[][] = []
  for (const request of [
    { seen: [], position: 0, limit: 5, now: 1 },
    { seen: ["learningItems:40"], position: 5, limit: 5, now: 99 },
  ]) {
    const calls: string[] = []
    await read(
      clientFor(db, practice, (name, args) => {
        if (name === "feedCandidates" || name === "feedModules") calls.push(`${name} ${JSON.stringify(args)}`)
      }),
      request
    )
    pages.push(calls.sort())
  }
  assert.ok(pages[0].length > 1)
  assert.deepEqual(pages[1], pages[0])
})
