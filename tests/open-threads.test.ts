/**
 * Exercises keeping a chat's runtime thread open between turns: reuse by the
 * next matching turn, closing one that doesn't match, a cut-off reply, a thread
 * opened before a call's first words, and compacting a full one after a reply. Engines are in-memory fakes, so
 * no runtime process or model turn is used.
 */

import assert from "node:assert/strict"
import { test } from "node:test"

import { CardChatError } from "../lib/server/card-chat.ts"
import { claimOpenThread, openThreadWork } from "../lib/server/providers/open-threads.ts"
import {
  compactAfterReply,
  openProviderThread,
  runProviderTextTurn,
  type ProviderTextTurnOptions,
  type RunProviderTextTurnRequest,
} from "../lib/server/providers/run-text-turn.ts"
import { FakeEngine, type FakeTurn } from "./fixtures/fake-engine.ts"

/** One chat on fake engines, recording every engine its turns create. */
function chat(key: string, script?: (turn: FakeTurn) => void) {
  const engines: FakeEngine[] = []
  const options: ProviderTextTurnOptions = {
    openThreadKey: key,
    createEngine: () => {
      const engine = new FakeEngine("claude", script)
      engines.push(engine)
      return engine
    },
  }
  const request = {
    providerId: "claude-code",
    workspaceDirectory: "/tmp/blitz-owned-workspace",
    model: "haiku",
    sandbox: "read-only",
    approvalPolicy: "never",
  } as const satisfies Omit<RunProviderTextTurnRequest, "prompt">
  return {
    engines,
    options,
    request,
    /** Sends one message in the chat. */
    send: (overrides: Partial<RunProviderTextTurnRequest> = {}) =>
      runProviderTextTurn({ ...request, prompt: "Question", ...overrides }, options),
    /** Engines that ran a turn or opened a thread; a turn that reuses one makes a spare. */
    used: () => engines.filter((engine) => engine.started.length || engine.resumed.length),
  }
}

test("a chat's next turn runs on the thread its last one left open", async () => {
  const { send, used, engines } = chat("reuse")
  const first = await send()
  assert.equal(used()[0].closed, false)
  const second = await send({ threadId: first.threadId })
  assert.equal(second.threadId, first.threadId)
  assert.equal(used().length, 1)
  assert.equal(used()[0].runs.length, 2)
  assert.equal(used()[0].resumed.length, 0)
  // The engine the second turn had ready but did not need is closed.
  assert.deepEqual(engines.map((engine) => engine.closed), [false, true])
})

test("a turn with other settings, another thread, or a plan opens its own and closes the open one", async () => {
  const { send, used } = chat("mismatch")
  await send()
  await send({ threadId: "thr_new", model: "sonnet" })
  assert.equal(used()[0].closed, true)
  assert.equal(used()[1].resumed[0].id, "thr_new")
  await send({ threadId: "thr_other", model: "sonnet" })
  assert.equal(used()[1].closed, true)
  assert.equal(used()[2].resumed[0].id, "thr_other")
  // Plan mode changes the thread itself, so that one is not left open either.
  await send({ threadId: "thr_other", model: "sonnet", mode: "plan" })
  assert.equal(used()[2].closed, true)
  assert.equal(used()[3].closed, true)
  // A conversation started over never lands on a thread that has history.
  await send()
  await send()
  assert.equal(used()[4].closed, true)
  assert.equal(used()[5].started.length, 1)
})

test("a reply the learner cuts off leaves the thread open; a failed one closes it", async () => {
  const controller = new AbortController()
  let next: "cut" | "answer" | "fail" = "cut"
  const { send, used } = chat("cut-off", (turn) => {
    if (next === "answer") return turn.answer("Sure.")
    turn.push({ type: "turn.started" })
    if (next === "cut") setTimeout(() => controller.abort(), 5)
    else turn.finish({ status: "failed", error: { kind: "connection", message: "Gone" } })
  })
  await assert.rejects(
    send({ signal: controller.signal }),
    (error: unknown) => error instanceof CardChatError && error.reason === "aborted"
  )
  next = "answer"
  assert.equal((await send({ threadId: "thr_new" })).text, "Sure.")
  assert.equal(used().length, 1)
  assert.equal(used()[0].runs.length, 2)
  next = "fail"
  await assert.rejects(send({ threadId: "thr_new" }))
  assert.equal(used()[0].closed, true)
})

test("a call's thread is opened once before its first turn, which takes it", async () => {
  const { send, used, options, request } = chat("call")
  assert.equal(await openProviderThread("call", request, options), true)
  assert.equal(used()[0].prewarms.length, 1)
  const first = await send()
  assert.equal(used().length, 1)
  assert.equal(used()[0].runs.length, 1)
  // Talk pressed again finds the thread the last reply left, and keeps it.
  assert.equal(
    await openProviderThread("call", { ...request, threadId: first.threadId }, options),
    true
  )
  await send({ threadId: first.threadId })
  assert.equal(used().length, 1)
  assert.equal(used()[0].runs.length, 2)
})

test("a thread that fails to open, or that nobody takes, is let go", async () => {
  const failed = chat("fails-to-open")
  const engine = new FakeEngine("claude")
  engine.startError = new Error("Not signed in")
  let unused = 0
  const opened = await openProviderThread("fails-to-open", failed.request, {
    createEngine: () => engine,
    onUnused: () => { unused += 1 },
  })
  assert.equal(opened, false)
  assert.equal(engine.closed, true)
  assert.equal(unused, 1)
  assert.equal((await failed.send()).text, "A clear answer.")

  const replaced = chat("replaced")
  await openProviderThread("replaced", replaced.request, {
    ...replaced.options,
    onUnused: () => { unused += 1 },
  })
  // A turn came and couldn't use it: the chat is in use, so nothing is tidied up.
  await replaced.send({ model: "sonnet" })
  assert.equal(replaced.used()[0].closed, true)
  assert.equal(unused, 1)
  // Another chat's thread takes the place of one still waiting.
  const waiting = chat("waiting")
  await openProviderThread("waiting", waiting.request, {
    ...waiting.options,
    onUnused: () => { unused += 1 },
  })
  const newer = chat("newer")
  await openProviderThread("newer", newer.request, newer.options)
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(waiting.used()[0].closed, true)
  assert.equal(unused, 2)
  // A turn that comes while its chat's thread is closing keeps the chat's folder, which isn't tidied up.
  const claimed = chat("claimed")
  await openProviderThread("claimed", claimed.request, {
    ...claimed.options,
    onUnused: () => { unused += 1 },
  })
  const last = chat("last")
  await openProviderThread("last", last.request, last.options)
  await claimOpenThread("claimed")
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(claimed.used()[0].closed, true)
  assert.equal(unused, 2)
  // Tidying up that has already begun is waited for, so the turn makes the folder after it.
  let tidied = false
  const tidying = chat("tidying")
  await openProviderThread("tidying", tidying.request, {
    ...tidying.options,
    onUnused: () => new Promise((resolve) => setTimeout(() => { tidied = true; resolve() }, 20)),
  })
  await openProviderThread("last", last.request, last.options)
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(tidied, false)
  await claimOpenThread("tidying")
  assert.equal(tidied, true)
  // So does a turn that came before the thread opened for it was ready to be used.
  const early = chat("early")
  await claimOpenThread("early")
  await openProviderThread("early", early.request, {
    ...early.options,
    onUnused: () => { unused += 1 },
  })
  await openProviderThread("last", last.request, last.options)
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(early.used()[0].closed, true)
  assert.equal(unused, 2)
  // OpenCode and Antigravity can't open a thread early.
  assert.equal(
    await openProviderThread("acp", { ...replaced.request, providerId: "opencode" }),
    false
  )
})

/** Context usage of a chat too full for its next message. */
const FULL = { usedTokens: 340_000, maxTokens: 400_000, percent: 85 }

/** Lets timers and promises already due run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 10))

/** A chat whose first reply has left a thread open with the given context usage. */
async function answeredChat(key: string, usage = FULL) {
  const conversation = chat(key)
  const { threadId } = await conversation.send()
  const engine = conversation.used()[0]
  engine.contextReport = usage
  /** Lets the compaction finish, even one that a busy machine has yet to start. */
  let finish = () => {}
  const finished = new Promise<void>((resolve) => (finish = resolve))
  engine.compactScript = (turn) =>
    void finished.then(() => {
      turn.push({ type: "compacted" })
      turn.finish({ status: "completed" })
    })
  return { ...conversation, engine, threadId, finish }
}

test("a full chat compacts after its reply, and the next turn carries on in the same thread", async () => {
  const { send, engine, threadId, used, finish } = await answeredChat("full")
  const order: string[] = []
  const compacting = compactAfterReply("full", (compacted) => order.push(compacted))
  await settle()
  assert.deepEqual(engine.compactions, [threadId])
  const free = openThreadWork("full")!.then(() => order.push("free"))
  finish()
  await compacting
  await free
  // What the thread held is forgotten before a turn can count on it.
  assert.deepEqual(order, [threadId, "free"])
  await send({ threadId })
  assert.equal(used().length, 1)
  assert.equal(engine.runs.length, 2)
  assert.equal(engine.closed, false)
})

test("a chat with room, one with no thread open, and one not used yet are left alone", async () => {
  const roomy = await answeredChat("roomy", {
    usedTokens: 200_000,
    maxTokens: 400_000,
    percent: 50,
  })
  await compactAfterReply("roomy")
  assert.deepEqual(roomy.engine.compactions, [])
  await compactAfterReply("never-opened")
  const fresh = chat("fresh")
  await openProviderThread("fresh", fresh.request, fresh.options)
  fresh.used()[0].contextReport = FULL
  await compactAfterReply("fresh")
  assert.deepEqual(fresh.used()[0].compactions, [])
})

test("a message sent during the compaction waits for it, and the chat says why", async () => {
  const { request, options, engine, threadId, finish } = await answeredChat("waits")
  const events: string[] = []
  const compacting = compactAfterReply("waits")
  await settle()
  const reply = runProviderTextTurn(
    { ...request, prompt: "Question", threadId },
    { ...options, onEvent: (event) => events.push(event.type) }
  )
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(engine.runs.length, 1)
  assert.deepEqual(events, ["compacting"])
  finish()
  const result = await reply
  await compacting
  assert.equal(engine.runs.length, 2)
  assert.deepEqual(events.slice(0, 3), ["compacting", "compacted", "turn-started"])
  // The learner waited for all of it, so the reply's time says so.
  assert.ok((result.durationMs ?? 0) >= 40)
})

test("a message that comes before the compaction starts goes first", async () => {
  const { send, engine, threadId } = await answeredChat("goes-first")
  const compacting = compactAfterReply("goes-first")
  await send({ threadId })
  await compacting
  assert.deepEqual(engine.compactions, [])
  assert.equal(engine.runs.length, 2)
})

test("stopping a message that is waiting leaves the compaction to finish", async () => {
  const { send, engine, threadId, finish } = await answeredChat("stopped")
  const compacting = compactAfterReply("stopped")
  await settle()
  const controller = new AbortController()
  const reply = send({ threadId, signal: controller.signal })
  controller.abort()
  await assert.rejects(
    reply,
    (error: unknown) => error instanceof CardChatError && error.reason === "aborted"
  )
  finish()
  await compacting
  await send({ threadId })
  assert.equal(engine.runs.length, 2)
})

test("another chat's reply, or typing, never opens a conversation that is compacting", async () => {
  const { send, request, options, engine, threadId, used, finish } = await answeredChat("evicted")
  const compacting = compactAfterReply("evicted")
  await settle()
  // One thread is kept open, so this takes the compacting one's place.
  await chat("other").send()
  assert.equal(engine.closed, false)
  assert.equal(await openProviderThread("evicted", { ...request, threadId }, options), false)
  const reply = send({ threadId })
  await settle()
  assert.equal(used().length, 1)
  finish()
  await compacting
  await reply
  assert.equal(engine.closed, true)
  assert.equal(used()[1].resumed[0].id, threadId)
})

test("a failed compaction keeps the thread for the next turn", async () => {
  const { send, engine, threadId, used } = await answeredChat("declined")
  engine.compactScript = (turn) => turn.finish({ status: "failed" })
  const warn = console.warn
  console.warn = () => {}
  try {
    await compactAfterReply("declined")
  } finally {
    console.warn = warn
  }
  await send({ threadId })
  assert.equal(used().length, 1)
  assert.equal(engine.runs.length, 2)
})
