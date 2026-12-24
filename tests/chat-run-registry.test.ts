/** Verifies exact identity, expiry, duplicate protection, cleanup, and late pauses for active chat runs. */

import assert from "node:assert/strict"
import test from "node:test"
import {
  activeChatRunCount,
  hasChatRun,
  pauseAndAwaitChatRun,
  registerChatRun,
} from "../lib/server/chat-run-registry.ts"

test("pauses only the exact registered chat run", async () => {
  const first = new AbortController()
  const second = new AbortController()
  const cleanupFirst = registerChatRun(
    "chat-a",
    "message-a",
    first,
    Date.now() + 10_000
  )
  const cleanupSecond = registerChatRun(
    "chat-b",
    "message-b",
    second,
    Date.now() + 10_000
  )

  assert.equal(await pauseAndAwaitChatRun("chat-a", "message-b", 0), false)
  assert.equal(first.signal.aborted, false)
  assert.equal(await pauseAndAwaitChatRun("chat-a", "message-a", 0), true)
  assert.equal(first.signal.aborted, true)
  assert.equal(hasChatRun("chat-a", "message-a"), false)
  assert.equal(second.signal.aborted, false)
  cleanupFirst()
  cleanupSecond()
})

test("rejects duplicate identities and cleanup cannot remove a replacement", () => {
  const first = new AbortController()
  const cleanupFirst = registerChatRun(
    "chat-duplicate",
    "message",
    first,
    Date.now() + 10_000
  )
  assert.throws(
    () =>
      registerChatRun(
        "chat-duplicate",
        "message",
        new AbortController(),
        Date.now() + 10_000
      ),
    /already active/
  )
  cleanupFirst()
  const second = new AbortController()
  const cleanupSecond = registerChatRun(
    "chat-duplicate",
    "message",
    second,
    Date.now() + 10_000
  )
  cleanupFirst()
  assert.equal(hasChatRun("chat-duplicate", "message"), true)
  cleanupSecond()
})

test("a pause that finishes late keeps a replacement run registered", async () => {
  const first = new AbortController()
  const cleanupFirst = registerChatRun(
    "chat-late-pause",
    "message",
    first,
    Date.now() + 10_000
  )
  const before = activeChatRunCount()
  // The pause aborts A and waits; A finishes and B takes the same identity.
  const pausing = pauseAndAwaitChatRun("chat-late-pause", "message", 1_000)
  assert.equal(first.signal.aborted, true)
  cleanupFirst()
  const second = new AbortController()
  const cleanupSecond = registerChatRun(
    "chat-late-pause",
    "message",
    second,
    Date.now() + 10_000
  )
  assert.equal(await pausing, true)
  assert.equal(hasChatRun("chat-late-pause", "message"), true)
  assert.equal(activeChatRunCount(), before)
  assert.equal(second.signal.aborted, false)
  cleanupSecond()
  assert.equal(hasChatRun("chat-late-pause", "message"), false)
})

test("a pause that times out still unregisters the run it paused", async () => {
  const controller = new AbortController()
  const cleanup = registerChatRun(
    "chat-slow-stop",
    "message",
    controller,
    Date.now() + 10_000
  )
  assert.equal(await pauseAndAwaitChatRun("chat-slow-stop", "message", 5), true)
  assert.equal(controller.signal.aborted, true)
  assert.equal(hasChatRun("chat-slow-stop", "message"), false)
  cleanup()
})

test("expires a run and aborts its controller", () => {
  const controller = new AbortController()
  registerChatRun("chat-expiry", "message", controller, Date.now() + 1)
  return new Promise<void>((resolve) => {
    setTimeout(() => {
      assert.equal(hasChatRun("chat-expiry", "message"), false)
      assert.equal(controller.signal.aborted, true)
      resolve()
    }, 5)
  })
})
