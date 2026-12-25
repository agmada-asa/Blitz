/**
 * Owns the local voices, from `voice-engines`, and the bounded read-aloud cache used by speech
 * routes. This module decides what is spoken when and what is kept; the package runs the models.
 */

import { createHash, randomUUID } from "node:crypto"
import {
  access,
  chmod,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { textForVoice } from "@/lib/spoken-audio"
import { DEFAULT_VOICE, isLifelike, isVoiceId, type VoiceId } from "@/lib/voices"
import { Chatterbox, CHATTERBOX_VERSION, Kokoro, KOKORO_VERSION, WorkerError } from "voice-engines"
import { downloadLifelike, downloadLifelikeMeanwhile, lifelikeStatus } from "./lifelike-voices"
import { dataDirectory, pythonExecutable } from "./speech-python"
import { SpeechQueue, type SpeechQueueOptions } from "./speech-queue"
import { canSpeak, canSpeakLifelike } from "./speech-support"

/** Describes a local speech failure suitable for an API response. */
export class SpeechUnavailableError extends Error {
  /** Creates a recoverable speech error with a useful message. */
  constructor(message: string) {
    super(message)
    this.name = "SpeechUnavailableError"
  }
}

/** Maximum text accepted by a single inference request; callers can submit multiple chunks. */
export const SPEECH_MAX_TEXT_LENGTH = 12_000

/** Stores only recent read-aloud WAV output, not the source text. */
const readAloudCacheDirectory = join(dataDirectory, "read-aloud-cache")
/** Maximum disk space reserved for read-aloud WAV cache entries. */
const READ_ALOUD_CACHE_LIMIT_BYTES = 500 * 1024 * 1024
/** Removes read-aloud audio after one week without a cache hit. */
const READ_ALOUD_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1_000
/** Removes abandoned atomic-write files after one hour. */
const READ_ALOUD_TEMP_MAX_AGE_MS = 60 * 60 * 1_000

/** One process-wide set of voices survives development reloads and shares startup with route bundles. */
type SpeechState = {
  kokoro?: Kokoro
  chatterbox?: Chatterbox
  queue: SpeechQueue
  readAloudCacheMaintenance: Promise<void>
  readAloudCacheReady?: Promise<boolean>
  exitHandlerInstalled?: boolean
}
const processState = globalThis as typeof globalThis & {
  __blitzSpeech?: SpeechState
}
const state = (processState.__blitzSpeech ??= {
  queue: new SpeechQueue(),
  readAloudCacheMaintenance: Promise.resolve(),
})

/** Validates a request shared by API calls and trusted long form job code. */
function validateRequest(
  text: string,
  voiceId: string
): asserts voiceId is VoiceId {
  if (!canSpeak)
    throw new SpeechUnavailableError("Speech isn't available on this computer yet.")
  if (typeof text !== "string" || !text.trim()) {
    throw new Error("Speech text must not be empty.")
  }
  if (text.length > SPEECH_MAX_TEXT_LENGTH) {
    throw new Error(
      `Speech text must be ${SPEECH_MAX_TEXT_LENGTH.toLocaleString()} characters or fewer per request.`
    )
  }
  if (!isVoiceId(voiceId)) {
    throw new Error("Choose one of the available voices.")
  }
}

/** Speaks every voice but the lifelike ones. */
const kokoro = (state.kokoro ??= new Kokoro({
  python: pythonExecutable,
  dir: dataDirectory,
}))
/** Speaks the lifelike voices. It starts nothing until it's asked to speak. */
const chatterbox = (state.chatterbox ??= new Chatterbox({
  python: pythonExecutable,
}))

/**
 * The voice to speak in now. A lifelike one that isn't here yet starts downloading, and the default
 * voice speaks meanwhile, as it always does on a computer that can't run them.
 */
function voiceNow(voiceId: VoiceId): VoiceId {
  if (!isLifelike(voiceId)) return voiceId
  if (!canSpeakLifelike) return DEFAULT_VOICE
  if (lifelikeStatus().state === "ready") return voiceId
  downloadLifelikeMeanwhile()
  return DEFAULT_VOICE
}

/**
 * The voice to make a recording in. Waits for a lifelike one to download, since a recording is kept.
 * @throws Error with copy for the learner when it can't be downloaded.
 */
export async function voiceForRecording(voiceId: VoiceId): Promise<VoiceId> {
  if (!isLifelike(voiceId)) return voiceId
  if (!canSpeakLifelike) return DEFAULT_VOICE
  await downloadLifelike()
  return voiceId
}

/** Turns a model failure into copy for the learner. */
function speechFailure(error: unknown): unknown {
  if (!(error instanceof WorkerError)) return error
  if (error.kind === "missing")
    return new SpeechUnavailableError(
      "Speech isn't set up on this computer. Reload the page, then try again to set it up."
    )
  if (error.kind === "timeout")
    return new SpeechUnavailableError(
      "Speech generation took too long. Try a shorter section."
    )
  return new SpeechUnavailableError(
    `Local speech could not run. ${error.message}`
  )
}

/** Runs one bounded inference; queued cancellation preserves other speech consumers. */
async function runSynthesis(request: {
  text: string
  voiceId: VoiceId
  outputPath: string
}): Promise<void> {
  const { voiceId, outputPath } = request
  const text = textForVoice(request.text, voiceId)
  try {
    if (isLifelike(voiceId)) await chatterbox.speakTo(outputPath, { text, voice: voiceId })
    else await kokoro.speakTo(outputPath, { text, voice: voiceId })
  } catch (error) {
    throw speechFailure(error)
  }
}

/** Loads Kokoro, downloading its model if it isn't there yet. */
export async function loadDefaultVoice(): Promise<void> {
  await kokoro.warm()
}

/**
 * Loads Kokoro ahead of speech that is about to be asked for, when it's the engine that will speak
 * `voiceId`. A lifelike voice that is here speaks for itself, so nothing is loaded for it, and this
 * never starts a lifelike download. A load already under way is joined.
 * @throws WorkerError when Kokoro can't load; the request for speech that follows reports it.
 */
export async function warmVoice(voiceId: VoiceId): Promise<void> {
  if (!canSpeak) return
  if (isLifelike(voiceId) && canSpeakLifelike && lifelikeStatus().state === "ready") return
  await kokoro.warm()
}

/** Ends the voices' processes, so the next request starts one in the Python environment there now. */
export async function stopSpeech(): Promise<void> {
  await Promise.all([kokoro.stop(), chatterbox.stop()])
}

/** Loads installed assets ahead of the first click without downloading anything at server startup. */
export async function warmSpeech(): Promise<void> {
  if (!canSpeak) return
  try {
    await Promise.all([
      access(pythonExecutable),
      access(join(dataDirectory, "kokoro-v1.0.onnx")),
      access(join(dataDirectory, "voices-v1.0.bin")),
    ])
  } catch {
    return
  }
  await Promise.all([kokoro.warm(), prepareReadAloudCache()])
}

/** Writes one WAV file for a recording, in the voice asked for wherever it can speak. */
export async function synthesizeToFile(
  options: {
    text: string
    voiceId: VoiceId
    outputPath: string
  } & SpeechQueueOptions
): Promise<void> {
  validateRequest(options.text, options.voiceId)
  const outputPath = resolve(options.outputPath)
  await mkdir(dirname(outputPath), { recursive: true })
  // Before the queue, so nothing else waits for a download.
  const voiceId = await voiceForRecording(options.voiceId)
  await state.queue.enqueue(
    `file:${outputPath}`,
    () => runSynthesis({ text: options.text, voiceId, outputPath }),
    options
  )
}

/** Resolves a cache key to its opaque WAV path inside the private app cache. */
function readAloudCachePath(key: string): string {
  return join(readAloudCacheDirectory, `${key}.wav`)
}

/** Removes expired or least-recently-used WAVs until the cache fits its limit. */
async function pruneReadAloudCache(): Promise<void> {
  await mkdir(readAloudCacheDirectory, { recursive: true, mode: 0o700 })
  await chmod(readAloudCacheDirectory, 0o700)
  const entries = await readdir(readAloudCacheDirectory, {
    withFileTypes: true,
  })
  const now = Date.now()
  const cachedFiles: Array<{
    path: string
    size: number
    lastUsedAt: number
  }> = []

  for (const entry of entries) {
    if (!entry.isFile()) continue
    const path = join(readAloudCacheDirectory, entry.name)
    let details: Awaited<ReturnType<typeof stat>>
    try {
      details = await stat(path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue
      throw error
    }

    if (entry.name.endsWith(".tmp")) {
      if (now - details.mtimeMs > READ_ALOUD_TEMP_MAX_AGE_MS)
        await rm(path, { force: true })
      continue
    }
    if (!/^[a-f0-9]{64}\.wav$/i.test(entry.name)) continue
    if (now - details.mtimeMs > READ_ALOUD_CACHE_MAX_AGE_MS) {
      await rm(path, { force: true })
      continue
    }
    cachedFiles.push({
      path,
      size: details.size,
      lastUsedAt: details.mtimeMs,
    })
  }

  let cachedBytes = cachedFiles.reduce((total, file) => total + file.size, 0)
  cachedFiles.sort((left, right) => left.lastUsedAt - right.lastUsedAt)
  for (const file of cachedFiles) {
    if (cachedBytes <= READ_ALOUD_CACHE_LIMIT_BYTES) break
    await rm(file.path, { force: true })
    cachedBytes -= file.size
  }
}

/** Serializes cache cleanup so concurrent speech requests cannot race eviction. */
function queueReadAloudCacheMaintenance(): Promise<void> {
  const current = state.readAloudCacheMaintenance.then(
    pruneReadAloudCache,
    pruneReadAloudCache
  )
  state.readAloudCacheMaintenance = current.then(
    () => undefined,
    () => undefined
  )
  return current
}

/** Initializes the cache once and allows speech to continue if local caching fails. */
function prepareReadAloudCache(): Promise<boolean> {
  if (!state.readAloudCacheReady) {
    state.readAloudCacheReady = queueReadAloudCacheMaintenance().then(
      () => true,
      () => {
        state.readAloudCacheReady = undefined
        return false
      }
    )
  }
  return state.readAloudCacheReady
}

/** Reads and marks a cached WAV as recently used without storing its source text. */
async function readCachedReadAloud(key: string): Promise<Buffer | undefined> {
  const path = readAloudCachePath(key)
  try {
    const details = await stat(path)
    if (Date.now() - details.mtimeMs > READ_ALOUD_CACHE_MAX_AGE_MS) {
      await rm(path, { force: true })
      return undefined
    }
    const audio = await readFile(path)
    const accessedAt = new Date()
    await utimes(path, accessedAt, accessedAt).catch(() => undefined)
    return audio
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined
    throw error
  }
}

/** Writes a WAV atomically with owner-only permissions for safe cache reuse. */
async function writeCachedReadAloud(key: string, audio: Buffer): Promise<void> {
  const temporaryPath = join(
    readAloudCacheDirectory,
    `${key}.${randomUUID()}.tmp`
  )
  try {
    await writeFile(temporaryPath, audio, { flag: "wx", mode: 0o600 })
    await rename(temporaryPath, readAloudCachePath(key))
  } finally {
    await rm(temporaryPath, { force: true }).catch(() => undefined)
  }
}

/** Synthesizes a WAV in an app-owned temporary folder and deletes it after reading. */
async function synthesizeWavUncached(options: {
  text: string
  voiceId: VoiceId
}): Promise<Buffer> {
  validateRequest(options.text, options.voiceId)
  await mkdir(dataDirectory, { recursive: true })
  const temporaryDirectory = await mkdtemp(join(dataDirectory, "speech-"))
  const outputPath = join(temporaryDirectory, "speech.wav")
  try {
    await runSynthesis({ ...options, outputPath })
    return await readFile(outputPath)
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true })
  }
}

/** Reads text aloud, and says which voice did, since the default one stands in for a lifelike one that isn't here. */
export async function synthesizeWav(
  options: {
    text: string
    voiceId: VoiceId
  } & SpeechQueueOptions
): Promise<{ audio: Buffer; voiceId: VoiceId }> {
  validateRequest(options.text, options.voiceId)
  options.signal?.throwIfAborted()
  const voiceId = voiceNow(options.voiceId)
  return { audio: await cachedWav({ ...options, voiceId }), voiceId }
}

/** Returns speech in exactly the voice given, and reuses recent WAVs from a size- and age-limited cache. */
async function cachedWav(
  options: {
    text: string
    voiceId: VoiceId
  } & SpeechQueueOptions
): Promise<Buffer> {
  const { voiceId } = options
  const version = isLifelike(voiceId) ? CHATTERBOX_VERSION : KOKORO_VERSION
  const key = createHash("sha256")
    // The engine's version is part of the key, so speech made before the voice changed isn't reused.
    .update(
      `read-aloud-engines-${version}\0${voiceId}\0${options.text}`,
      "utf8"
    )
    .digest("hex")
  const cacheAvailable = await prepareReadAloudCache()

  try {
    const cached = cacheAvailable ? await readCachedReadAloud(key) : undefined
    if (cached) {
      options.signal?.throwIfAborted()
      return cached
    }
  } catch {
    // A cache read failure must not prevent the requested speech from playing.
  }

  options.signal?.throwIfAborted()
  return state.queue.enqueue(
    `wav:${key}`,
    async () => {
      // Another request may have filled the cache while this task waited for the model.
      if (cacheAvailable) {
        try {
          const cached = await readCachedReadAloud(key)
          if (cached) return cached
        } catch {
          // Continue with synthesis when optional cache access fails.
        }
      }
      const audio = await synthesizeWavUncached({
        text: options.text,
        voiceId,
      })
      if (cacheAvailable) {
        try {
          await writeCachedReadAloud(key, audio)
          // Eviction is optional maintenance and must not delay the first audible section.
          void queueReadAloudCacheMaintenance().catch(() => undefined)
        } catch {
          // Keep speech available even when the optional cache is full or unwritable.
        }
      }
      return audio
    },
    options
  )
}

/** Stops the resident workers when the Node.js process exits. */
if (!state.exitHandlerInstalled) {
  state.exitHandlerInstalled = true
  process.once("exit", () => {
    state.kokoro?.killNow()
    state.chatterbox?.killNow()
  })
}
