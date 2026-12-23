/**
 * Downloads Chatterbox, the model behind the more lifelike voices, once one of them is chosen. It's too
 * big to give everyone at setup.
 */

import { existsSync } from "node:fs"
import { mkdir, statfs, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"

import type { LifelikeStatus } from "@/lib/speech-status"
import { canInstall, dataDirectory, downloadModel } from "./speech-python"

/** Chatterbox's Hugging Face model, the one voice-engines loads. */
const CHATTERBOX_MODEL = "mlx-community/chatterbox-turbo-8bit"
/** Where Hugging Face's Python package keeps the models it downloads, worked out the way it does. */
const MODEL_CACHE =
  process.env.HF_HUB_CACHE ||
  join(
    process.env.HF_HOME || join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "huggingface"),
    "hub"
  )
/** Here once the whole model is. It's kept with the model, so it goes too if someone clears the cache. */
const DOWNLOADED = join(MODEL_CACHE, `models--${CHATTERBOX_MODEL.replace("/", "--")}`, "blitz-ready")
/** Free space the download needs. The model is 0.7 GB, and the database and uploads share the disk. */
const SPACE_GB = 2
/** How long reading aloud waits after a failed download before it starts another by itself. */
const RETRY_AFTER_MS = 10 * 60_000

/** The download that's running, or how the last one ended. */
type DownloadState = { running?: Promise<void>; error?: string; failedAt?: number }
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
      state.failedAt = Date.now()
      throw new Error(state.error)
    })
    .finally(() => {
      state.running = undefined
    })
  return state.running
}

/** Starts the download because something is being read aloud, which it doesn't hold up, unless one failed lately. */
export function downloadLifelikeMeanwhile(): void {
  if (state.error && Date.now() - (state.failedAt ?? 0) < RETRY_AFTER_MS) return
  void downloadLifelike().catch(() => undefined)
}

/** Fetches the model, then notes that it's whole. */
async function download(): Promise<void> {
  if (!canInstall)
    throw new DownloadError("A test host can't download voices. Start it with BLITZ_TEST_SPEECH_DIR set to try this.")
  const { bavail, bsize } = await statfs(dataDirectory).catch(needsSetup)
  if (bavail * bsize < SPACE_GB * 1e9)
    throw new DownloadError(`These voices need ${SPACE_GB} GB of free space to download. Free some up, then try again.`)
  await downloadModel(CHATTERBOX_MODEL).catch(needsSetup)
  await mkdir(join(DOWNLOADED, ".."), { recursive: true })
  await writeFile(DOWNLOADED, "")
}

/** A download that can't go ahead, with a message for the learner. */
class DownloadError extends Error {}

/** Rethrows a failure, as one about setup when the speech folder or its Python isn't there. */
function needsSetup(error: NodeJS.ErrnoException): never {
  if (error.code === "ENOENT") throw new DownloadError("Set speech up first, then choose this voice again.")
  throw error
}

/** Turns a failure into copy for the learner. The details are in the log. */
function downloadFailure(error: unknown): string {
  if (error instanceof DownloadError) return error.message
  if (/no space left/i.test(String(error)))
    return "The computer running Blitz ran out of space. Free some up, then try again."
  return "The voices didn't download. Check the internet connection, then try again."
}
