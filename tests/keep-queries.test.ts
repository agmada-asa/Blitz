/**
 * Checks which queries stay subscribed after a page is left, for how long, how
 * many, and what they show meanwhile, against a stand-in client that counts
 * subscriptions the way the Convex client does.
 */

import assert from "node:assert/strict"
import test, { type TestContext } from "node:test"
import { ConvexReactClient } from "convex/react"
import { makeFunctionReference } from "convex/server"

import { KEPT_QUERIES, keepRecentQueries } from "../lib/client/keep-queries.ts"

/** One query on the stand-in server: who listens and what it last answered. */
type Topic = { listeners: Set<() => void>; answer?: unknown; error?: Error }

/** A client that subscribes while anything listens to a query, as Convex does. */
function fakeClient() {
  const topics = new Map<string, Topic>()
  /** Finds or starts the record of one query and arguments. */
  const topic = (key: string) => {
    let found = topics.get(key)
    if (!found) topics.set(key, (found = { listeners: new Set() }))
    return found
  }
  const client = {
    watchQuery(query: unknown, args: Record<string, unknown> = {}) {
      const key = keyOf(query, args)
      return {
        onUpdate(callback: () => void) {
          const listener = () => callback()
          topic(key).listeners.add(listener)
          return () => {
            const current = topic(key)
            current.listeners.delete(listener)
            // Convex forgets the result once nothing listens.
            if (!current.listeners.size) topics.delete(key)
          }
        },
        localQueryResult() {
          const current = topics.get(key)
          if (current?.error) throw current.error
          return current?.answer
        },
      }
    },
  }
  return {
    client: client as unknown as Parameters<typeof keepRecentQueries>[0],
    subscribed: (query: unknown, args: Record<string, unknown> = {}) =>
      topics.has(keyOf(query, args)),
    size: () => topics.size,
    /** Delivers a result, or an error, to everything listening. */
    answer(query: unknown, args: Record<string, unknown>, value: unknown) {
      const current = topic(keyOf(query, args))
      current.error = value instanceof Error ? value : undefined
      current.answer = value instanceof Error ? undefined : value
      for (const listener of [...current.listeners]) listener()
    },
  }
}

/** Names one query and its arguments. */
function keyOf(query: unknown, args: Record<string, unknown>) {
  return JSON.stringify([
    (query as Record<symbol, string>)[Symbol.for("functionName")],
    args,
  ])
}

/** A page whose visibility a test can change. */
function fakePage() {
  const listeners = new Set<() => void>()
  const page = {
    visibilityState: "visible" as DocumentVisibilityState,
    addEventListener: (_: string, listener: () => void) =>
      listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) =>
      listeners.delete(listener),
  }
  return {
    page: page as unknown as Document,
    set(state: DocumentVisibilityState) {
      page.visibilityState = state
      for (const listener of listeners) listener()
    },
  }
}

const getProject = makeFunctionReference<"query">("projects:getProject")
const transcript = makeFunctionReference<"query">("workspaceChats:transcript")
const overview = makeFunctionReference<"query">("practice:overview")

/**
 * Keeps a client's queries until the test ends, however it ends: one left
 * subscribed holds a timer that would keep this file's process running.
 * Returns what undoes it sooner.
 */
function keep(t: TestContext, ...args: Parameters<typeof keepRecentQueries>) {
  const restore = keepRecentQueries(...args)
  t.after(restore)
  return restore
}

/** Uses a query as a mounted component does; returns what unmounting calls. */
function use(
  fake: ReturnType<typeof fakeClient>,
  query: typeof getProject,
  args: Record<string, string | number>
) {
  return fake.client.watchQuery(query, args).onUpdate(() => {})
}

/** Reads a query's current answer, as a rendering component does. */
function read(
  fake: ReturnType<typeof fakeClient>,
  query: typeof getProject,
  args: Record<string, string | number>
) {
  return fake.client.watchQuery(query, args).localQueryResult()
}

test("only page views are kept: nothing that fills a form, shows settings or counts every answer", (t) => {
  assert.deepEqual([...KEPT_QUERIES].sort(), [
    "exam:listPapers",
    "practice:overview",
    "progress:readiness",
    "progress:todayHistory",
    "progress:todayLive",
    "projectAgents:listArtifacts",
    "projects:getProject",
    "projects:listProjects",
    "sources:listForManager",
    "teach:answeredQuizzes",
    "units:get",
    "units:listForProject",
    "workspaceChats:list",
    "workspaceChats:liveReply",
    "workspaceChats:transcript",
  ])
  const fake = fakeClient()
  keep(t, fake.client)
  for (const name of [
    "progress:today",
    "settings:get",
    "exam:editorSession",
    "writing:getLatest",
    "audioSettings:get",
  ]) {
    const query = makeFunctionReference<"query">(name)
    use(fake, query, {})()
    assert.equal(fake.subscribed(query), false, name)
  }
})

test("a kept query stays live after its page is left, then expires", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const fake = fakeClient()
  keep(t, fake.client, { keepMs: 1000 })
  const args = { projectId: "a" }
  const leave = use(fake, getProject, args)
  fake.answer(getProject, args, "first")
  leave()

  fake.answer(getProject, args, "renamed")
  assert.equal(read(fake, getProject, args), "renamed")
  // A deleted record answers null at once, not the page that was left.
  fake.answer(getProject, args, null)
  assert.equal(read(fake, getProject, args), null)

  t.mock.timers.tick(999)
  assert.equal(fake.subscribed(getProject, args), true)
  t.mock.timers.tick(1)
  assert.equal(fake.subscribed(getProject, args), false)
})

test("leaving and coming back at once keeps one subscription and restarts the clock", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const fake = fakeClient()
  keep(t, fake.client, { keepMs: 1000 })
  const args = { projectId: "a" }
  const first = use(fake, getProject, args)
  first()
  const second = use(fake, getProject, args)
  // Calling an old unsubscribe again must not release the newer user.
  first()
  t.mock.timers.tick(5000)
  assert.equal(fake.subscribed(getProject, args), true)
  second()
  t.mock.timers.tick(1000)
  assert.equal(fake.size(), 0)
})

test("only so many unused queries are kept, and fewer chat transcripts", (t) => {
  const fake = fakeClient()
  keep(t, fake.client, { limit: 5, transcripts: 2 })
  const onScreen = use(fake, getProject, { projectId: "open" })
  for (let page = 0; page < 45; page += 1)
    use(fake, getProject, { projectId: `${page}` })()
  assert.equal(fake.size(), 6)
  assert.equal(fake.subscribed(getProject, { projectId: "44" }), true)
  assert.equal(fake.subscribed(getProject, { projectId: "39" }), false)
  onScreen()

  for (const chatId of ["x", "y", "z"]) use(fake, transcript, { chatId })()
  assert.equal(fake.subscribed(transcript, { chatId: "x" }), false)
  assert.equal(fake.subscribed(transcript, { chatId: "y" }), true)
  assert.equal(fake.size(), 5)
})

test("a hidden tab drops what is unused and keeps nothing new", (t) => {
  const fake = fakeClient()
  const page = fakePage()
  keep(t, fake.client, { page: page.page })
  use(fake, getProject, { projectId: "left" })()
  const onScreen = use(fake, getProject, { projectId: "open" })
  page.set("hidden")
  assert.equal(fake.subscribed(getProject, { projectId: "left" }), false)
  assert.equal(fake.subscribed(getProject, { projectId: "open" }), true)
  onScreen()
  assert.equal(fake.size(), 0)
})

test("a failed query is dropped, so coming back asks again", (t) => {
  const fake = fakeClient()
  keep(t, fake.client)
  const args = { projectId: "gone" }
  use(fake, getProject, args)()
  fake.answer(getProject, args, new Error("deleted"))
  assert.equal(fake.subscribed(getProject, args), false)

  const leave = use(fake, getProject, args)
  fake.answer(getProject, args, new Error("deleted"))
  leave()
  assert.equal(fake.size(), 0)
})

test("the previous minute shows only until the new one answers, then is dropped", (t) => {
  const fake = fakeClient()
  keep(t, fake.client)
  const before = { projectId: "a", now: 60_000 }
  const after = { projectId: "a", now: 120_000 }
  const leave = use(fake, overview, before)
  fake.answer(overview, before, "old")
  leave()

  assert.equal(read(fake, overview, after), "old")
  // Another module never borrows it.
  assert.equal(read(fake, overview, { projectId: "b", now: 120_000 }), undefined)
  use(fake, overview, after)
  assert.equal(read(fake, overview, after), "old")
  fake.answer(overview, after, "new")
  assert.equal(read(fake, overview, after), "new")
  assert.equal(fake.subscribed(overview, before), false)
})

test("undoing it drops what is unused and restores the client", (t) => {
  const fake = fakeClient()
  const original = fake.client.watchQuery
  const restore = keep(t, fake.client)
  use(fake, getProject, { projectId: "a" })()
  restore()
  assert.equal(fake.size(), 0)
  assert.equal(fake.client.watchQuery, original)
})

test("on the real client a kept query is not unsubscribed from the server when its page is left", async (t) => {
  type Change = { type: string; udfPath?: string; queryId: number }
  const sent: Change[] = []
  let opened = () => {}
  /** Settles once the client has been told its socket is open. */
  const open = new Promise<void>((resolve) => (opened = resolve))
  /** A socket that opens at once and records the subscription changes sent. */
  class Socket {
    onopen?: () => void
    onclose?: (event: { code: number; reason: string }) => void
    onmessage?: () => void
    onerror?: () => void
    /** Opens on the next turn, as a real socket does. */
    constructor() {
      setImmediate(() => {
        this.onopen?.()
        opened()
      })
    }
    /** Keeps the query changes of each message. */
    send(data: string) {
      sent.push(...(JSON.parse(data).modifications ?? []))
    }
    /** Closes on the next turn. */
    close() {
      setImmediate(() => this.onclose?.({ code: 1000, reason: "" }))
    }
  }
  const client = new ConvexReactClient("http://127.0.0.1:1", {
    webSocketConstructor: Socket as unknown as typeof WebSocket,
    logger: false,
  })
  const restore = keep(t, client)
  // Runs after `keep` lets its queries go, which needs the client. Left open,
  // the client would reconnect for ever and this file's process never exit.
  t.after(() => client.close())
  // The client connects on first use. Changes made before the socket is open
  // aren't sent one by one, so wait for it to open, not for a length of time.
  client.connectionState()
  await open

  const today = makeFunctionReference<"query">("progress:today")
  client.watchQuery(getProject, { projectId: "a" }).onUpdate(() => {})()
  client.watchQuery(today, {}).onUpdate(() => {})()

  const changes = () => sent.map((change) => change.udfPath ?? change.type)
  assert.deepEqual(changes(), ["projects:getProject", "progress:today", "Remove"])
  restore()
  assert.equal(sent.at(-1)?.type, "Remove")
  assert.equal(sent.at(-1)?.queryId, sent[0].queryId)
})

test("a chat with a reply being written is not kept", (t) => {
  const liveReply = makeFunctionReference<"query">("workspaceChats:liveReply")
  const quizzes = makeFunctionReference<"query">("teach:answeredQuizzes")
  const fake = fakeClient()
  keep(t, fake.client)
  const args = { chatId: "c" }
  /** Opens a chat as a lesson does; returns what leaving it calls, in order. */
  const open = () => {
    const leave = [transcript, liveReply, quizzes].map((query) =>
      use(fake, query, args)
    )
    return () => leave.forEach((stop) => stop())
  }
  const kept = () =>
    [transcript, liveReply, quizzes].filter((query) =>
      fake.subscribed(query, args)
    ).length

  // Left while the reply is being written.
  let leave = open()
  fake.answer(liveReply, args, [{ id: "m" }])
  leave()
  assert.equal(kept(), 0)

  // Back after it finished: kept again, until another reply starts.
  leave = open()
  fake.answer(liveReply, args, [])
  leave()
  assert.equal(kept(), 3)
  fake.answer(liveReply, args, [{ id: "n" }])
  assert.equal(kept(), 0)
})
