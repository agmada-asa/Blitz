/** Checks that the piece Read aloud prepares is the piece the player then asks to have spoken. */
import assert from "node:assert/strict"
import test from "node:test"

import { openingPiece, StreamingSpeech } from "../lib/client/streaming-speech.ts"
import { SPEECH_PIECE_CHARS } from "../lib/speech-pieces.ts"

/** Finishes each scheduled piece at once, standing in for Web Audio. */
class TestSource {
  buffer: unknown = null
  onended: (() => void) | null = null
  /** Accepts the player's output connection. */
  connect() {}
  /** Releases the player's output connection. */
  disconnect() {}
  /** Completes after the player has done its bookkeeping. */
  start() { setTimeout(() => this.onended?.(), 0) }
  /** Releases a cancelled piece. */
  stop() { this.onended?.() }
}

/** The part of Web Audio the player uses. */
class TestContext {
  state = "running"
  currentTime = 0
  destination = {}
  /** Needs no user gesture here. */
  async resume() {}
  /** Returns a short piece whatever the bytes. */
  async decodeAudioData() { return { duration: 0.001 } }
  /** Stands in for the output-level analyser. */
  createAnalyser() { return { fftSize: 0, connect() {}, getFloatTimeDomainData() {} } }
  /** Stands in for the volume control. */
  createGain() { return { gain: { setTargetAtTime() {} }, connect() {} } }
  /** Creates one piece's source. */
  createBufferSource() { return new TestSource() }
}

/** Replies of the shapes chats and lessons take, all made up. */
const REPLIES: Record<string, string> = {
  "one long sentence first": "The lighthouse keeper counted the tides every evening before writing them down. That means order matters.",
  "two short sentences": "Good question. A river that bends twice slows at the second curve. Silt then settles there.",
  "heading then prose": "## Queues at a warehouse\n\nOnly one door opens at a time. The drivers take turns.",
  "bold lead": "**Short answer:** yes. Short jobs placed early cut the average wait. A long job can still hold everyone up.",
  "list": "Three things matter:\n\n- arrival order\n- job length\n- slack time\n\nEach changes the wait.",
  "two definitions": "A queue is first in, first out. A stack is last in, first out.",
  "single sentence": "That means the order of arrival decides who waits.",
  "lesson section": "### Tides\n\nThe tide rises twice a day. The moon pulls the water towards it.",
  "starts with code": "```python\nprint('tide')\n```\n\nThat prints the word once. Then it stops.",
  "starts with a table": "| door | wait |\n| --- | --- |\n| one | 4 |\n\nThe first door is slow.",
  "inline maths": "The wait is $w = a - b$ minutes. Here $a$ is the arrival time.",
  "display maths": "$$\nw = \\sum_{i} t_i\n$$\n\nThat adds up every job before yours.",
  "nested list and quote": "> Order matters. A lot.\n\n1. First job\n   - with a part\n2. Second job",
  "abbreviations": "Some jobs, e.g. unloading, take longer. Others do not.",
  "no sentence marks": "queue lengths by door",
  "Chinese": "潮汐每天涨落两次。月球把海水拉向自己。".repeat(30),
  "Hindi": "ज्वार दिन में दो बार आता है। चंद्रमा पानी को अपनी ओर खींचता है।",
  "Spanish and Greek": "¿Cuánto espera cada camión? Depende del orden. Πόσο; Λίγο.",
  "one very long sentence": `The keeper wrote ${"and then counted the tides again ".repeat(30)}until dawn.`,
  "Windows line ends": "## Tides\r\n\r\nThe tide rises. It falls again later in the day.",
}

test("the prepared opening is what playback asks for first, for every shape of reply", async t => {
  const originalContext = globalThis.AudioContext
  globalThis.AudioContext = TestContext as unknown as typeof AudioContext
  const requests: string[] = []
  t.mock.method(globalThis, "fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(JSON.parse(String(init?.body)).text)
    return new Response(new Uint8Array([1, 2]))
  })
  try {
    for (const [name, reply] of Object.entries(REPLIES)) {
      // A new voice name for each reply keeps the browser cache from answering instead.
      const opening = openingPiece(reply, true)
      requests.length = 0
      const reader = new StreamingSpeech(name, () => {}, error => assert.fail(String(error)))
      reader.update(reply, true)
      await reader.done()
      assert.ok(opening, name)
      assert.equal(opening, requests[0], name)
      // The route refuses to prepare anything longer.
      assert.ok(opening.length <= SPEECH_PIECE_CHARS, name)
    }
  } finally {
    globalThis.AudioContext = originalContext
  }
})

test("a reply still being written has no opening until something can be said", () => {
  assert.equal(openingPiece("A sentence still being", false), undefined)
  assert.equal(openingPiece("```js\nlet a = 1\n", false), undefined)
  assert.equal(openingPiece("```js\nlet a = 1\n```\n\n", true), undefined)
  assert.equal(openingPiece("", true), undefined)
  // Once its first sentence is in, the opening stays the same as the reply grows.
  const whole = "Short jobs go first. Long jobs wait their turn."
  assert.equal(openingPiece(whole.slice(0, 25), false), openingPiece(whole, true))
})
