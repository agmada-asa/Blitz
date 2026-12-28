/** Checks which engine speaks for each voice, and what happens while the lifelike ones download. */

import assert from "node:assert/strict"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test, { after, beforeEach } from "node:test"

import { Chatterbox } from "voice-engines"

/** Stands in for the learner's speech folder. */
const folder = mkdtempSync(join(tmpdir(), "blitz-lifelike-"))
process.env.BLITZ_KOKORO_DIR = folder
process.env.HF_HUB_CACHE = join(folder, "hub")
delete process.env.BLITZ_KOKORO_PYTHON
delete process.env.BLITZ_SPEECH_SETUP
// The voices need an Apple silicon Mac, and these checks don't run them.
Object.defineProperty(Chatterbox, "supported", { get: () => true })

const model = join(folder, "hub", "models--mlx-community--chatterbox-turbo-8bit")
const marker = join(model, "blitz-ready")
const python = join(folder, "venv", "bin", "python3")
const downloads = join(folder, "downloads")
/** While this file exists, a download that has started doesn't finish. */
const held = join(folder, "held")

/** What each engine was asked to say, in order. */
const spoken: string[] = []
/** An engine that writes down what it's asked and makes a file. */
function fakeEngine(name: string) {
  return {
    speakTo: async (path: string, { text, voice }: { text: string; voice: string }) => {
      spoken.push(`${name} ${voice}: ${text}`)
      writeFileSync(path, name)
    },
    killNow: () => undefined,
  }
}
/** How often Kokoro was asked to load, and whether it can. */
const loads = { count: 0, fail: false }
/** An engine that only counts being loaded. */
const warm = async () => {
  loads.count += 1
  if (loads.fail) throw new Error("no voice")
}
/** The voices' shared state, filled before the module reads it. */
const { SpeechQueue } = await import("../lib/server/speech-queue.ts")
Object.assign(globalThis, {
  __blitzSpeech: {
    kokoro: { ...fakeEngine("kokoro"), warm },
    chatterbox: fakeEngine("chatterbox"),
    queue: new SpeechQueue(),
    readAloudCacheMaintenance: Promise.resolve(),
  },
})

/** Makes Node resolve the app's extensionless and aliased imports as the bundler does, until deregistered. */
async function aliasHook() {
  type Resolve = (specifier: string, context: object) => { url: string }
  const { registerHooks } = (await import("node:module")) as unknown as {
    registerHooks: (hooks: {
      resolve: (specifier: string, context: object, next: Resolve) => { url: string }
    }) => { deregister: () => void }
  }
  return registerHooks({
    resolve(specifier, context, next) {
      if (specifier.startsWith("@/"))
        return next(new URL(`../${specifier.slice(2)}.ts`, import.meta.url).href, context)
      return next(/^\.\.?\/.*(?<!\.[tj]s)$/.test(specifier) && !specifier.includes("node_modules") ? `${specifier}.ts` : specifier, context)
    },
  })
}

/** Loads the real modules behind the speech route. */
async function load() {
  const hook = await aliasHook()
  try {
    const speech = await import("../lib/server/speech.ts")
    const lifelike = await import("../lib/server/lifelike-voices.ts")
    return { ...speech, ...lifelike }
  } finally {
    hook.deregister()
  }
}

/** Puts a Python in place that notes each download, then ends with `code`. It doesn't finish one while `held` is there. */
function installPython(code: number): void {
  mkdirSync(join(folder, "venv", "bin"), { recursive: true })
  writeFileSync(
    python,
    `#!/bin/sh\nwhile [ -e "${held}" ]; do sleep 0.01; done\necho "$4" >> "${downloads}"\nexit ${code}\n`
  )
  chmodSync(python, 0o755)
}

beforeEach(() => {
  spoken.length = 0
  for (const path of [model, downloads, join(folder, "venv"), join(folder, "read-aloud-cache")])
    rmSync(path, { recursive: true, force: true })
  mkdirSync(join(folder, "read-aloud-cache"))
})

/** Puts the model in place without a download. */
function installModel(): void {
  mkdirSync(model, { recursive: true })
  writeFileSync(marker, "")
}
after(() => rmSync(folder, { recursive: true, force: true }))

test("each voice is spoken by its own engine, with only Kokoro's words respelt", async () => {
  const { synthesizeWav, synthesizeToFile } = await load()
  installModel()
  await synthesizeWav({ text: "AI first.", voiceId: "young" })
  await synthesizeWav({ text: "AI first.", voiceId: "am_puck" })
  await synthesizeToFile({ text: "AI again.", voiceId: "american", outputPath: join(folder, "a.wav") })
  assert.deepEqual(spoken, [
    "chatterbox young: AI first.",
    "kokoro am_puck: eigh eye first.",
    "chatterbox american: AI again.",
  ])
})

test("reading aloud uses Heart until the voice has downloaded, and downloads it once", async (t) => {
  const { synthesizeWav, downloadLifelike, lifelikeStatus } = await load()
  installPython(0)
  // Held until both replies are checked, however long they take.
  writeFileSync(held, "")
  t.after(async () => {
    // A check that fails while it's held must not leave the download running into the next test.
    rmSync(held, { force: true })
    if (lifelikeStatus().state === "downloading") await downloadLifelike().catch(() => undefined)
  })
  const replies = await Promise.all([
    synthesizeWav({ text: "One.", voiceId: "young" }),
    synthesizeWav({ text: "Two.", voiceId: "american" }),
  ])
  // The browser is told, so it doesn't keep Heart's speech as the chosen voice's.
  assert.deepEqual(replies.map((reply) => reply.voiceId), ["af_heart", "af_heart"])
  assert.deepEqual(spoken.sort(), ["kokoro af_heart: One.", "kokoro af_heart: Two."])
  assert.deepEqual(lifelikeStatus(), { state: "downloading" })
  rmSync(held)
  await downloadLifelike()
  assert.deepEqual(lifelikeStatus(), { state: "ready" })
  assert.equal(readFileSync(downloads, "utf8"), "mlx-community/chatterbox-turbo-8bit\n")
  // The same words again are the chosen voice's, not Heart's from the cache.
  assert.equal((await synthesizeWav({ text: "One.", voiceId: "young" })).voiceId, "young")
  assert.equal(spoken.at(-1), "chatterbox young: One.")
  // Clearing the model away offers it again, instead of leaving the voice's own process to fetch it.
  rmSync(model, { recursive: true })
  assert.equal(lifelikeStatus().state, "missing")
})

test("a recording waits for the voice, so it's never made in another one", async () => {
  const { synthesizeToFile } = await load()
  installPython(0)
  await synthesizeToFile({ text: "Chapter one.", voiceId: "young", outputPath: join(folder, "b.wav") })
  assert.deepEqual(spoken, ["chatterbox young: Chapter one."])
})

test("a failed download is said plainly, stops a recording, and can be tried again", async () => {
  const { synthesizeToFile, synthesizeWav, downloadLifelike, lifelikeStatus } = await load()
  const recording = { text: "Chapter one.", voiceId: "young" as const, outputPath: join(folder, "c.wav") }
  await assert.rejects(synthesizeToFile(recording), { message: /Set speech up first/ })
  installPython(1)
  await assert.rejects(synthesizeToFile(recording), { message: /didn't download/ })
  assert.match(lifelikeStatus().error ?? "", /didn't download/)
  assert.equal(existsSync(marker), false)
  assert.deepEqual(spoken, [])
  // Reading aloud carries on in Heart, without starting a download that has just failed for every piece.
  await synthesizeWav({ text: "Three.", voiceId: "young" })
  assert.deepEqual(spoken, ["kokoro af_heart: Three."])
  assert.equal(lifelikeStatus().state, "missing")
  installPython(0)
  await downloadLifelike()
  assert.deepEqual(lifelikeStatus(), { state: "ready" })
})

test("warming loads Kokoro only when it's the engine that will speak, and downloads nothing", async () => {
  const { warmVoice } = await load()
  loads.count = 0
  installPython(0)
  // A lifelike voice that isn't here yet is stood in for by Heart, so Kokoro is what to load.
  await warmVoice("young")
  await warmVoice("af_bella")
  assert.equal(loads.count, 2)
  assert.equal(existsSync(downloads), false)
  installModel()
  await warmVoice("young")
  assert.equal(loads.count, 2)
  loads.fail = true
  await assert.rejects(warmVoice("af_heart"), { message: "no voice" })
  loads.fail = false
  assert.deepEqual(spoken, [])
})

test("the warm request answers at once, and loads nothing until speech is set up", async () => {
  await load()
  const hook = await aliasHook()
  const { POST } = await import("../app/api/audio/speech/route.ts").finally(() => hook.deregister())
  /** Asks the route to warm a voice and lets the load it starts, if any, begin. */
  const ask = async (voiceId: string) => {
    const reply = await POST(new Request("http://127.0.0.1:3007/api/audio/speech?warm=1", { method: "POST", body: JSON.stringify({ voiceId }) }))
    await new Promise((resolve) => setTimeout(resolve, 50))
    return reply.status
  }
  loads.count = 0
  // Nothing is installed in this folder, and an unknown voice is nobody's to load.
  assert.equal(await ask("af_heart"), 204)
  assert.equal(loads.count, 0)
  // A learner's own Python counts as set up.
  process.env.BLITZ_KOKORO_PYTHON = python
  try {
    assert.equal(await ask("nobody"), 204)
    assert.equal(loads.count, 0)
    loads.fail = true
    assert.equal(await ask("af_heart"), 204)
    assert.equal(loads.count, 1)
  } finally {
    loads.fail = false
    delete process.env.BLITZ_KOKORO_PYTHON
  }
})
