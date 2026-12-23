/**
 * Exercises keeping a chat's runtime thread open between turns: reuse by the
 * next matching turn, closing one that doesn't match, a cut-off reply, and a
 * thread opened before a call's first words. Engines are in-memory fakes, so
 * no runtime process or model turn is used.
 */

import assert from "node:assert/strict"
import { test } from "node:test"

import { CardChatError } from "../lib/server/card-chat.ts"
import { claimOpenThread } from "../lib/server/providers/open-threads.ts"
import {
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
