/**
 * Checks that writing a reply leaves the transcript query alone, and that the
 * transcript and the reply merged read the same as `workspaceChats.get`, with
 * the real handlers over an in-memory database that records what they read.
 */
import assert from "node:assert/strict"
import test from "node:test"
import { mergeSavedChat } from "../lib/saved-chat.ts"

/** A stored record of any table. */
type Row = { _id: string; table: string; [key: string]: unknown }
/** A Convex handler over the test database. */
type Handler = (
  ctx: { db: MemoryDb },
  args: Record<string, unknown>
) => Promise<unknown>
/** One index range a query scanned: Convex re-runs it for a row that falls inside. */
type Range = { table: string; holds: (row: Row) => boolean }
/** What a turn's caller needs to write its reply. */
type Turn = { chatId: string; assistantMessageId: string }
/** The parts of a chat read these tests look at. */
type Chat = { messages: { id: string; content: string; createdAt: number }[] }

/** Indexed reads and writes over plain rows, recording every row and range read. */
class MemoryDb {
  rows: Row[] = []
  /** IDs passed to `get` since `forget`. */
  gets: string[] = []
  /** Index ranges scanned since `forget`. */
  ranges: Range[] = []
  /** IDs of rows returned by index reads since `forget`. */
  scanned: string[] = []
  private made = 0

  /** Starts recording reads afresh. */
  forget() {
    this.gets = []
    this.ranges = []
    this.scanned = []
  }
  /** Whether a write to this row would re-run the reads recorded since `forget`. */
  read(id: string) {
    const row = this.rows.find((item) => item._id === id)!
    return (
      this.gets.includes(id) ||
      this.ranges.some((range) => range.table === row.table && range.holds(row))
    )
  }
  /** Seeds a row and returns its test ID. */
  seed(table: string, fields: Record<string, unknown>) {
    const id = `${table}_${this.made++}`
    this.rows.push({ _id: id, table, ...fields })
    return id
  }
  /** Reads one row. */
  async get(id: string) {
    this.gets.push(id)
    const row = this.rows.find((item) => item._id === id)
    return row ? { ...row } : null
  }
  /** Applies a patch, removing fields set to undefined as Convex does. */
  async patch(id: string, fields: Record<string, unknown>) {
    const row = this.rows.find((item) => item._id === id)!
    for (const [key, value] of Object.entries(fields)) {
      if (value === undefined) delete row[key]
      else row[key] = value
    }
  }
  /** Inserts a row. */
  async insert(table: string, fields: Record<string, unknown>) {
    return this.seed(table, fields)
  }
  /** Deletes a row. */
  async delete(id: string) {
    this.rows = this.rows.filter((row) => row._id !== id)
  }
  /** Chained index bounds, ordering and reads. */
  query(table: string) {
    const bounds: ((row: Row) => boolean)[] = []
    let direction = 1
    let sortBy = "createdAt"
    const range: Range = {
      table,
      holds: (row) => bounds.every((bound) => bound(row)),
    }
    const index = {
      eq: (field: string, value: unknown) => {
        bounds.push((row) => row[field] === value)
        return index
      },
      lt: (field: string, value: string) => {
        bounds.push((row) => String(row[field]) < value)
        return index
      },
    }
    const rows = (limit = Infinity) => {
      this.ranges.push(range)
      const found = this.rows
        .filter((row) => row.table === table && range.holds(row))
        .sort((a, b) => direction * (Number(a[sortBy] ?? 0) - Number(b[sortBy] ?? 0)))
        .slice(0, limit)
      this.scanned.push(...found.map((row) => row._id))
      return found.map((row) => ({ ...row }))
    }
    const chain = {
      withIndex: (name: string, callback?: (q: typeof index) => unknown) => {
        if (name.endsWith("updatedAt")) sortBy = "updatedAt"
        callback?.(index)
        return chain
      },
      order: (order: string) => {
        direction = order === "desc" ? -1 : 1
        return chain
      },
      filter: () => chain,
      first: async (): Promise<Row | null> => rows(1)[0] ?? null,
      take: async (limit: number) => rows(limit),
      collect: async () => rows(),
    }
    return chain
  }
}

/** Runs an import with Convex's extensionless imports resolved. */
async function resolving<T>(load: () => Promise<T>): Promise<T> {
  type ResolveResult = { url: string; format?: string }
  const { registerHooks } = (await import("node:module")) as unknown as {
    registerHooks: (hooks: {
      resolve: (
        specifier: string,
        context: unknown,
        next: (specifier: string, context: unknown) => ResolveResult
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
    return await load()
  } finally {
    hook.deregister()
  }
}

/** Loads one Convex file's handlers. */
async function handlers(file = "workspaceChats"): Promise<Record<string, Handler>> {
  const loaded = (await resolving(() => import(`../convex/${file}.ts`))) as unknown as Record<
    string,
    { _handler: Handler }
  >
  return Object.fromEntries(
    Object.entries(loaded)
      .filter(([, value]) => typeof value?._handler === "function")
      .map(([name, value]) => [name, value._handler])
  )
}

/** Seeds a chat with finished request and reply pairs. */
function seedChat(db: MemoryDb, chat: Record<string, unknown> = {}, replies = ["First"]) {
  const chatId = db.seed("workspaceChats", {
    title: "Fixture",
    status: "idle",
    codexContextReady: true,
    createdAt: 1,
    updatedAt: 1,
    ...chat,
  })
  const ids = replies.flatMap((reply, index) =>
    (["user", "assistant"] as const).map((role, order) =>
      db.seed("workspaceChatMessages", {
        chatId,
        clientMessageId: `seed_${index}`,
        role,
        content: role === "user" ? "Question" : reply,
        status: "completed",
        createdAt: 10 + index * 10 + order,
        updatedAt: 10 + index * 10 + order,
      })
    )
  )
  return { chatId, ids }
}

/** Starts a turn in a chat, as the chat route does. */
async function startTurn(
  api: Record<string, Handler>,
  db: MemoryDb,
  chatId: string,
  clientMessageId: string,
  extra: Record<string, unknown> = {}
) {
  return (await api.startTurn!(
    { db },
    { chatId, clientMessageId, message: "Question", attachments: [], ...extra }
  )) as Turn
}

/** The arguments that write to a turn's reply. */
const replyOf = (turn: Turn) => ({
  chatId: turn.chatId,
  messageId: turn.assistantMessageId,
})

/** The identifiers `complete` needs beside the reply. */
const finished = { providerSessionId: "thread_a", providerTurnId: "turn_a" }

/**
 * Reads a chat both ways and checks they match.
 *
 * @returns What `get` read, the transcript, and the reply sent separately.
 */
async function sameBothWays(api: Record<string, Handler>, db: MemoryDb, chatId: string) {
  const whole = (await api.get!({ db }, { chatId })) as Chat | null
  const transcript = (await api.transcript!({ db }, { chatId })) as Chat | null
  const writing = (await api.liveReply!({ db }, { chatId })) as Chat["messages"]
  assert.deepEqual(mergeSavedChat(transcript, writing), whole)
  // The two split the messages between them: none is in both.
  const sent = [...(transcript?.messages ?? []), ...writing].map((message) => message.id)
  assert.equal(new Set(sent).size, sent.length)
  return { whole, transcript, reply: writing[0] ?? null }
}

test("writing the running reply touches nothing the transcript query read", async (t) => {
  let now = 1_000_000
  t.mock.method(Date, "now", () => now)
  const api = await handlers()
  const db = new MemoryDb()
  const { chatId } = seedChat(db, {}, ["First", "Second"])
  const turn = await startTurn(api, db, chatId, "new")
  const chat = await db.get(chatId)
  now += 250
  await api.progress!({ db }, { ...replyOf(turn), reply: "Some text", thought: "Thinking" })
  await api.saveProviderEvents!(
    { db },
    { ...replyOf(turn), events: [{ id: "tool", title: "Reading", status: "running" }] }
  )
  // The chat row is left alone too, so no query that reads it re-runs.
  assert.deepEqual(await db.get(chatId), chat)
  db.forget()
  await api.transcript!({ db }, { chatId })
  assert.equal(db.read(turn.assistantMessageId), false)
  assert.ok(!db.scanned.includes(turn.assistantMessageId))
  // `get` reads it, which is what sent the whole chat on every write.
  db.forget()
  await api.get!({ db }, { chatId })
  assert.equal(db.read(turn.assistantMessageId), true)
})

test("an idle, running, completed and failed chat read the same both ways", async () => {
  const api = await handlers()
  const db = new MemoryDb()
  const { chatId } = seedChat(db)
  assert.equal((await sameBothWays(api, db, chatId)).reply, null)

  const turn = await startTurn(api, db, chatId, "one", {
    attachments: [{ kind: "link", label: "Notes", text: "Source text", url: "https://example.com" }],
  })
  const running = await sameBothWays(api, db, chatId)
  assert.equal(running.reply?.id, turn.assistantMessageId)
  assert.equal(running.transcript!.messages.length, 3)
  await api.progress!({ db }, { ...replyOf(turn), reply: "Half" })
  assert.equal((await sameBothWays(api, db, chatId)).reply?.content, "Half")

  await api.complete!({ db }, { ...replyOf(turn), ...finished, reply: "Whole" })
  const done = await sameBothWays(api, db, chatId)
  assert.equal(done.reply, null)
  assert.equal(done.transcript!.messages.at(-1)!.content, "Whole")

  const next = await startTurn(api, db, chatId, "two")
  await api.fail!({ db }, { ...replyOf(next), error: "That reply failed." })
  assert.equal((await sameBothWays(api, db, chatId)).reply, null)
})

test("a continued reply and a steered one read the same both ways", async (t) => {
  // Turns are seconds apart in use; in the same millisecond their times would tie.
  let now = 1_000_000
  t.mock.method(Date, "now", () => (now += 1_000))
  const api = await handlers()
  const db = new MemoryDb()
  const { chatId } = seedChat(db)
  const turn = await startTurn(api, db, chatId, "one")
  await api.progress!({ db }, { ...replyOf(turn), reply: "Half" })
  await api.fail!({ db }, { ...replyOf(turn), error: "That reply failed." })

  const continued = await startTurn(api, db, chatId, "two", {
    message: "",
    continuationOf: turn.assistantMessageId,
  })
  assert.equal(continued.assistantMessageId, turn.assistantMessageId)
  assert.equal((await sameBothWays(api, db, chatId)).reply?.content, "Half")

  await api.fail!({ db }, { ...replyOf(turn), error: "That reply failed." })
  const steered = await startTurn(api, db, chatId, "three", {
    message: "",
    continuationOf: turn.assistantMessageId,
    steeringPrompt: "Shorter",
  })
  const read = await sameBothWays(api, db, chatId)
  assert.equal(read.reply?.id, steered.assistantMessageId)
  assert.equal(read.whole!.messages.length, 6)
})

test("a redone reply reads the same both ways, before and after the old pair goes", async () => {
  const api = await handlers()
  const db = new MemoryDb()
  const { chatId, ids } = seedChat(db, {
    purpose: "teach",
    providerId: "codex",
    providerSessionId: "thread_a",
  })
  db.rows.find((row) => row._id === ids[1])!.providerTurnId = "turn_1"
  const turn = await startTurn(api, db, chatId, "redo", {
    message: "",
    redoOf: ids[1],
    redoStyle: "simpler",
  })
  await sameBothWays(api, db, chatId)
  await api.dropReplacedMessages!(
    { db },
    { chatId, activeMessageId: turn.assistantMessageId, messageIds: ids }
  )
  assert.equal((await sameBothWays(api, db, chatId)).whole!.messages.length, 2)
})

test("a section filed after the running reply stays in the transcript, after it", async () => {
  const api = await handlers()
  const db = new MemoryDb()
  const { chatId } = seedChat(db)
  const turn = await startTurn(api, db, chatId, "one")
  const at = db.rows.find((row) => row._id === turn.assistantMessageId)!.createdAt as number
  const filed = db.seed("workspaceChatMessages", {
    chatId,
    role: "user",
    content: "Next section",
    status: "completed",
    createdAt: at + 1,
  })
  const read = await sameBothWays(api, db, chatId)
  assert.equal(read.whole!.messages.at(-1)!.id, filed)
})

test("a reply left running by an old crash is still shown, and a deleted chat is gone", async () => {
  const api = await handlers()
  const db = new MemoryDb()
  const { chatId, ids } = seedChat(db, {}, ["First", "Second"])
  // Nothing names it as the chat's reply, but it is part of the transcript.
  await db.patch(ids[1]!, { status: "running" })
  const read = await sameBothWays(api, db, chatId)
  assert.equal(read.reply?.id, ids[1])
  assert.deepEqual(read.whole!.messages.map((message) => message.id), ids)

  await db.delete(chatId)
  const gone = await sameBothWays(api, db, chatId)
  assert.equal(gone.whole, null)
})

test("the merge waits for both reads, lists a reply once and keeps message objects", () => {
  const first = { id: "a", content: "A", createdAt: 1 }
  const last = { id: "b", content: "B", createdAt: 2 }
  const transcript = { messages: [first] }
  // Typed, so the empty list doesn't decide what a message is.
  const none: (typeof first)[] = []
  assert.equal(mergeSavedChat(undefined, none), undefined)
  assert.equal(mergeSavedChat(transcript, undefined), undefined)
  assert.equal(mergeSavedChat(null, none), null)
  assert.equal(mergeSavedChat(transcript, none), transcript)
  const merged = mergeSavedChat(transcript, [last])!
  assert.equal(merged.messages[0], first)
  assert.equal(merged.messages[1], last)
  assert.deepEqual(mergeSavedChat({ messages: [first, last] }, [last])!.messages, [first, last])
})

test("a streamed write moves the chat's time only once it is 15 seconds old", async (t) => {
  let now = 1_000_000
  t.mock.method(Date, "now", () => now)
  const api = await handlers()
  const db = new MemoryDb()
  const { chatId } = seedChat(db)
  const turn = await startTurn(api, db, chatId, "one")
  const movedAt = async (at: number, reply: string) => {
    now = at
    await api.progress!({ db }, { ...replyOf(turn), reply })
    return (await db.get(chatId))!.updatedAt
  }
  assert.equal(await movedAt(1_000_250, "a"), 1_000_000)
  assert.equal(await movedAt(1_015_000, "ab"), 1_000_000)
  assert.equal(await movedAt(1_015_001, "abc"), 1_015_001)
  assert.equal(await movedAt(1_020_000, "abcd"), 1_015_001)
})

test("a turn is stale two minutes after its last write, not after the chat's time", async (t) => {
  let now = 1_000_000
  t.mock.method(Date, "now", () => now)
  const api = await handlers()
  const db = new MemoryDb()
  const { chatId } = seedChat(db, { providerId: "codex" })
  const turn = await startTurn(api, db, chatId, "one")
  // The last write is inside the heartbeat, so the chat still says 1,000,000.
  now = 1_010_000
  await api.progress!({ db }, { ...replyOf(turn), reply: "Half", thought: "Thinking" })

  now = 1_010_000 + 119_000
  await assert.rejects(startTurn(api, db, chatId, "early"), /Wait for the active reply/)
  // Deleting still waits for a live turn's thread to be bound.
  await assert.rejects(api.remove!({ db }, { chatId }), /still starting/)

  now = 1_010_000 + 120_000
  await startTurn(api, db, chatId, "late")
  assert.equal((await db.get(turn.assistantMessageId))!.status, "failed")
})

test("the notification list reads only unread chats' messages, and lists the same", async () => {
  const api = await handlers("activity")
  const db = new MemoryDb()
  /** Seeds a chat and the reply that ends it. */
  const chat = (fields: Record<string, unknown>) => {
    const { chatId, ids } = seedChat(db, fields)
    return { chatId, reply: ids[1]! }
  }
  const unread = chat({ title: "Unread", isUnread: true, updatedAt: 5 })
  const writing = chat({ title: "Unread, replying", isUnread: true, status: "running", updatedAt: 4 })
  await db.patch(writing.chatId, { activeMessageId: writing.reply })
  await db.patch(writing.reply, { status: "running" })
  const lesson = chat({ title: "Lesson", isUnread: true, purpose: "teach", updatedAt: 3 })
  const read = chat({ title: "Read", isUnread: false, updatedAt: 2 })
  const open = chat({ title: "Open, replying", status: "running", updatedAt: 1 })
  await db.patch(open.chatId, { activeMessageId: open.reply })

  db.forget()
  const listed = (await api.list!({ db }, {})) as {
    chatNotifications: { id: string; title: string; status: string }[]
  }
  assert.deepEqual(
    listed.chatNotifications.map(({ id, title, status }) => [id, title, status]),
    [
      [`workspace-reply:${unread.reply}`, "Blitz replied", "completed"],
      [`workspace-reply:${writing.reply}`, "Blitz is replying", "running"],
    ]
  )
  assert.ok(!db.read(lesson.reply))
  assert.ok(!db.read(read.reply))
  assert.ok(!db.read(open.reply))
})

test("every message status the schema allows reaches one of the two reads", async () => {
  // `transcript` reads the statuses that sort before `running`, so one added
  // after it (`stopped`, say) would be in neither read.
  const api = await handlers()
  const { default: schema } = (await resolving(() => import("../convex/schema.ts"))) as unknown as {
    default: {
      tables: {
        workspaceChatMessages: {
          validator: { fields: { status: { members: { value: string }[] } } }
        }
      }
    }
  }
  const statuses = schema.tables.workspaceChatMessages.validator.fields.status.members.map(
    (member) => member.value
  )
  assert.ok(statuses.includes("running"))
  const db = new MemoryDb()
  const { chatId } = seedChat(db, {}, [])
  const ids = statuses.map((status, createdAt) =>
    db.seed("workspaceChatMessages", { chatId, role: "assistant", content: "", status, createdAt })
  )
  const read = await sameBothWays(api, db, chatId)
  assert.deepEqual(read.whole!.messages.map((message) => message.id), ids)
})
