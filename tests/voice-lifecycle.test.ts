/**
 * Regression tests for the local voice review fixes: no capture in a hidden tab, muting drops
 * in-flight transcripts, and stopping an empty dictation still answers.
 */
import assert from "node:assert/strict"
import test from "node:test"
import { HIDDEN_START_MESSAGE, VoiceConnection, type VoiceEvent } from "../lib/client/voice-connection.ts"
import type { Mic } from "../lib/client/voice-mic.ts"
import { VoiceTurns, type VoiceTurnHost } from "../scripts/voice-turns.ts"

/** Page visibility and listeners standing in for `document`. */
class TestDocument {
  hidden = false
  private listeners = new Set<() => void>()
  /** Registers a visibility listener. */
  addEventListener(_type: string, listener: () => void) { this.listeners.add(listener) }
  /** Removes a visibility listener. */
  removeEventListener(_type: string, listener: () => void) { this.listeners.delete(listener) }
  /** Hides the page and notifies listeners, as a tab switch does. */
  hide() { this.hidden = true; for (const listener of [...this.listeners]) listener() }
  /** Number of registered listeners, to check close() releases them. */
  get count() { return this.listeners.size }
}

/** A voice socket that opens, accepts the start message and reports ready when the test says so. */
class TestSocket {
  static OPEN = 1
  static last: TestSocket | undefined
  readyState = 0
  bufferedAmount = 0
  sent: unknown[] = []
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  onclose: ((event: { reason: string }) => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  /** Opens on the next tick, like a real socket. */
  constructor() {
    TestSocket.last = this
    setTimeout(() => { this.readyState = 1; this.onopen?.() }, 0)
  }
  /** Records sent frames and messages. */
  send(value: unknown) { this.sent.push(value) }
  /** Closes and reports it once. */
  close() { if (this.readyState === 3) return; this.readyState = 3; this.onclose?.({ reason: "" }) }
  /** Delivers one server message. */
  deliver(value: object) { this.onmessage?.({ data: JSON.stringify(value) }) }
}

/** Installs browser globals for one test and returns the fake page. */
function browser(t: { after(fn: () => void): void }): TestDocument {
  const page = new TestDocument()
  const saved = { window: globalThis.window, document: globalThis.document, WebSocket: globalThis.WebSocket }
  Object.assign(globalThis, { window: { isSecureContext: true }, document: page, WebSocket: TestSocket })
  const fetch = globalThis.fetch
  globalThis.fetch = async () => Response.json({ url: "ws://voice.test/voice" })
  t.after(() => { Object.assign(globalThis, saved); globalThis.fetch = fetch; TestSocket.last = undefined })
  return page
}

/** A microphone opener that records whether capture was requested and released. */
function recorder() {
  const state = { opened: 0, stopped: 0, heard: undefined as ((packet: Int16Array) => void) | undefined }
  const release: { resolve: (mic: Mic) => void } = { resolve: () => {} }
  const mic: Mic = { mute() {}, stop() { state.stopped++ } }
  return {
    state, mic, release,
    /** Opens at once. */
    open: async (heard: (packet: Int16Array) => void) => { state.opened++; state.heard = heard; return mic },
    /** Waits until the test grants permission. */
    slow: (heard: (packet: Int16Array) => void) => {
      state.opened++; state.heard = heard
      return new Promise<Mic>(resolve => { release.resolve = resolve })
    },
  }
}

/** Waits for queued timers and promise callbacks. */
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

/** Fails instead of hanging when a start never notices the hidden page. */
function within<T>(promise: Promise<T>, ms = 1000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error("start did not settle")), ms) })
  return Promise.race([promise, late]).finally(() => clearTimeout(timer))
}

test("a page hidden while models warm never opens the microphone", async t => {
  const page = browser(t)
  const mic = recorder()
  const events: VoiceEvent[] = []
  const connection = new VoiceConnection(event => events.push(event), mic.open)
  try {
    const started = connection.start("voice")
    await tick(); await tick()
    // Models are still warming: the server has not said ready.
    page.hide()
    await assert.rejects(within(started), { message: HIDDEN_START_MESSAGE })
    assert.equal(mic.state.opened, 0)
    assert.deepEqual(events.map(event => event.type), ["closed"])
    assert.equal(page.count, 0)
  } finally { connection.close() }
})

test("a page already hidden at start never contacts the service", async t => {
  const page = browser(t)
  page.hidden = true
  const mic = recorder()
  const connection = new VoiceConnection(() => {}, mic.open)
  await assert.rejects(connection.start("dictate"), { message: HIDDEN_START_MESSAGE })
  assert.equal(TestSocket.last, undefined)
  assert.equal(mic.state.opened, 0)
})

test("a permission grant that arrives after the page is hidden is released, and no packet is sent", async t => {
  const page = browser(t)
  const mic = recorder()
  const connection = new VoiceConnection(() => {}, mic.slow)
  try {
    const started = connection.start("voice")
    await tick(); await tick()
    TestSocket.last!.deliver({ type: "ready" })
    await tick()
    assert.equal(mic.state.opened, 1)
    page.hide()
    mic.release.resolve(mic.mic)
    await assert.rejects(within(started), { message: HIDDEN_START_MESSAGE })
    assert.equal(mic.state.stopped, 1)
    mic.state.heard?.(new Int16Array(512))
    assert.ok(TestSocket.last!.sent.every(value => typeof value === "string"))
  } finally { connection.close() }
})

test("a visible session streams packets and stops them when hidden", async t => {
  const page = browser(t)
  const mic = recorder()
  const connection = new VoiceConnection(() => {}, mic.open)
  const started = connection.start("voice")
  await tick(); await tick()
  TestSocket.last!.deliver({ type: "ready" })
  await started
  mic.state.heard?.(new Int16Array(512))
  assert.equal(TestSocket.last!.sent.filter(value => typeof value !== "string").length, 1)
  page.hide()
  assert.equal(mic.state.stopped, 1)
  mic.state.heard?.(new Int16Array(512))
  assert.equal(TestSocket.last!.sent.filter(value => typeof value !== "string").length, 1)
})

/** What a socket was sent, in order: each message's type, and `audio` with a packet's first sample. */
const order = (socket: TestSocket) => socket.sent.map(value => typeof value === "string"
  ? JSON.parse(value).type as string
  : `audio ${new Int16Array(value as ArrayBuffer)[0]}`)

test("dictation listens before the models are ready, then sends what it heard in order", async t => {
  browser(t)
  const mic = recorder()
  const connection = new VoiceConnection(() => {}, mic.open)
  try {
    // Resolves with the microphone open, though the service hasn't said ready.
    await within(connection.start("dictate"))
    mic.state.heard?.(new Int16Array(512).fill(1))
    await tick(); await tick()
    mic.state.heard?.(new Int16Array(512).fill(2))
    assert.deepEqual(order(TestSocket.last!), ["start"])
    TestSocket.last!.deliver({ type: "ready" })
    await tick()
    mic.state.heard?.(new Int16Array(512).fill(3))
    assert.deepEqual(order(TestSocket.last!), ["start", "held", "audio 1", "audio 2", "audio 3"])
    assert.equal(JSON.parse(TestSocket.last!.sent[1] as string).samples, 1024)
  } finally { connection.close() }
})

test("dictation stopped before the models are ready still sends its words, then the stop", async t => {
  browser(t)
  const mic = recorder()
  const connection = new VoiceConnection(() => {}, mic.open)
  try {
    await within(connection.start("dictate"))
    mic.state.heard?.(new Int16Array(512).fill(1))
    connection.finish()
    assert.equal(mic.state.stopped, 1)
    await tick(); await tick()
    TestSocket.last!.deliver({ type: "ready" })
    await tick()
    assert.deepEqual(order(TestSocket.last!), ["start", "held", "audio 1", "stop"])
  } finally { connection.close() }
})

test("a long wait's audio leaves room in the queue, and doesn't count as a slow connection", async t => {
  browser(t)
  const mic = recorder()
  const events: VoiceEvent[] = []
  const connection = new VoiceConnection(event => events.push(event), mic.open)
  try {
    await within(connection.start("dictate"))
    for (let packet = 0; packet < 300; packet++) mic.state.heard?.(new Int16Array(512))
    await tick(); await tick()
    const socket = TestSocket.last!
    const send = socket.send.bind(socket)
    socket.send = value => { if (typeof value !== "string") socket.bufferedAmount += 1024; send(value) }
    socket.deliver({ type: "ready" })
    await tick()
    assert.ok(socket.bufferedAmount < 128_000)
    // The network takes what was queued, and the rest follows with the next packets.
    for (let packet = 0; packet < 10; packet++) { socket.bufferedAmount = 0; mic.state.heard?.(new Int16Array(512)) }
    assert.equal(socket.sent.filter(value => typeof value !== "string").length, 310)
    assert.deepEqual(events, [])
  } finally { connection.close() }
})

test("a service that fails while dictation is listening is reported, and the microphone released", async t => {
  browser(t)
  const mic = recorder()
  const events: VoiceEvent[] = []
  const connection = new VoiceConnection(event => events.push(event), mic.open)
  await within(connection.start("dictate"))
  await tick(); await tick()
  TestSocket.last!.deliver({ type: "error", message: "Speech isn't ready." })
  await tick()
  assert.deepEqual(events.map(event => event.message ?? event.type), ["Speech isn't ready.", "closed"])
  assert.equal(mic.state.stopped, 1)
})

test("dictation hidden while its microphone opens releases it and sends no audio", async t => {
  const page = browser(t)
  const mic = recorder()
  const connection = new VoiceConnection(() => {}, mic.slow)
  const started = connection.start("dictate")
  await tick(); await tick()
  page.hide()
  mic.release.resolve(mic.mic)
  await assert.rejects(within(started), { message: HIDDEN_START_MESSAGE })
  assert.equal(mic.state.stopped, 1)
  mic.state.heard?.(new Int16Array(512))
  assert.ok(TestSocket.last!.sent.every(value => typeof value === "string"))
})

test("words recorded while the models loaded are neither trimmed nor split before the detector catches up", async () => {
  const fake = host()
  const turns = new VoiceTurns(fake.value, { captionMs: 60_000 })
  const heard: number[] = []
  fake.value.transcribe = async pcm => { heard.push(pcm.length / 32000); return "words" }
  turns.heldBack(16000 * 5)
  for (let second = 0; second < 5; second++) turns.audio(Buffer.alloc(32000))
  // The detector reports speech from 0.5 s, then a finished sentence, only once all five seconds are in.
  turns.speech(0.5)
  turns.commit()
  assert.deepEqual(heard, [])
  turns.audio(Buffer.alloc(64000))
  turns.commit()
  // Speech this close to the start keeps all the audio before it too.
  assert.deepEqual(heard, [7])
  turns.clear()
})

test("a sentence begun while the last pause is judged keeps its first word", async () => {
  const fake = host()
  const turns = new VoiceTurns(fake.value, { captionMs: 60_000 })
  const heard: number[][] = []
  fake.value.transcribe = async pcm => { heard.push([...new Set(pcm)]); return "words" }
  /** A second of audio whose every byte is [value], so the test can see where each second went. */
  const second = (value: number) => Buffer.alloc(32000, value)
  turns.speech(0, Date.now() - 1000)
  turns.audio(second(1))
  // The head start covers second 1. The next sentence begins before the pause is judged to end this one.
  turns.pause()
  turns.audio(second(2))
  turns.commit()
  turns.speech(2.4)
  turns.audio(second(3))
  await turns.take()
  assert.deepEqual(heard, [[1], [2, 3]])
  turns.clear()
})

test("stopping keeps words said after the last pause that the detector hasn't reported", async () => {
  const fake = host()
  const turns = new VoiceTurns(fake.value, { captionMs: 60_000 })
  const heard: number[] = []
  fake.value.transcribe = async pcm => { heard.push(pcm.length / 32000); return `${heard.at(-1)} seconds` }
  turns.speech(0, Date.now() - 1000)
  turns.audio(Buffer.alloc(32000))
  turns.pause()
  turns.audio(Buffer.alloc(32000))
  await turns.take()
  assert.deepEqual(heard, [1, 2])
  assert.equal(fake.sent.find(message => message.type === "user")?.text, "2 seconds")
  // With nothing after the pause, the head start is the answer.
  turns.speech(2, Date.now() - 1000)
  turns.audio(Buffer.alloc(32000))
  turns.pause()
  await turns.take()
  assert.equal(heard.length, 3)
})

test("a pause reported while the detector is behind starts no transcript", () => {
  const fake = host()
  const turns = new VoiceTurns(fake.value, { captionMs: 60_000 })
  turns.heldBack(16000 * 5)
  for (let second = 0; second < 5; second++) turns.audio(Buffer.alloc(32000))
  turns.speech(0, Date.now() - 1000)
  turns.pause()
  assert.equal(fake.pending.length, 0)
  turns.clear()
})

test("a dictation stopped before the models are ready gives up if they never are", async t => {
  browser(t)
  const mic = recorder()
  const events: VoiceEvent[] = []
  const connection = new VoiceConnection(event => events.push(event), mic.open)
  t.mock.timers.enable({ apis: ["setTimeout"] })
  await connection.start("dictate")
  // Lets the socket be made, which sets its own timer.
  await new Promise(resolve => setImmediate(resolve))
  connection.finish()
  t.mock.timers.tick(59_000)
  assert.equal(events.length, 0)
  t.mock.timers.tick(1_000)
  assert.deepEqual(events.map(event => event.type), ["error", "closed"])
})

/** A turn host whose transcriptions finish only when the test resolves them. */
function host() {
  const sent: Array<{ type: string; text?: string; state?: string; message?: string }> = []
  const pending: Array<(text: string) => void> = []
  let closed = false
  const value: VoiceTurnHost = {
    transcribe: () => new Promise<string>(resolve => { pending.push(resolve) }),
    send: message => { sent.push(message as (typeof sent)[number]) },
    endTurn: () => {},
    log: () => {},
    fail: error => { sent.push({ type: "error", message: String(error) }) },
    closed: () => closed,
  }
  return { value, sent, pending, close: () => { closed = true } }
}

test("muting while a turn is transcribed drops that transcript", async () => {
  const fake = host()
  const turns = new VoiceTurns(fake.value)
  turns.mode = "voice"
  turns.speech()
  turns.audio(Buffer.alloc(3200))
  const taken = turns.take()
  assert.equal(fake.pending.length, 1)
  turns.reset()
  // New audio is accepted straight away after unmuting.
  assert.equal(turns.transcribing, false)
  fake.pending[0]("words spoken before mute")
  await taken
  assert.equal(fake.sent.some(message => message.type === "user"), false)
  assert.equal(fake.sent.at(-1)?.state, "listening")
})

test("muting drops a speculative transcript started at a pause", async () => {
  const fake = host()
  const turns = new VoiceTurns(fake.value)
  turns.mode = "voice"
  turns.speech()
  turns.audio(Buffer.alloc(3200))
  await new Promise(resolve => setTimeout(resolve, 110))
  turns.pause()
  assert.equal(fake.pending.length, 1)
  turns.reset()
  fake.pending[0]("stale early words")
  // A later turn transcribes its own audio, not the stale speculative result.
  turns.speech()
  turns.audio(Buffer.alloc(3200))
  const taken = turns.take()
  assert.equal(fake.pending.length, 2)
  fake.pending[1]("fresh words")
  await taken
  assert.deepEqual(fake.sent.filter(message => message.type === "user").map(message => message.text), ["fresh words"])
})

test("stopping dictation before the first audio packet still answers", async () => {
  const fake = host()
  const turns = new VoiceTurns(fake.value)
  turns.mode = "dictate"
  await turns.take()
  assert.deepEqual(fake.sent, [{ type: "user", text: "" }])
  assert.equal(fake.pending.length, 0)
})

test("a dictation that closes before transcription finishes sends nothing", async () => {
  const fake = host()
  const turns = new VoiceTurns(fake.value)
  turns.audio(Buffer.alloc(3200))
  const taken = turns.take()
  fake.close()
  fake.pending[0]("late words")
  await taken
  assert.equal(fake.sent.some(message => message.type === "user"), false)
})
