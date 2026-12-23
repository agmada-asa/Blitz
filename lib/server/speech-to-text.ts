/**
 * Turns spoken questions into text on the Mac.
 *
 * The models come from `voice-engines`: Parakeet Ultra writes most speech down in a fraction of a
 * second, and Whisper takes what it isn't sure of, such as unusual names and terms. Both stay loaded
 * between requests, in the same private Python environment as Kokoro where they need one. The browser
 * or voice service sends 16 kHz mono WAV; this module checks it and returns the words. No paid service
 * or network call is involved once the models are downloaded.
 */

import { Recognizer, Whisper, WorkerError } from "voice-engines"

import { KokoroUnavailableError, pythonExecutable } from "./kokoro"
import { canListen } from "./speech-support"
import { validateSpeechWav } from "../speech-wav"

export { MAX_SPEECH_RECORDING_BYTES, SpeechRecordingError } from "../speech-wav"

/** Longest transcript returned; a two-minute question is far shorter. */
const MAX_TRANSCRIPT_LENGTH = 4_000

/** Longest setup waits for Whisper: two hours, enough for its 1.6 GB on a very slow connection. */
const SETUP_LOAD_MS = 2 * 60 * 60 * 1_000

/** Length of the canonical WAV header `validateSpeechWav` checks for; the samples follow it. */
const WAV_HEADER_BYTES = 44

/** The parts of the recogniser used here, so tests can supply their own. */
type SpeechRecognizer = Pick<
  Recognizer,
  "warm" | "transcribe" | "caption" | "killNow"
>

/** One process-wide recogniser survives development reloads, like Kokoro. */
type SpeechToTextState = {
  recognizer?: SpeechRecognizer
  /** The recogniser's own Whisper, which setup waits for by itself. */
  whisper?: Pick<Whisper, "warm">
}
const processState = globalThis as typeof globalThis & {
  __blitzSpeechToText?: SpeechToTextState
}
const state = (processState.__blitzSpeechToText ??= {})

/** Returns the shared recogniser, creating it and its exit cleanup on first use. */
function sharedRecognizer(): SpeechRecognizer {
  if (state.recognizer) return state.recognizer
  /** Reports model problems, never anyone's words. */
  const log = (message: string) => console.info(`Speech to text: ${message}`)
  const whisper = new Whisper({
    python: pythonExecutable,
    model: process.env.BLITZ_WHISPER_MODEL?.trim() || undefined,
    log,
  })
  const recognizer = new Recognizer({ python: pythonExecutable, log, whisper })
  process.once("exit", () => recognizer.killNow())
  state.whisper = whisper
  return (state.recognizer = recognizer)
}

/** Turns a model failure into copy the learner can act on; other errors pass through. */
function speechError(error: unknown): unknown {
  if (!(error instanceof WorkerError)) return error
  if (error.kind === "missing")
    return new KokoroUnavailableError(
      "Speech isn't set up on this computer. Reload the page, then try again to set it up."
    )
  if (error.kind === "timeout")
    return new KokoroUnavailableError(
      "That recording took too long to transcribe. Try a shorter question."
    )
  return new KokoroUnavailableError(error.message)
}

/** Settles as soon as the caller cancels, leaving inference already running to finish by itself. */
function untilCancelled<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work
  return new Promise((resolve, reject) => {
    /** Rejects with the platform's own cancellation error. */
    const cancel = () =>
      reject(new DOMException("Transcription stopped.", "AbortError"))
    signal.addEventListener("abort", cancel, { once: true })
    void work
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", cancel))
  })
}

/** Collapses whitespace and bounds a transcript. */
function tidy(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, MAX_TRANSCRIPT_LENGTH)
}

/**
 * Loads the models ahead of the first question. The first time, this downloads Whisper and starts
 * installing Parakeet Ultra in the background; Whisper does all the work until that's ready.
 * @throws KokoroUnavailableError when this computer can't run voice input or its setup is missing.
 */
export async function warmSpeechToText(): Promise<void> {
  if (!canListen)
    throw new KokoroUnavailableError(
      "Voice input currently needs an Apple silicon Mac. You can keep studying by typing."
    )
  try {
    await sharedRecognizer().warm(true)
  } catch (error) {
    throw speechError(error)
  }
}

/**
 * Loads the recogniser for setup, waiting for Whisper's download however long that takes. Warming doesn't:
 * once Parakeet Ultra is there it carries on without Whisper, which is still needed for what Ultra is unsure of.
 *
 * @param retryMs - How often to look again at a download that outlasts one wait.
 * @throws KokoroUnavailableError when Whisper can't be downloaded or loaded.
 */
export async function loadSpeechToText(retryMs = 5_000): Promise<void> {
  const recognizer = sharedRecognizer()
  // Starts Parakeet Ultra's download too, which carries on in the background.
  void recognizer.warm(true).catch(() => undefined)
  const giveUpAt = Date.now() + SETUP_LOAD_MS
  for (;;) {
    try {
      await state.whisper?.warm()
      return
    } catch (error) {
      // "loading" says only that this wait was too short; the download goes on.
      const loading = error instanceof WorkerError && error.kind === "loading"
      if (!loading || Date.now() > giveUpAt) throw speechError(error)
      await new Promise((resolve) => setTimeout(resolve, retryMs))
    }
  }
}

/**
 * Transcribes one recording on the Mac.
 *
 * @param recording - 16 kHz mono 16-bit PCM WAV bytes.
 * @param signal - Stops waiting if the learner cancels.
 * @param prompt - Words to expect, such as the lesson's terms and what was said just before.
 * @returns The transcript, trimmed and bounded; empty when nothing was heard.
 * @throws SpeechRecordingError for an invalid recording; KokoroUnavailableError when the
 *   local setup is missing or the models fail.
 */
export async function transcribeSpeech(
  recording: Uint8Array,
  signal?: AbortSignal,
  prompt?: string
): Promise<string> {
  validateSpeechWav(recording)
  signal?.throwIfAborted()
  try {
    const { text } = await untilCancelled(
      sharedRecognizer().transcribe(recording.subarray(WAV_HEADER_BYTES), {
        // One pass: in conversation a late answer is worse than a slightly doubtful one.
        fast: true,
        ...(prompt ? { prompt: prompt.slice(0, 2000) } : {}),
      }),
      signal
    )
    return tidy(text)
  } catch (error) {
    throw speechError(error)
  }
}

/**
 * Writes down unfinished speech, to show while the learner is still talking.
 *
 * @returns The words so far. `live` says they came quickly enough to ask again several times a
 *   second; without it, Whisper wrote them and asking that often would hold up the final words.
 * @throws The same errors as {@link transcribeSpeech}.
 */
export async function captionSpeech(
  recording: Uint8Array,
  signal?: AbortSignal,
  prompt?: string
): Promise<{ text: string; live: boolean }> {
  validateSpeechWav(recording)
  signal?.throwIfAborted()
  const words = await untilCancelled(
    sharedRecognizer().caption(recording.subarray(WAV_HEADER_BYTES)),
    signal
  )
  if (words !== undefined) return { text: tidy(words), live: true }
  return { text: await transcribeSpeech(recording, signal, prompt), live: false }
}
