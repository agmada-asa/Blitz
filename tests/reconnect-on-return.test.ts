/**
 * Tests the check made when the page comes back, against the real Convex client
 * over a stand-in WebSocket. An upgrade that changes how the client drives its
 * socket fails here: it must still reconnect and resend an unfinished change.
 */

import assert from "node:assert/strict"
import test, { type TestContext } from "node:test"
import { BaseConvexClient } from "convex/browser"

import {
  ANSWER_WAIT_MS,
  MAX_ANSWER_WAIT_MS,
  onPageReturn,
  returnAwareSockets,
} from "../lib/client/reconnect-on-return.ts"

/** A message the client sent, as parsed JSON. */
type Sent = { type: string; requestId?: number; sessionId?: string }

/** A WebSocket the test opens and speaks through by hand. */
class FakeSocket extends EventTarget {
  static OPEN = 1
  static made: FakeSocket[] = []

  readyState = 0
  closed = 0
  sent: Sent[] = []
  onopen: ((event: unknown) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  onmessage: ((event: unknown) => void) | null = null
  onclose: ((event: unknown) => void) | null = null

  /** Records the socket so the test can find each one the client makes. */
  constructor() {
    super()
    FakeSocket.made.push(this)
  }

  /** Records what the client sends. */
  send(text: string) {
    this.sent.push(JSON.parse(text))
  }

  /** Starts closing and never finishes, like a close on a dead link. */
  close() {
    this.closed += 1
    this.readyState = 2
  }

  /** Completes the handshake. */
  open() {
    this.readyState = 1
    this.onopen?.({})
  }

  /** Delivers a message from the server; a ping of any size by default. */
  receive(padding = "") {
    const data = JSON.stringify({ type: "Ping", padding })
    const event = new MessageEvent("message", { data })
    this.onmessage?.(event)
    this.dispatchEvent(event)
  }
}

/**
 * Connects a real client through the watched sockets and opens the first one.
 *
 * `Date.now()` reads `clock.now`, which only the test moves. On the real clock,
 * a millisecond passing between a send and a check shortens the wait by one.
 *
 * @returns The client, the check, the first socket, and the clock.
 */
function connect(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const clock = { now: 0 }
  t.mock.method(Date, "now", () => clock.now)
  FakeSocket.made = []
  const sockets = returnAwareSockets(FakeSocket as unknown as typeof WebSocket)
  const client = new BaseConvexClient("http://127.0.0.1:3210", () => {}, {
    webSocketConstructor: sockets.WebSocket,
    logger: false,
  })
  t.after(() => void client.close())
  const first = FakeSocket.made[0]
  first.open()
  /** Runs one check that asks the server for `settings:ping`. */
  const check = () =>
    sockets.check(
      () => client.subscribe("settings:ping", { nonce: Date.now() }).unsubscribe
    )
  return { client, check, first, clock }
}

test("a silent socket is replaced and an unfinished change is sent again", (t) => {
  const { client, check, first } = connect(t)
  first.receive()
  void client.mutation("cards:rate", {})
  const change = first.sent.find((message) => message.type === "Mutation")
  assert.ok(change)

  // The change is unanswered, so a large answer could be on its way.
  check()
  t.mock.timers.tick(MAX_ANSWER_WAIT_MS - 1)
  assert.equal(first.closed, 0)
  t.mock.timers.tick(1)
  assert.equal(first.closed, 1)
  assert.equal(first.onclose, null)

  // The client's own backoff, under two seconds after one lost connection.
  t.mock.timers.tick(2_000)
  assert.equal(FakeSocket.made.length, 2)
  const second = FakeSocket.made[1]
  second.open()
  const connected = second.sent.find((message) => message.type === "Connect")
  assert.equal(
    connected?.sessionId,
    first.sent.find((message) => message.type === "Connect")?.sessionId
  )
  assert.deepEqual(
    second.sent
      .filter((message) => message.type === "Mutation")
      .map((message) => message.requestId),
    [change.requestId]
  )
})

test("a send left unanswered long before the return doesn't lengthen the wait", (t) => {
  const { client, check, first, clock } = connect(t)
  first.receive()
  const kept = client.subscribe("projects:listProjects", {})
  first.receive()
  // The link dies, then the page is hidden, which drops its kept queries.
  kept.unsubscribe()
  clock.now += 60_000
  check()
  t.mock.timers.tick(ANSWER_WAIT_MS - 1)
  assert.equal(first.closed, 0)
  t.mock.timers.tick(1)
  assert.equal(first.closed, 1)
})

test("any answer keeps the socket", (t) => {
  const { check, first } = connect(t)
  first.receive()
  check()
  t.mock.timers.tick(ANSWER_WAIT_MS - 1)
  first.receive()
  t.mock.timers.tick(MAX_ANSWER_WAIT_MS)
  assert.equal(first.closed, 0)
  assert.equal(FakeSocket.made.length, 1)
})

test("a socket that has delivered large messages gets longer", (t) => {
  const { check, first } = connect(t)
  first.receive("x".repeat(3_000_000))
  check()
  t.mock.timers.tick(ANSWER_WAIT_MS + 9_000)
  assert.equal(first.closed, 0)
  t.mock.timers.tick(2_000)
  assert.equal(first.closed, 1)
})

test("returns in a row ask once, and a new socket is left to load", (t) => {
  const { client, check, first } = connect(t)
  first.receive()
  check()
  check()
  check()
  assert.equal(
    first.sent.filter((message) =>
      JSON.stringify(message).includes("settings:ping")
    ).length,
    1
  )
  t.mock.timers.tick(ANSWER_WAIT_MS)
  t.mock.timers.tick(2_000)
  const second = FakeSocket.made[1]
  second.open()

  // Nothing has arrived on it yet: it may be a long download.
  check()
  t.mock.timers.tick(MAX_ANSWER_WAIT_MS)
  assert.equal(second.closed, 0)
  assert.equal(client.connectionState().isWebSocketConnected, true)
})

test("a timer that fires late asks again before judging", (t) => {
  const { check, first, clock } = connect(t)
  first.receive()
  check()
  // The device sleeps: the clock jumps an hour before the timer runs.
  clock.now += 3_600_000
  t.mock.timers.tick(ANSWER_WAIT_MS)
  assert.equal(first.closed, 0)
  t.mock.timers.tick(ANSWER_WAIT_MS)
  assert.equal(first.closed, 1)
})

test("only a return to the page runs a check", () => {
  let checks = 0
  const window = new EventTarget()
  const document = Object.assign(new EventTarget(), {
    visibilityState: "hidden",
  })
  const stop = onPageReturn(() => checks++, { window, document })
  /** Fires `pageshow` as a first load or a back-forward restore would. */
  const show = (persisted: boolean) =>
    window.dispatchEvent(
      Object.assign(new Event("pageshow"), { persisted })
    )

  document.dispatchEvent(new Event("visibilitychange"))
  show(false)
  assert.equal(checks, 0)

  document.visibilityState = "visible"
  document.dispatchEvent(new Event("visibilitychange"))
  show(true)
  window.dispatchEvent(new Event("online"))
  assert.equal(checks, 3)

  stop()
  window.dispatchEvent(new Event("online"))
  assert.equal(checks, 3)
})
