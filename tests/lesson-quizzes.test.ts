/**
 * `teach.answeredQuizzes` restores a lesson's answered quizzes without reading
 * the session's messages, so a streamed reply's writes don't pay for the whole
 * transcript. These run the real handler over an in-memory database and check
 * that every reply on screen gets the same answers as reading message by
 * message did, including a first reply, a retried section, a branch, an
 * earlier session of the same unit and a session with no unit.
 */
import assert from "node:assert/strict"
import test from "node:test"

/** A stored document and the table it is in. */
type Row = Record<string, unknown> & { _id: string; table: string }
/** One quiz's restored state. */
type Answer = { selectedOptionIds: string[]; correct: boolean }
/** Answers by message ID, then quiz ID. */
type Answers = Record<string, Record<string, Answer>>

/** The indexed reads the query makes, recording which tables were read. */
class MemoryDb {
  rows: Row[] = []
  /** Tables read by an index query since the last reset. */
  queried = new Set<string>()
  /** Stores a row and returns its ID. */
  seed(table: string, data: Record<string, unknown>) {
    const _id = `${table}${this.rows.length}`
    this.rows.push({ ...data, _id, table })
    return _id
  }
  /** Reads one row by ID. */
  async get(id: string) {
    return this.rows.find((row) => row._id === id) ?? null
  }
  /** Equality and range index reads, newest first on request, with a field filter. */
  query(table: string) {
    this.queried.add(table)
    const conditions: Array<(row: Row) => boolean> = []
    let descending = false
    const range = {
      eq: (field: string, value: unknown) => (conditions.push((row) => row[field] === value), range),
      gte: (field: string, value: string) => (conditions.push((row) => String(row[field]) >= value), range),
      lt: (field: string, value: string) =>
        (conditions.push((row) => row[field] !== undefined && String(row[field]) < value), range),
    }
    const results = () => {
      const found = this.rows.filter((row) => row.table === table && conditions.every((matches) => matches(row)))
      found.sort((a, b) => Number(a.occurredAt ?? 0) - Number(b.occurredAt ?? 0))
      return descending ? found.reverse() : found
    }
    const chain = {
      withIndex: (_name: string, build: (q: typeof range) => unknown) => (build(range), chain),
      order: (order: string) => ((descending = order === "desc"), chain),
      filter: (build: (q: { field: (name: string) => string; eq: (a: string, b: unknown) => void }) => unknown) => {
        build({
          field: (name) => name,
          eq: (field, value) => void conditions.push((row) => row[field] === value),
        })
        return chain
      },
      first: async () => results()[0] ?? null,
      collect: async () => results(),
    }
    return chain
  }
}

/** Loads the handler, resolving the Convex files' extensionless imports. */
async function loadHandler() {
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
    const exports = (await import("../convex/teach.ts")) as unknown as {
      answeredQuizzes: { _handler: (ctx: { db: MemoryDb }, args: { chatId: string }) => Promise<Answers> }
    }
    return exports.answeredQuizzes._handler
  } finally {
    hook.deregister()
  }
}

/** The answers a reply should show: the latest answer event of each quiz keyed to it. */
function expectedFor(db: MemoryDb, messageId: string): Record<string, Answer> | undefined {
  const answers: Record<string, Answer> = {}
  for (const item of db.rows) {
    const key = item.teachKey as string | undefined
    if (item.table !== "learningItems" || !key?.startsWith(`${messageId}:`)) continue
    const latest = db.rows
      .filter((row) => row.table === "studyEvents" && row.itemId === item._id && row.eventType === "answer")
      .sort((a, b) => Number(b.occurredAt) - Number(a.occurredAt))[0]
    if (!latest) continue
    const answer = latest.answer as string | boolean | string[]
    answers[key.slice(messageId.length + 1)] = {
      selectedOptionIds: Array.isArray(answer) ? answer : [String(answer)],
      correct: latest.outcome === "correct",
    }
  }
  return Object.keys(answers).length ? answers : undefined
}

/** Adds a session with replies, some of whose quizzes have been answered. */
function seedSession(db: MemoryDb, unitId: string | undefined, random: (range: number) => number) {
  const chatId = db.seed("workspaceChats", { projectId: "p1", purpose: "teach", ...(unitId ? { unitId } : {}) })
  const replies: string[] = []
  for (let turn = random(5); turn >= 0; turn -= 1) {
    db.seed("workspaceChatMessages", { chatId, role: "user" })
    // A retried reply replaces an earlier one; a branch copies replies under new IDs with no items.
    replies.push(db.seed("workspaceChatMessages", { chatId, role: "assistant" }))
  }
  // An item outlives its unit assignment only with the unit, so a set-aside session's stay in one.
  for (const messageId of replies)
    for (let quiz = random(4); quiz > 0; quiz -= 1)
      seedQuiz(db, unitId ?? "u1", `${messageId}:q${quiz}${random(2) ? ":b" : ""}`, random)
  return { chatId, replies }
}

/** Adds one keyed item with none, one or several answer events. */
function seedQuiz(db: MemoryDb, unitId: string, teachKey: string, random: (range: number) => number) {
  const itemId = db.seed("learningItems", { projectId: "p1", unitId, teachKey })
  for (let event = random(4); event > 0; event -= 1) {
    const answered = random(4) > 0
    db.seed("studyEvents", {
      itemId,
      eventType: answered ? "answer" : "skip",
      occurredAt: random(1_000_000),
      ...(answered
        ? {
            answer: [true, "a", ["a", "c"]][random(3)],
            outcome: random(2) ? "correct" : "incorrect",
          }
        : {}),
    })
  }
}

test("every reply on screen shows the same answers, and no messages are read for a unit's session", async () => {
  const answeredQuizzes = await loadHandler()
  let seed = 11
  /** Small deterministic generator so failures can be replayed. */
  const random = (range: number) => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    return Math.floor(seed / 65_536) % range
  }
  let restored = 0
  for (let round = 0; round < 300; round += 1) {
    const db = new MemoryDb()
    const sessions = [seedSession(db, "u1", random)]
    if (random(2)) sessions.push(seedSession(db, "u1", random)) // an earlier session, or a branch
    if (random(2)) sessions.push(seedSession(db, "u2", random))
    if (random(3) === 0) sessions.push(seedSession(db, undefined, random))
    // Bank questions have no key; a quiz saved from another chat has one.
    db.seed("learningItems", { projectId: "p1", unitId: "u1" })
    seedQuiz(db, "u1", `workspaceChatMessagesElsewhere:q1`, random)

    for (const { chatId, replies } of sessions) {
      db.queried.clear()
      const answers = await answeredQuizzes({ db }, { chatId })
      const chat = (await db.get(chatId))!
      if (chat.unitId) assert.ok(!db.queried.has("workspaceChatMessages"), "read the transcript")
      for (const messageId of replies) {
        assert.deepEqual(answers[messageId], expectedFor(db, messageId), `round ${round}`)
        restored += Object.keys(answers[messageId] ?? {}).length
      }
    }
  }
  assert.ok(restored > 500, `only ${restored} answers were checked`)
})
