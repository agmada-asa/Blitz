/** Checks what the app does around the recogniser: validation, cancellation, captions and error copy. */

import assert from "node:assert/strict"
import test from "node:test"
import { WorkerError } from "voice-engines"

import { encodePcm16Wav } from "../lib/speech-wav.ts"

/** The shared state the module keeps its recogniser in, so a test can put its own there first. */
const shared = globalThis as typeof globalThis & {
  __blitzSpeechToText?: { recognizer: object; whisper: object }
}

/** The recogniser as the module uses it. */
type FakeRecognizer = {
  warm: () => Promise<void>
  transcribe: (pcm: Uint8Array, options: object) => Promise<{ text: string }>
  caption: (pcm: Uint8Array) => Promise<string | undefined>
  killNow: () => void
}
/** What the fake recogniser does next; each test replaces what it needs. */
const fake: FakeRecognizer = {
  warm: async () => undefined,
  transcribe: async () => ({ text: "" }),
  caption: async () => undefined,
  killNow: () => undefined,
}
/** Setup's own wait for Whisper; a test replaces it. */
const whisper = { warm: async () => undefined as void }
shared.__blitzSpeechToText = { recognizer: fake, whisper }

/** Loads the real module, resolving the app's extensionless and aliased imports as the bundler does. */
async function load() {
  type Context = { conditions: string[]; parentURL?: string }
  type Result = { url: string; format?: string }
  const { registerHooks } = await import("node:module") as unknown as {
    registerHooks: (hooks: {
      resolve: (specifier: string, context: Context, next: (specifier: string, context: Context) => Result) => Result
    }) => { deregister: () => void }
  }
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (specifier.startsWith("@/"))
        return next(new URL(`../${specifier.slice(2)}.ts`, import.meta.url).href, context)
      try {
        return next(specifier, context)
      } catch (error) {
        if (specifier.startsWith("."))
          for (const suffix of [".ts", ".js"]) {
            try { return next(specifier + suffix, context) } catch { /* Try the next extension. */ }
          }
        throw error
      }
    },
  })
  try {
    return await import("../lib/server/speech-to-text.ts")
  } finally {
    hook.deregister()
  }
}

/** A hundredth of a second of silence in the one format the module takes. */
const wav = encodePcm16Wav(new Float32Array(160))

test("the recogniser gets bare samples and the lesson's words, and its transcript is tidied", async () => {
  const { transcribeSpeech } = await load()
  let heard: { bytes: number; options: object } | undefined
  fake.transcribe = async (pcm, options) => {
    heard = { bytes: pcm.byteLength, options }
    return { text: "  a\n question  " }
  }
  assert.equal(await transcribeSpeech(wav, undefined, "heuristics"), "a question")
  assert.deepEqual(heard, { bytes: 320, options: { fast: true, prompt: "heuristics" } })
})

test("a cancelled transcription stops waiting at once, and one cancelled beforehand never starts", async () => {
  const { transcribeSpeech } = await load()
  let calls = 0
  let finish!: (words: { text: string }) => void
  fake.transcribe = () => { calls++; return new Promise(resolve => { finish = resolve }) }
  const controller = new AbortController()
  const pending = transcribeSpeech(wav, controller.signal)
  controller.abort()
  await assert.rejects(pending, { name: "AbortError" })
  finish({ text: "too late" })
  await assert.rejects(transcribeSpeech(wav, controller.signal), { name: "AbortError" })
  assert.equal(calls, 1)
})

test("a caption is live from the quick recogniser, and a full transcript without it", async () => {
  const { captionSpeech } = await load()
  fake.transcribe = async () => ({ text: "slower words" })
  fake.caption = async () => " so the "
  assert.deepEqual(await captionSpeech(wav), { text: "so the", live: true })
  fake.caption = async () => ""
  assert.deepEqual(await captionSpeech(wav), { text: "", live: true })
  fake.caption = async () => undefined
  assert.deepEqual(await captionSpeech(wav), { text: "slower words", live: false })
})

test("setup waits for Whisper even when the quick recogniser is ready, and fails if it can't load", async () => {
  const { loadSpeechToText } = await load()
  let loaded = false
  whisper.warm = async () => {
    await new Promise((resolve) => setTimeout(resolve, 5))
    loaded = true
  }
  await loadSpeechToText()
  assert.equal(loaded, true)
  whisper.warm = async () => { throw new WorkerError("stopped", "Whisper stopped.") }
  await assert.rejects(loadSpeechToText(), { name: "SpeechUnavailableError" })
})

test("failures say what to do, and a bad recording is refused before any model sees it", async () => {
  const { transcribeSpeech } = await load()
  fake.transcribe = async () => { throw new WorkerError("missing", "Whisper isn't installed.") }
  await assert.rejects(transcribeSpeech(wav), { name: "SpeechUnavailableError", message: /isn't set up/ })
  fake.transcribe = async () => { throw new WorkerError("timeout", "Whisper didn't answer in time.") }
  await assert.rejects(transcribeSpeech(wav), { name: "SpeechUnavailableError", message: /too long/ })
  fake.transcribe = async () => assert.fail("a bad recording reached the recogniser")
  await assert.rejects(transcribeSpeech(new Uint8Array(100)), { name: "SpeechRecordingError" })
})
