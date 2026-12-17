/**
 * Regression tests for the Review feed and the Study and Test decks, run
 * against the real Convex handlers with a small in-memory reader:
 *
 * - Review card keys keep growing past the 300 IDs a cursor remembers, for a
 *   one-question deck and a large deck with recaps, and older cursors work.
 * - A retried page adds nothing twice, and the screen keeps a bounded history.
 * - Archived questions (last source removed) stay out of Study and Test decks.
 * - A sparse deck follows its cursor instead of restarting, and Keep looking
 *   on a short test adds later questions without losing or repeating any.
 * - Drill ranking returns the same order as the previous implementation.
 */

import assert from "node:assert/strict"
import test from "node:test"

import { selectDrillQuestions, type DrillCandidate } from "../lib/drill.ts"
import type { FeedCard, FeedResponse } from "../lib/learning/client-contracts.ts"
import {
  MAX_RETAINED_CARDS,
  mergeFeedResponses,
  trimFeedCards,
} from "../lib/learning/review-feed.ts"
import {
  collectSessionDeck,
  type SessionQuestion,
  type SessionQuestionPage,
} from "../lib/learning/session-contracts.ts"
import {
  advanceFeedCursor,
  decodeFeedCursor,
  encodeFeedCursor,
  LearningApiError,
  MAX_FEED_SEEN,
} from "../lib/server/learning-api.ts"

/** A stored document in the in-memory tables. */
type Row = Record<string, unknown> & { _id: string }
/** A Convex handler called with the in-memory reader. */
type Handler = (ctx: { db: ReturnType<typeof memoryDb> }, args: Record<string, unknown>) => Promise<unknown>

/**
 * Builds the smallest Convex-like reader the feed and deck queries use:
 * whole-table and equality-index queries with `collect`, `order().first()`
 * and `paginate`, plus `get` by ID. Rows come back in insertion order.
 */
function memoryDb(tables: Record<string, Row[]>) {
  /** Wraps a row list in the query methods the handlers call. */
  const results = (rows: Row[]) => ({
    collect: async () => rows,
    order: () => ({ first: async () => rows.at(-1) ?? null }),
    paginate: async ({ numItems, cursor }: { numItems: number; cursor: string | null }) => {
      const start = cursor ? Number(cursor) : 0
      const end = Math.min(rows.length, start + numItems)
      return { page: rows.slice(start, end), isDone: end >= rows.length, continueCursor: String(end) }
    },
  })
  return {
    get: async (id: string) =>
      Object.values(tables)
        .flat()
        .find((row) => row._id === id) ?? null,
    query: (table: string) => ({
      ...results(tables[table] ?? []),
      withIndex: (
        _index: string,
        range: (q: { eq: (field: string, value: unknown) => unknown }) => unknown
      ) => {
        const conditions: Array<[string, unknown]> = []
        const builder = {
          eq: (field: string, value: unknown) => {
            conditions.push([field, value])
            return builder
          },
        }
        range(builder)
        return results(
          (tables[table] ?? []).filter((row) =>
            conditions.every(([field, value]) => row[field] === value)
          )
        )
      },
    }),
  }
}

/** Loads Convex handlers from a module, resolving extensionless local imports. */
async function convexHandlers<Name extends string>(
  path: string,
  names: Name[]
): Promise<Record<Name, Handler>> {
  type ResolveContext = { conditions: string[]; parentURL?: string }
  type ResolveResult = { url: string; format?: string }
  const { registerHooks } = (await import("node:module")) as unknown as {
    registerHooks: (hooks: {
      resolve: (
        specifier: string,
        context: ResolveContext,
        next: (specifier: string, context: ResolveContext) => ResolveResult
      ) => ResolveResult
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
    const exports = (await import(path)) as Record<string, { _handler: Handler }>
    return Object.fromEntries(names.map((name) => [name, exports[name]._handler])) as Record<Name, Handler>
  } finally {
    hook.deregister()
  }
}

/** A synthetic single-choice question in unit `u1` of project `p1`. */
function question(id: string, conceptId: string, extra: Partial<Row> = {}): Row {
  return {
    _id: id,
    projectId: "p1",
    unitId: "u1",
    conceptId,
    type: "single-choice",
    title: id,
    question: `Question ${id}?`,
    options: [
      { id: "a", text: "A" },
      { id: "b", text: "B" },
    ],
    correctOptionIds: ["a"],
    sourceIds: ["s1"],
    order: 0,
    createdAt: 1,
    ...extra,
  }
}

/** A synthetic recap card on a concept. */
function recap(id: string, conceptId: string): Row {
  return {
    _id: id,
    projectId: "p1",
    unitId: "u1",
    conceptId,
    type: "explain",
    title: `Recap ${id}`,
    body: "A short reminder.",
    sourceIds: ["s1"],
    order: 0,
    createdAt: 1,
  }
}

/** One started unit holding the given items, with a weak review on concept `c0`. */
function feedProject(items: Row[]) {
  const concepts = [...new Set(items.map((item) => String(item.conceptId)))]
  return memoryDb({
    projects: [{ _id: "p1", title: "Synthetic module" }],
    units: [{ _id: "u1", projectId: "p1", title: "Week 1", order: 0, startedAt: 1 }],
    concepts: concepts.map((id) => ({ _id: id, projectId: "p1", unitId: "u1", title: id })),
    learningItems: items,
    conceptReviews: [
      {
        _id: "r-c0",
        projectId: "p1",
        conceptId: "c0",
        attemptCount: 1,
        correctCount: 0,
        consecutiveCorrect: 0,
        lastOutcome: "incorrect",
        dueAt: 0,
      },
    ],
  })
}

/**
 * Pages through the feed the way `fetchLearningFeed` does, starting from an
 * optional raw cursor, and merges the pages as the Review screen does.
 * @returns Every card in order and the merged screen state.
 */
async function runFeed(
  db: ReturnType<typeof memoryDb>,
  pages: number,
  limit: number,
  startCursor?: string
) {
  const { feed } = await convexHandlers("../convex/practice.ts", ["feed"])
  let raw = startCursor
  let screen: FeedResponse | null = null
  const cards: FeedCard[] = []
  for (let page = 0; page < pages; page += 1) {
    const cursor = decodeFeedCursor(raw)
    const result = (await feed(
      { db },
      { seen: cursor.seen, position: cursor.position, limit, now: 10 }
    )) as FeedResponse
    cards.push(...result.cards)
    screen = mergeFeedResponses(screen, { ...result, continueCursor: null })
    raw = encodeFeedCursor(advanceFeedCursor(cursor, result.cards.map((card) => card.id)))
  }
  return { cards, screen: screen!, cursor: raw! }
}

test("a one-question deck keeps adding cards past the 300 IDs a cursor holds", async () => {
  const { cards, screen, cursor } = await runFeed(feedProject([question("q1", "c1")]), 305, 1)
  assert.equal(cards.length, 305)
  assert.equal(new Set(cards.map((card) => card.key)).size, 305)
  assert.equal(cards[300].key, "q1:300")
  assert.equal(cards[304].key, "q1:304")
  assert.equal(screen.cards.length, 305)
  const decoded = decodeFeedCursor(cursor)
  assert.equal(decoded.position, 305)
  assert.equal(decoded.seen.length, MAX_FEED_SEEN)
})

test("a large deck with recaps keeps unique keys over more than 300 cards", async () => {
  const items: Row[] = []
  for (let index = 0; index < 340; index += 1)
    items.push(question(`q${index}`, `c${index % 40}`, { createdAt: index }))
  for (let concept = 0; concept < 40; concept += 1) items.push(recap(`x${concept}`, `c${concept}`))
  const { cards, screen } = await runFeed(feedProject(items), 15, 30)
  assert.ok(cards.length > 400, `expected over 400 cards, got ${cards.length}`)
  assert.ok(cards.some((card) => card.type === "explain"), "recaps are placed")
  assert.equal(new Set(cards.map((card) => card.key)).size, cards.length)
  assert.equal(screen.cards.length, cards.length)
  // Keys count up from zero in feed order, recaps included.
  assert.deepEqual(
    cards.map((card) => Number(card.key!.split(":")[1])),
    cards.map((_, index) => index)
  )
})

test("an older plain-list cursor still loads and continues from its length", async () => {
  const oldCursor = Buffer.from(JSON.stringify(Array.from({ length: 300 }, () => "q1"))).toString(
    "base64url"
  )
  assert.deepEqual(decodeFeedCursor(oldCursor).position, 300)
  const { cards } = await runFeed(feedProject([question("q1", "c1")]), 3, 1, oldCursor)
  assert.deepEqual(
    cards.map((card) => card.key),
    ["q1:300", "q1:301", "q1:302"]
  )
})

test("an older caller without a position still gets the old keys", async () => {
  const { feed } = await convexHandlers("../convex/practice.ts", ["feed"])
  const result = (await feed(
    { db: feedProject([question("q1", "c1")]) },
    { seen: ["q1", "q1"], limit: 1, now: 10 }
  )) as FeedResponse
  assert.equal(result.cards[0].key, "q1:2")
})

test("a cursor with a very large position keeps advancing", async () => {
  const start = encodeFeedCursor({ position: 1_000_000_000, seen: [] })
  const { cards } = await runFeed(feedProject([question("q1", "c1")]), 3, 1, start)
  assert.deepEqual(
    cards.map((card) => card.key),
    ["q1:1000000000", "q1:1000000001", "q1:1000000002"]
  )
})

test("malformed cursors and positions are rejected", async () => {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
  for (const bad of [
    "not json",
    encode({ p: 1, s: ["a", "b"] }),
    encode({ p: -1, s: [] }),
    encode({ p: 1.5, s: [] }),
    encode({ p: 2, s: [""] }),
    encode(Array.from({ length: MAX_FEED_SEEN + 1 }, () => "a")),
  ])
    assert.throws(
      () => decodeFeedCursor(bad),
      (error: unknown) => error instanceof LearningApiError && error.status === 400
    )
  const { feed } = await convexHandlers("../convex/practice.ts", ["feed"])
  await assert.rejects(
    feed({ db: feedProject([question("q1", "c1")]) }, { seen: [], position: -1, limit: 1, now: 10 }),
    /Feed position is invalid/
  )
})

test("a retried page adds nothing twice", async () => {
  const db = feedProject([question("q1", "c1"), question("q2", "c2")])
  const first = await runFeed(db, 2, 2)
  const { feed } = await convexHandlers("../convex/practice.ts", ["feed"])
  const cursor = decodeFeedCursor(first.cursor)
  const page = (await feed({ db }, { seen: cursor.seen, position: cursor.position, limit: 2, now: 10 })) as FeedResponse
  const once = mergeFeedResponses(first.screen, page)
  const twice = mergeFeedResponses(once, page)
  assert.equal(once.cards.length, first.screen.cards.length + 2)
  assert.equal(twice.cards.length, once.cards.length)
})

test("the Review screen keeps a bounded history and never drops the card on screen", () => {
  const cards = Array.from(
    { length: MAX_RETAINED_CARDS + 40 },
    (_, index) => ({ id: "q1", key: `q1:${index}` }) as FeedCard
  )
  const trimmed = trimFeedCards(cards, 150)
  assert.equal(trimmed.dropped, 40)
  assert.equal(trimmed.cards.length, MAX_RETAINED_CARDS)
  assert.equal(trimmed.cards[150 - trimmed.dropped].key, "q1:150")
  // Near the start, nothing on or after the current card is dropped.
  assert.equal(trimFeedCards(cards, 10).dropped, 10)
  assert.equal(trimFeedCards(cards.slice(0, 50), 49).dropped, 0)
})

test("archived questions stay out of Study and Test decks", async () => {
  const { listStudyQuestions } = await convexHandlers("../convex/study.ts", ["listStudyQuestions"])
  const db = memoryDb({
    projects: [{ _id: "p1", title: "Synthetic module" }],
    concepts: [{ _id: "c1", projectId: "p1", unitId: "u1", title: "c1" }],
    learningItems: [
      // Its only source was removed, so it was archived.
      question("q-archived", "c1", { type: "true-false", archivedAt: 5, sourceIds: [] }),
      // One of its two sources was removed; it is still available.
      question("q-shared", "c1", { sourceIds: ["s2"] }),
      question("q-exam", "c1", { origin: "exam" }),
      recap("x1", "c1"),
      question("q-ordering", "c1", { type: "ordering" }),
    ],
  })
  const page = (await listStudyQuestions(
    { db },
    { projectId: "p1", paginationOpts: { numItems: 20, cursor: null } }
  )) as SessionQuestionPage
  assert.deepEqual(
    page.items.map((item) => item.itemId),
    ["q-shared"]
  )
})

/** Serves deck pages from a list where only every `gap`th item is a question. */
function sparseDeck(total: number, gap: number) {
  const requests: Array<string | null> = []
  const fetchPage = async (cursor: string | null, count: number): Promise<SessionQuestionPage> => {
    requests.push(cursor)
    const start = cursor ? Number(cursor) : 0
    const items: SessionQuestion[] = []
    let index = start
    // Like the route: scan at most 200 stored items per request.
    for (; index < Math.min(total, start + 200) && items.length < count; index += 1)
      if (index % gap === gap - 1)
        items.push({ itemId: `q${index}`, conceptId: "c", type: "true-false", title: "", prompt: "?" })
    return { items, isDone: index >= total, continueCursor: String(index) }
  }
  return { fetchPage, requests }
}

test("a sparse deck follows its cursor and carries on with Keep looking", async () => {
  const { fetchPage, requests } = sparseDeck(1_000, 700)
  const first = await collectSessionDeck(fetchPage, { limit: 20, maxRequests: 3 })
  assert.equal(first.items.length, 0)
  assert.equal(first.isDone, false)
  assert.deepEqual(requests, [null, "200", "400"])
  assert.equal(first.continueCursor, "600")
  // Keep looking resumes from where the scan stopped, not from the start.
  const more = await collectSessionDeck(fetchPage, { limit: 20, maxRequests: 3, cursor: first.continueCursor })
  assert.deepEqual(
    more.items.map((item) => item.itemId),
    ["q699"]
  )
  assert.equal(requests[3], "600")
  assert.equal(more.isDone, true)
})

test("Keep looking on a short test adds later questions up to 20, keeping the loaded ones", async () => {
  // One question every 500 items: the first load finds just one.
  const { fetchPage, requests } = sparseDeck(20_000, 500)
  let deck = await collectSessionDeck(fetchPage, { limit: 20, maxRequests: 3 })
  assert.deepEqual(deck.items.map((item) => item.itemId), ["q499"])
  assert.equal(deck.isDone, false)
  let looks = 0
  while (!deck.isDone && deck.continueCursor && deck.items.length < 20) {
    const before = deck.items.map((item) => item.itemId)
    const sent = requests.length
    deck = await collectSessionDeck(fetchPage, {
      limit: 20,
      maxRequests: 3,
      cursor: deck.continueCursor,
      existing: deck.items,
    })
    looks += 1
    const after = deck.items.map((item) => item.itemId)
    // Bounded, resumes where the last scan stopped, and keeps what was loaded.
    assert.ok(requests.length - sent <= 3)
    assert.deepEqual(after.slice(0, before.length), before)
    assert.equal(new Set(after).size, after.length)
    assert.ok(looks < 20, "Keep looking should reach 20 questions")
  }
  assert.equal(deck.items.length, 20)
  assert.equal(deck.items.at(-1)?.itemId, "q9999")
  // A full deck makes no further request.
  const sent = requests.length
  const again = await collectSessionDeck(fetchPage, {
    limit: 20,
    maxRequests: 3,
    cursor: deck.continueCursor,
    existing: deck.items,
  })
  assert.equal(requests.length, sent)
  assert.deepEqual(again.items, deck.items)
})

test("Keep looking skips a question it already has and stops when the scan is done", async () => {
  const loaded: SessionQuestion = { itemId: "q1", conceptId: "c", type: "true-false", title: "", prompt: "?" }
  const fetchPage = async (): Promise<SessionQuestionPage> => ({
    items: [loaded, { ...loaded, itemId: "q2" }],
    isDone: true,
    continueCursor: "",
  })
  const deck = await collectSessionDeck(fetchPage, { limit: 20, maxRequests: 3, cursor: "5", existing: [loaded] })
  assert.deepEqual(deck.items.map((item) => item.itemId), ["q1", "q2"])
  assert.equal(deck.isDone, true)
})

test("a deck stops at its limit and when the scan is done", async () => {
  const dense = sparseDeck(100, 1)
  const full = await collectSessionDeck(dense.fetchPage, { limit: 20, maxRequests: 3 })
  assert.equal(full.items.length, 20)
  assert.equal(dense.requests.length, 1)
  const empty = sparseDeck(0, 1)
  const none = await collectSessionDeck(empty.fetchPage, { limit: 20, maxRequests: 3 })
  assert.deepEqual(none, { items: [], isDone: true, continueCursor: "0" })
})

/** The drill ranking before its sort fields were computed once; kept to check equivalence. */
function previousSelect(candidates: readonly DrillCandidate[], now: number, limit: number): string[] {
  const order = { weak: 0, learning: 1, new: 2, strong: 3 } as const
  const bucket = (candidate: DrillCandidate) => {
    if (candidate.lastOutcome === "incorrect") return 0
    if (candidate.lastOutcome && (candidate.conceptDueAt ?? Infinity) <= now) return 1
    if (!candidate.lastOutcome) return candidate.strength === "weak" ? 2 : 3
    return 4
  }
  if (limit <= 0) return []
  const ranked = [...candidates].sort(
    (a, b) =>
      bucket(a) - bucket(b) ||
      order[a.strength] - order[b.strength] ||
      (a.lastAnsweredAt ?? 0) - (b.lastAnsweredAt ?? 0) ||
      a.createdAt - b.createdAt
  )
  const chosen: DrillCandidate[] = []
  const remaining = ranked.slice(0, Math.max(limit * 4, limit))
  while (chosen.length < limit && remaining.length) {
    const previous = chosen.at(-1)?.conceptId
    const head = bucket(remaining[0])
    const index = remaining.findIndex(
      (candidate) => candidate.conceptId !== previous && bucket(candidate) === head
    )
    chosen.push(remaining.splice(index >= 0 ? index : 0, 1)[0])
  }
  return chosen.map((candidate) => candidate.itemId)
}

test("drill ranking matches the previous order, ties included", () => {
  let seed = 7
  /** Small deterministic generator so failures can be replayed. */
  const random = (range: number) => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    return seed % range
  }
  const strengths = ["new", "weak", "learning", "strong"] as const
  for (let round = 0; round < 200; round += 1) {
    const candidates: DrillCandidate[] = Array.from({ length: 1 + random(80) }, (_, index) => {
      const answered = random(3)
      return {
        itemId: `q${index}`,
        conceptId: `c${random(6)}`,
        createdAt: random(5),
        strength: strengths[random(4)],
        ...(answered
          ? { lastOutcome: answered === 1 ? "incorrect" : "correct", lastAnsweredAt: random(4) }
          : {}),
        ...(random(2) ? { conceptDueAt: random(20) } : {}),
      } as DrillCandidate
    })
    const limit = random(25)
    assert.deepEqual(selectDrillQuestions(candidates, 10, limit), previousSelect(candidates, 10, limit))
  }
})
