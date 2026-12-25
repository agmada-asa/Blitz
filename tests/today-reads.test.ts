/**
 * Verifies the split reads behind Home and a unit's header: that `todayHistory`
 * plus `todayLive` give the summary `today` gives, that `unitXp` gives the XP
 * `sessionSummary` gives, both over a few hundred random histories, and that
 * neither reads more than it needs.
 */

import assert from "node:assert/strict"
import test from "node:test"
import { COMBO_GAP_MS, localDayStart, REVIEW_SESSION_SIZE, summarizeToday } from "../lib/progress.ts"

/** A stored document in the in-memory tables. */
type Row = Record<string, unknown> & { _id: string }
/** A Convex query handler called with the in-memory reader. */
type Handler = (ctx: { db: ReturnType<typeof recordingDb> }, args: Record<string, unknown>) => Promise<unknown>
/** One index range a query asked for: every condition a new row must meet to fall in it. */
type Range = { table: string; conditions: Array<[op: "eq" | "gte" | "lt" | "lte", field: string, value: unknown]> }

/** The fields each index orders by, ahead of creation order. */
const INDEX_FIELDS: Record<string, string[]> = {
  by_eventType_occurredAt: ["eventType", "occurredAt"],
  by_project_concept_occurredAt: ["projectId", "conceptId", "occurredAt"],
  by_occurredAt: ["occurredAt"],
  by_project_dueAt: ["projectId", "dueAt"],
  by_updatedAt: ["updatedAt"],
}

/** Whether a row meets one condition of an index range. */
function meets(row: Record<string, unknown>, [op, field, value]: Range["conditions"][number]): boolean {
  if (op === "eq") return row[field] === value
  const left = row[field] as number
  const right = value as number
  return op === "gte" ? left >= right : op === "lt" ? left < right : left <= right
}

/**
 * Builds the reader these queries use, noting every index range asked for and
 * every row handed back, including one at a time through async iteration.
 * @param tables Rows per table name, in creation order.
 */
function recordingDb(tables: Record<string, Row[]>) {
  const ranges: Range[] = []
  const read: Array<{ table: string; row: Row }> = []
  /** Records rows as read and returns them. */
  const hand = (table: string, rows: Row[]) => {
    for (const row of rows) read.push({ table, row })
    return rows
  }
  /** A query over one table, narrowed and ordered as the handler asks. */
  const query = (table: string) => {
    let rows = tables[table] ?? []
    let descending = false
    /** The rows in index order. */
    const ordered = () => (descending ? [...rows].reverse() : rows)
    const chain = {
      withIndex: (index: string, narrow?: (q: unknown) => unknown) => {
        const range: Range = { table, conditions: [] }
        const builder = Object.fromEntries(
          (["eq", "gte", "lt", "lte"] as const).map((op) => [
            op,
            (field: string, value: unknown) => {
              range.conditions.push([op, field, value])
              return builder
            },
          ])
        )
        narrow?.(builder)
        ranges.push(range)
        const fields = INDEX_FIELDS[index] ?? []
        rows = rows
          .filter((row) => range.conditions.every((condition) => meets(row, condition)))
          .sort((a, b) => {
            for (const field of fields) {
              const [left, right] = [a[field] as string | number, b[field] as string | number]
              if (left !== right) return left < right ? -1 : 1
            }
            return 0
          })
        return chain
      },
      order: (direction: "asc" | "desc") => {
        descending = direction === "desc"
        return chain
      },
      collect: async () => hand(table, [...ordered()]),
      take: async (limit: number) => hand(table, ordered().slice(0, limit)),
      unique: async () => hand(table, ordered().slice(0, 1))[0] ?? null,
      async *[Symbol.asyncIterator]() {
        for (const row of ordered()) yield hand(table, [row])[0]
      },
    }
    return chain
  }
  return {
    ranges,
    read,
    query,
    get: async (id: string) => Object.values(tables).flat().find((row) => row._id === id) ?? null,
  }
}

/** Loads the progress query handlers, resolving extensionless local imports. */
async function progressHandlers() {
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
    const progress = (await import("../convex/progress.ts")) as unknown as Record<string, { _handler: Handler }>
    return Object.fromEntries(
      ["today", "todayHistory", "todayLive", "sessionSummary", "unitXp"].map((name) => [name, progress[name]._handler])
    ) as Record<"today" | "todayHistory" | "todayLive" | "sessionSummary" | "unitXp", Handler>
  } finally {
    hook.deregister()
  }
}

const MINUTE = 60_000
const DAY = 86_400_000
/** Offsets as `Date#getTimezoneOffset()` reports them, with half and three-quarter hours on both sides. */
const OFFSETS = [-840, -765, -570, -345, -330, -60, 0, 150, 210, 300, 570, 720]

/** A repeatable random number source (mulberry32). */
function randomFrom(seed: number) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Makes an account with a random study history. Sittings favour the awkward
 * cases: gaps of exactly the combo gap, shared timestamps, runs across local
 * midnight, answers stored after later ones, archived modules and streaks long
 * enough to earn and spend freezes.
 * @param ancient Whether some answers are older than the streak window.
 */
function account(seed: number, ancient: boolean) {
  const random = randomFrom(seed)
  /** A whole number from 0 up to, not including, `limit`. */
  const below = (limit: number) => Math.floor(random() * limit)
  /** One of the values. */
  const pick = <T>(values: readonly T[]) => values[below(values.length)]
  const tzOffsetMinutes = pick(OFFSETS)
  const now = (Date.UTC(2026, 5, 1) + below(200 * DAY)) - (below(MINUTE) % MINUTE)
  const dayStart = localDayStart(now, tzOffsetMinutes)
  const minute = Math.max(dayStart, Math.floor(now / MINUTE) * MINUTE)

  const projects: Row[] = Array.from({ length: 1 + below(3) }, (_, i) => ({
    _id: `p${i}`,
    title: `Module ${i}`,
    ...(random() < 0.2 ? { archivedAt: 1 } : {}),
  }))
  const units: Row[] = projects.map((project, i) => ({ _id: `u${i}`, projectId: project._id, title: `Unit ${i}` }))
  const concepts: Row[] = Array.from({ length: 2 + below(8) }, (_, i) => {
    const of = below(projects.length)
    return { _id: `c${i}`, projectId: `p${of}`, title: `Concept ${i}`, ...(random() < 0.85 ? { unitId: `u${of}` } : {}) }
  })

  const studyEvents: Row[] = []
  /** Stores one answer for a random concept. */
  const answer = (occurredAt: number) => {
    const concept = pick(concepts)
    studyEvents.push({
      _id: `e${studyEvents.length}`,
      eventType: "answer",
      projectId: concept.projectId,
      conceptId: concept._id,
      outcome: random() < 0.8 ? "correct" : "incorrect",
      occurredAt,
    })
  }
  const span = random() < 0.1 ? 0 : 1 + below(45)
  const daily = random()
  for (let ago = 0; ago < span; ago += 1) {
    if (random() > (daily < 0.5 ? 0.9 : 0.4)) continue
    // Most sittings start some time that day; some straddle its end.
    let at = dayStart - ago * DAY + (random() < 0.25 ? DAY - below(40 * MINUTE) : below(DAY))
    if (ago === 0) at = random() < 0.5 ? dayStart + below(Math.max(1, minute - dayStart)) : minute - below(COMBO_GAP_MS * 2)
    for (let count = below(14); count >= 0; count -= 1) {
      answer(at)
      at += pick([0, 1000, 20_000, COMBO_GAP_MS - 1, COMBO_GAP_MS, COMBO_GAP_MS + 1, below(HOUR)])
    }
  }
  // Exactly on each side of local midnight, and exactly the combo gap before now.
  if (random() < 0.5) for (const at of [dayStart - 1000, dayStart - 1, dayStart, dayStart + 1000]) answer(at)
  if (random() < 0.2) answer(minute - COMBO_GAP_MS)
  if (ancient) for (let i = below(20); i >= 0; i -= 1) answer(dayStart - (125 + below(100)) * DAY + i * MINUTE)
  // Offline answers arrive after later ones, so storage order is not time order.
  studyEvents.sort(() => random() - 0.5)

  const learningActivity: Row[] = Array.from({ length: below(12) }, (_, i) => {
    const of = below(projects.length)
    return {
      _id: `m${i}`,
      projectId: `p${of}`,
      unitId: `u${of}`,
      kind: random() < 0.8 ? "section" : "unit",
      occurredAt: random() < 0.3 ? dayStart + below(Math.max(1, minute - dayStart)) : dayStart - below(40 * DAY),
    }
  })
  const conceptReviews: Row[] = concepts.map((concept, i) => ({
    _id: `r${i}`,
    projectId: concept.projectId,
    conceptId: concept._id,
    attemptCount: random() < 0.9 ? 1 : 0,
    correctCount: 1,
    consecutiveCorrect: 1,
    dueAt: pick([0, minute - 1, minute, minute + 1, minute + DAY]),
  }))
  const tables: Record<string, Row[]> = {
    projects,
    units,
    concepts,
    studyEvents,
    learningActivity,
    conceptReviews,
    workspaceChats: [
      { _id: "chat", purpose: "teach", unitId: "u0", projectId: "p0", updatedAt: 1, teachSectionIndex: 0 },
    ],
    studyPreferences: random() < 0.5 ? [{ _id: "pref", scope: "global", dailyGoalXp: 10 + below(200), reminderHour: null }] : [],
  }
  return { tables, tzOffsetMinutes, now: minute, dayStart }
}

const HOUR = 60 * MINUTE

/** Reads Home's summary the way the app does: two queries joined. */
async function splitSummary(
  handlers: Awaited<ReturnType<typeof progressHandlers>>,
  { tables, tzOffsetMinutes, now, dayStart }: ReturnType<typeof account>
) {
  const history = await handlers.todayHistory({ db: recordingDb(tables) }, { dayStart, tzOffsetMinutes })
  const live = await handlers.todayLive({ db: recordingDb(tables) }, { dayStart, now })
  return summarizeToday(
    history as Parameters<typeof summarizeToday>[0],
    live as Parameters<typeof summarizeToday>[1],
    tzOffsetMinutes,
    now
  )
}

test("the two halves give the summary `today` gives", async () => {
  const handlers = await progressHandlers()
  for (let seed = 1; seed <= 400; seed += 1) {
    const state = account(seed, seed % 5 === 0)
    const { tzOffsetMinutes, now, tables } = state
    const whole = (await handlers.today({ db: recordingDb(tables) }, { tzOffsetMinutes, now })) as ReturnType<
      typeof summarizeToday
    >
    // The split counts due concepts no further than a session.
    const due = Math.min(whole.dueConcepts, REVIEW_SESSION_SIZE)
    assert.deepEqual(
      await splitSummary(handlers, state),
      { ...whole, dueConcepts: due, review: { ...whole.review, waiting: 0 } },
      `seed ${seed}`
    )
  }
})

test("an empty account reads as no study", async () => {
  const handlers = await progressHandlers()
  const now = Date.UTC(2026, 9, 10, 12)
  const summary = await splitSummary(handlers, {
    tables: {},
    tzOffsetMinutes: -330,
    now,
    dayStart: localDayStart(now, -330),
  })
  assert.deepEqual(
    [summary.today, summary.todayXp, summary.streak.current, summary.run, summary.dueConcepts, summary.resume],
    ["2026-10-10", 0, 0, 0, 0, null]
  )
})

test("`unitXp` gives the XP the unit's session summary gives", async () => {
  const handlers = await progressHandlers()
  let earned = 0
  for (let seed = 1; seed <= 400; seed += 1) {
    const { tables, now } = account(seed, seed % 4 === 0)
    const day = Math.floor(now / DAY) * DAY
    for (const unit of tables.units) {
      const args = { projectId: unit.projectId as string, unitId: unit._id }
      const summary = (await handlers.sessionSummary(
        { db: recordingDb(tables) },
        { ...args, since: 0, tzOffsetMinutes: 0, now: day }
      )) as { xp: number }
      assert.equal(await handlers.unitXp({ db: recordingDb(tables) }, { ...args, now: day }), summary.xp, `seed ${seed} ${unit._id}`)
      earned += summary.xp
    }
  }
  assert.ok(earned > 10_000, "the histories should actually earn XP")
})

/**
 * Makes an account with months of answers, mostly in one unit's module, a few
 * answers in another's, and far more reviews due than one session asks.
 */
function busyAccount() {
  const tzOffsetMinutes = -60
  const now = Date.UTC(2026, 9, 10, 15)
  const dayStart = localDayStart(now, tzOffsetMinutes)
  const studyEvents: Row[] = []
  for (let ago = 90; ago >= 0; ago -= 1)
    for (let i = 0; i < 30; i += 1)
      studyEvents.push({
        _id: `e${studyEvents.length}`,
        eventType: "answer",
        projectId: ago % 30 === 1 && i >= 20 ? "small" : "big",
        conceptId: ago % 30 === 1 && i >= 20 ? "cs" : "cb",
        outcome: "correct",
        occurredAt: dayStart - ago * DAY + i * 1000,
      })
  const concepts: Row[] = [
    { _id: "cb", projectId: "big", unitId: "ub", title: "Big" },
    { _id: "cs", projectId: "small", unitId: "us", title: "Small" },
  ]
  const conceptReviews: Row[] = Array.from({ length: 200 }, (_, i) => ({
    _id: `r${i}`,
    projectId: "big",
    conceptId: "cb",
    attemptCount: 1,
    dueAt: i < 100 ? i : now + DAY + i,
  }))
  const tables: Record<string, Row[]> = {
    projects: [
      { _id: "big", title: "Big" },
      { _id: "small", title: "Small" },
    ],
    concepts,
    studyEvents,
    conceptReviews,
  }
  return { tables, tzOffsetMinutes, now, dayStart }
}

test("a new answer and a new minute read only today and what is due", async () => {
  const handlers = await progressHandlers()
  const { tables, tzOffsetMinutes, now, dayStart } = busyAccount()

  const history = recordingDb(tables)
  await handlers.todayHistory({ db: history }, { dayStart, tzOffsetMinutes })
  // No range the history asked for can hold anything written today, so neither
  // an answer nor a milestone runs it again; it takes no clock at all.
  for (const table of ["studyEvents", "learningActivity"]) {
    const written = { eventType: "answer", occurredAt: dayStart }
    const asked = history.ranges.filter((range) => range.table === table)
    assert.equal(asked.length, 1)
    assert.ok(!asked[0].conditions.every((condition) => meets(written, condition)))
  }
  assert.deepEqual([...new Set(history.ranges.map((range) => range.table))].sort(), ["learningActivity", "studyEvents"])

  const live = recordingDb(tables)
  const activity = (await handlers.todayLive({ db: live }, { dayStart, now })) as {
    answers: unknown[]
    dueConcepts: number
  }
  const events = live.read.filter(({ table }) => table === "studyEvents")
  assert.equal(events.length, 30)
  assert.ok(events.every(({ row }) => (row.occurredAt as number) >= dayStart))
  assert.equal(activity.answers.length, 30)
  // One session's worth of due reviews, none of those still to come.
  assert.equal(activity.dueConcepts, REVIEW_SESSION_SIZE)
  assert.equal(live.read.filter(({ table }) => table === "conceptReviews").length, REVIEW_SESSION_SIZE)
})

test("a unit's XP reads its own answers and a few around each sitting", async () => {
  const handlers = await progressHandlers()
  const { tables, dayStart } = busyAccount()
  const db = recordingDb(tables)
  await handlers.unitXp({ db }, { projectId: "small", unitId: "us", now: dayStart })
  // Three sittings of ten among 2,730 answers: each is read once by concept,
  // once in the account's order, with at most six answers before it.
  assert.ok(db.read.filter(({ table }) => table === "studyEvents").length <= 3 * (10 + 10 + 6))
})
