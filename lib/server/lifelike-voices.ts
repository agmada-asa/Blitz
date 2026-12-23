/**
 * Downloads Chatterbox, the model behind the more lifelike voices, once one of them is chosen. It's too
 * big to give everyone at setup.
 */

import { existsSync } from "node:fs"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"

import type { LifelikeStatus } from "@/lib/speech-status"
import { canInstall, dataDirectory, downloadModel, pythonExecutable } from "./speech-python"

/** Chatterbox's Hugging Face model, the one voice-engines loads. */
const CHATTERBOX_MODEL = "mlx-community/chatterbox-turbo-8bit"
/** Here once the whole model is. */
const DOWNLOADED = join(dataDirectory, "chatterbox-ready")

/** The download that's running, or how the last one ended. */
type DownloadState = { running?: Promise<void>; error?: string }
const processState = globalThis as typeof globalThis & {
  __blitzLifelikeVoices?: DownloadState
}
const state = (processState.__blitzLifelikeVoices ??= {})

/** Says whether the lifelike voices can be used yet. */
export function lifelikeStatus(): LifelikeStatus {
  if (state.running) return { state: "downloading" }
  return existsSync(DOWNLOADED) ? { state: "ready" } : { state: "missing", error: state.error }
}

/**
 * Downloads the lifelike voices, or joins the download that's running. Resolves at once when they're here.
 * @throws Error with copy for the learner when they can't be downloaded.
 */
export function downloadLifelike(): Promise<void> {
  if (state.running) return state.running
  if (existsSync(DOWNLOADED)) return Promise.resolve()
  state.error = undefined
  state.running = download()
    .catch((error: unknown) => {
      console.error("The lifelike voices didn't download", error)
      state.error = downloadFailure(error)
      throw new Error(state.error)
    })
    .finally(() => {
      state.running = undefined
    })
  return state.running
}

/** Fetches the model, then notes that it's whole. */
async function download(): Promise<void> {
  if (!canInstall || !existsSync(pythonExecutable)) throw new SetupNeeded()
  await downloadModel(CHATTERBOX_MODEL)
  await writeFile(DOWNLOADED, "")
}

/** Speech's own software has to be there first, and a test host mustn't add to it. */
class SetupNeeded extends Error {}

/** Turns a failure into copy for the learner. The details are in the log. */
function downloadFailure(error: unknown): string {
  if (error instanceof SetupNeeded)
    return canInstall
      ? "Set speech up first, then choose this voice again."
      : "A test host can't download voices. Start it with BLITZ_TEST_SPEECH_DIR set to try this."
  if (/no space left/i.test(String(error)))
    return "The computer running Blitz ran out of space. Free some up, then try again."
  return "The voices didn't download. Check the internet connection, then try again."
}
