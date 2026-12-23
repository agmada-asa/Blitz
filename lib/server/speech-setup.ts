/**
 * Sets speech up from inside Blitz, for a computer that may not have Python: a private copy of Python,
 * the packages voice-engines needs, then the models.
 *
 * `uv` does the Python part. It's one program that needs nothing installed, so it's fetched for the
 * setup and thrown away after. Everything is made in a temporary folder and moved into place once it's
 * whole, so a setup that stops early leaves speech as it was. `scripts/setup-kokoro.sh` makes the same
 * environment for someone who'd rather use their own Python.
 */

import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, statfs, writeFile } from "node:fs/promises"
import { arch, platform, release } from "node:os"
import { join } from "node:path"

import { hasSpeechPackages, type SpeechSetupStage, type SpeechStatus } from "@/lib/speech-status"
import { dataDirectory, loadDefaultVoice, pythonExecutable, stopSpeech } from "./speech"
import { canListen, canSpeak } from "./speech-support"
import { loadSpeechToText, WHISPER_MODEL } from "./speech-to-text"

/** The version of uv that was tested. */
const UV_VERSION = "0.14.0"
/** uv's build for each computer that can speak, and the SHA-256 of its archive. */
const UV_BUILDS: Record<string, { target: string; sha256: string }> = {
  "darwin-arm64": {
    target: "aarch64-apple-darwin",
    sha256: "9f29a3f22aff771cb5695eb5e3f77e359177e6d09ea0278b0aa3928ec6b63fb1",
  },
  "darwin-x64": {
    target: "x86_64-apple-darwin",
    sha256: "07fdb9ee2c47f75a690aa112499a47795d16f4d4c6003e1fb039d129a7f75f45",
  },
  "linux-arm64": {
    target: "aarch64-unknown-linux-gnu",
    sha256: "8c02faed8eca1fba99194a9ee56c4795ff78d894bb28559cc2898257d7a88fef",
  },
  "linux-x64": {
    target: "x86_64-unknown-linux-gnu",
    sha256: "5ef099434875a9c9178db4c6d058b829f9b0619aaf9258ee38dec848acc216b9",
  },
}
/** The Python every speech package has a build for. */
const PYTHON_VERSION = "3.12"
/**
 * The day this setup was last tried from nothing. Packages released later are ignored, since a new
 * release of one deep in the list can break speech. Move it on, and try again, with voice-engines.
 */
const TESTED_ON = "2026-12-23"
/** The voice's Hugging Face model on Apple silicon, the one voice-engines loads. */
const KOKORO_MODEL = "mlx-community/Kokoro-82M-bf16"
/** Python that downloads the model it's given, which can also be a folder that's already here. */
const DOWNLOAD_MODEL = `
import os, sys
from huggingface_hub import snapshot_download
if not os.path.exists(sys.argv[1]):
    snapshot_download(sys.argv[1])
`
/** The Python packages speech runs on, as voice-engines lists them. */
const REQUIREMENTS = join(process.cwd(), "node_modules", "voice-engines", "requirements.txt")
/** The environment `pythonExecutable` is in. */
const ENVIRONMENT = join(dataDirectory, "venv")
/** Here from when a setup starts until every model has loaded, so one that stops early is offered again. */
const UNFINISHED = join(dataDirectory, "speech-unfinished")
/** How temporary setup folders start. */
const WORK_PREFIX = "setup-"
/** A setup folder this old was left by one that never finished. */
const ABANDONED_MS = 24 * 60 * 60 * 1_000
/** Free space to start with, in GB: what's kept, and room to unpack it. */
const SPACE_GB = canListen ? 7 : 2
/** The first Darwin version the Apple silicon packages run on, which is macOS 14. */
const OLDEST_DARWIN = 23

/** The setup that's running, or how the last one ended. */
type SetupState = { stage?: SpeechSetupStage; error?: string }
const processState = globalThis as typeof globalThis & {
  __blitzSpeechSetup?: SetupState
}
const state = (processState.__blitzSpeechSetup ??= {})

/** A reason setup can't go on that the learner can act on. */
class SetupError extends Error {}

/** Whether the Python environment has everything speech needs. */
async function packagesReady(): Promise<boolean> {
  // Someone who chose their own Python looks after it themselves.
  if (process.env.BLITZ_KOKORO_PYTHON?.trim()) return true
  try {
    const lib = join(ENVIRONMENT, "lib")
    const python = (await readdir(lib)).find((name) => name.startsWith("python3"))
    if (!python) return false
    const [requirements, installed] = await Promise.all([
      readFile(REQUIREMENTS, "utf8"),
      readdir(join(lib, python, "site-packages")),
      stat(join(ENVIRONMENT, "bin", "python3")),
    ])
    return hasSpeechPackages(requirements, installed, canListen)
  } catch {
    return false
  }
}

/** Whether the last setup stopped before its models had loaded. */
async function setupUnfinished(): Promise<boolean> {
  if (process.env.BLITZ_KOKORO_PYTHON?.trim()) return false
  return stat(UNFINISHED).then(() => true, () => false)
}

/** Says what this computer can do with speech and how setting it up is going. */
export async function speechStatus(): Promise<SpeechStatus> {
  const ready = (await packagesReady()) && !(await setupUnfinished())
  return {
    speak: canSpeak,
    listen: canListen,
    setup: state.stage ? "installing" : ready ? "ready" : "missing",
    stage: state.stage,
    error: state.error,
  }
}

/** Starts setting speech up in the background, unless that's already happening. */
export function startSpeechSetup(): void {
  if (state.stage) return
  state.error = undefined
  state.stage = "software"
  void setUp()
    .catch((error: unknown) => {
      console.error("Speech setup failed", error)
      state.error = setupFailure(error)
    })
    .finally(() => {
      state.stage = undefined
    })
}

/** Turns a failure into copy for the learner. The details are in the log. */
function setupFailure(error: unknown): string {
  if (error instanceof SetupError) return error.message
  if ((error as NodeJS.ErrnoException)?.code === "ENOSPC")
    return "The computer running Blitz ran out of space. Free some up, then try again."
  return "Setup didn't finish. Check the internet connection, then try again."
}

/** Installs what's missing, then loads each model once, which downloads it. */
async function setUp(): Promise<void> {
  // A test host shares the learner's own speech, so it must never replace it.
  if (process.env.BLITZ_SPEECH_SETUP === "0")
    throw new SetupError("A test host can't set speech up. Start it with BLITZ_TEST_SPEECH_DIR set to an empty folder to try this.")
  await mkdir(dataDirectory, { recursive: true })
  await writeFile(UNFINISHED, "")
  if (!(await packagesReady())) await installPackages()
  state.stage = "voices"
  if (canListen) await downloadModel(KOKORO_MODEL)
  await loadDefaultVoice()
  if (canListen) {
    state.stage = "recognition"
    await downloadModel(WHISPER_MODEL)
    await loadSpeechToText()
  }
  await rm(UNFINISHED, { force: true })
}

/**
 * Downloads a model from Hugging Face, unless it's already here, for as long as that takes. A worker asked to
 * load one downloads it too, but is stopped after a while and starts again from nothing, so on a slow
 * connection it would never finish.
 */
async function downloadModel(model: string): Promise<void> {
  await run(pythonExecutable, ["-IB", "-c", DOWNLOAD_MODEL, model], process.env)
}

/** Makes the Python environment, and swaps it for whatever was there once it's whole. */
async function installPackages(): Promise<void> {
  if (canListen && Number.parseInt(release(), 10) < OLDEST_DARWIN)
    throw new SetupError("Speech needs macOS 14 or later on this Mac. Update macOS, then try again.")
  await removeAbandoned()
  const { bavail, bsize } = await statfs(dataDirectory)
  if (bavail * bsize < SPACE_GB * 1e9)
    throw new SetupError(`Speech needs ${SPACE_GB} GB of free space to set up. Free some up, then try again.`)

  const work = await mkdtemp(join(dataDirectory, WORK_PREFIX))
  try {
    const uv = await fetchUv(work)
    const made = join(work, "venv")
    const env = {
      ...process.env,
      UV_NO_CONFIG: "1",
      UV_CACHE_DIR: join(work, "cache"),
      // The environment runs on this copy of Python, so it stays.
      UV_PYTHON_INSTALL_DIR: join(dataDirectory, "python"),
      UV_PYTHON_INSTALL_BIN: "0",
    }
    // Kokoro's pronunciations fetch their language data with pip, which --seed adds.
    await run(uv, ["venv", "--managed-python", "--python", PYTHON_VERSION, "--seed", "--relocatable", made], env)
    await run(
      uv,
      ["pip", "install", "--python", made, "--exclude-newer", TESTED_ON, "--requirement", REQUIREMENTS],
      env
    )
    await stopSpeech()
    await rename(ENVIRONMENT, join(work, "replaced")).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error
    })
    await rename(made, ENVIRONMENT)
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

/** Clears folders left by a setup that was cut off, such as by the computer shutting down. */
async function removeAbandoned(): Promise<void> {
  for (const name of await readdir(dataDirectory)) {
    if (!name.startsWith(WORK_PREFIX)) continue
    const path = join(dataDirectory, name)
    const details = await stat(path).catch(() => undefined)
    if (details && Date.now() - details.mtimeMs > ABANDONED_MS)
      await rm(path, { recursive: true, force: true })
  }
}

/** Downloads uv into `folder`, checks it's the build that was tested, and returns its path. */
async function fetchUv(folder: string): Promise<string> {
  const build = UV_BUILDS[`${platform()}-${arch()}`]
  if (!build) throw new SetupError("Blitz can't set speech up on this kind of computer yet.")
  const name = `uv-${build.target}`
  const reply = await fetch(
    `https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/${name}.tar.gz`
  )
  if (!reply.ok) throw new Error(`uv didn't download: HTTP ${reply.status}`)
  const archive = Buffer.from(await reply.arrayBuffer())
  if (createHash("sha256").update(archive).digest("hex") !== build.sha256)
    throw new Error("uv's archive isn't the one expected")
  const path = join(folder, "uv.tar.gz")
  await writeFile(path, archive)
  await run("tar", ["-xzf", path, "-C", folder], process.env)
  return join(folder, name, "uv")
}

/** Runs a command quietly. Rejects with the end of what it printed if it fails, and stops it if Blitz exits. */
function run(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(/* turbopackIgnore: true */ command, args, {
      env,
      stdio: ["ignore", "ignore", "pipe"],
    })
    let printed = ""
    /** Ends the command with the server that started it. */
    const stop = () => child.kill("SIGKILL")
    process.once("exit", stop)
    child.stderr.on("data", (chunk: Buffer) => {
      printed = `${printed}${chunk.toString()}`.slice(-2_000)
    })
    child.once("error", (error) => {
      process.off("exit", stop)
      reject(error)
    })
    child.once("close", (code) => {
      process.off("exit", stop)
      if (code === 0) resolve()
      else reject(new Error(`${args[0]} failed (${code ?? "stopped"}): ${printed.trim()}`))
    })
  })
}
