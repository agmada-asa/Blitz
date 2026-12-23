/**
 * Conversation audio around a reply that is playing: speech reported a moment late keeps its first
 * words and loses the echo before it, an echo alone leaves nothing behind, and captions keep pace.
 */
import assert from "node:assert/strict"
import test from "node:test"
import { VoiceConnection } from "../lib/client/voice-connection.ts"
import { VoiceTurns, type VoiceTurnHost } from "../scripts/voice-turns.ts"

/** A second of 16 kHz PCM16. */
const SECOND = 32000

/** A turn host that keeps the audio it's asked to transcribe and answers at once. */
function host(extra: Partial<VoiceTurnHost> = {}) {
  const heard: Buffer[] = []
  const sent: Array<{ type: string; text?: string }> = []
  let ended = 0
  const value: VoiceTurnHost = {
    transcribe: async pcm => { heard.push(pcm); return "Wait, stop there" },
    send: message => { sent.push(message as (typeof sent)[number]) },
    endTurn: () => { ended++ },
    log: () => {},
    fail: error => { throw error },
    closed: () => false,
    ...extra,
  }
  const turns = new VoiceTurns(value, { captionMs: 60_000 })
  turns.mode = "voice"
  return { turns, heard, sent, ended: () => ended }
}

/** One second of audio whose every byte is [value], so a test can see which seconds were kept. */
const second = (value: number) => Buffer.alloc(SECOND, value)

test("speech reported late keeps its start, and the audio from well before it goes", async () => {
  const { turns, heard } = host()
  for (const value of [1, 2, 3, 4]) turns.audio(second(value))
  // Judged at 4 s to have started at 3.2 s: 0.3 s before that is kept.
  turns.speech(3.2)
  turns.audio(second(5))
  await turns.take()
  assert.equal(heard[0].length, Math.round(2.1 * SECOND))
  assert.equal(heard[0][0], 3)
  assert.equal(heard[0].at(-1), 5)
})

test("a turn's audio is prepared with where it starts on the microphone's clock", async () => {
  const starts: number[] = []
  const { turns } = host({ clean: (pcm, from) => { starts.push(from / 16000); return pcm } })
  for (const value of [1, 2, 3]) turns.audio(second(value))
  turns.speech(2.5)
  await turns.take()
  assert.deepEqual(starts, [2.2])
})

test("an echo leaves no turn, no words and no audio behind", async () => {
  const { turns, heard, sent, ended } = host()
  turns.audio(second(1))
  turns.ignore()
  assert.equal(ended(), 1)
  await turns.take()
  assert.deepEqual([heard, sent], [[], []])
})

test("speech judged after a short word still gets its early transcript", async () => {
  const { turns, heard } = host()
  turns.audio(second(1))
  turns.speech(0.4, Date.now() - 600)
  turns.pause()
  assert.equal(heard.length, 1)
  await turns.take()
  assert.equal(heard.length, 1)
})

test("slow captions are spaced out; quick ones aren't", async () => {
  for (const [live, expected] of [[true, 2], [false, 1]] as const) {
    let captions = 0
    const { turns } = host({ caption: async () => { captions++; return { text: "so if", live } } })
    turns.speech()
    turns.audio(second(1))
    await turns.caption()
    await turns.caption()
    assert.equal(captions, expected)
    turns.clear()
  }
})

test("a dictation caption with nothing in it leaves the last words showing", async () => {
  const words = ["The first law", ""]
  const { turns, sent } = host({ caption: async () => ({ text: words.shift()!, live: true }) })
  turns.mode = "dictate"
  turns.speech()
  turns.audio(second(1))
  await turns.caption()
  await turns.caption()
  assert.deepEqual(sent, [{ type: "caption", text: "The first law" }])
  turns.clear()
})

test("pieces of replies are numbered through the whole connection", () => {
  const connection = new VoiceConnection(() => {})
  const sent: object[] = []
  connection.send = value => { sent.push(value) }
  assert.equal(connection.playback.piece("One.", "af_heart"), 1)
  assert.equal(connection.playback.piece("Two.", "af_heart"), 2)
  connection.playback.playing(1)
  connection.playback.stopped()
  assert.deepEqual(sent, [
    { type: "piece", id: 1, text: "One.", voiceId: "af_heart" },
    { type: "piece", id: 2, text: "Two.", voiceId: "af_heart" },
    { type: "playing", id: 1 },
    { type: "quiet", through: 2 },
  ])
})

test("the reply's own words heard back never caption, stop it or become a turn", async () => {
  const logged: object[] = []
  const starts: number[] = []
  const { turns, sent } = host({
    transcribe: async () => "CPIP.",
    echoed: (text, from) => { starts.push(from / 16000); return text === "CPIP." },
    log: value => { logged.push(value) },
  })
  for (const value of [1, 2, 3]) turns.audio(second(value))
  turns.speech(2)
  await turns.caption()
  assert.deepEqual(sent, [])
  await turns.take()
  assert.deepEqual(sent.map(({ type }) => type), ["state", "state"])
  assert.deepEqual(starts, [1.7, 1.7])
  assert.equal((logged[0] as { echo?: boolean }).echo, true)
})
