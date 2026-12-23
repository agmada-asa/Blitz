/** Where speech keeps its files, and how Blitz runs a command in the Python environment it keeps there. */

import { spawn } from "node:child_process"
import { homedir } from "node:os"
import { join, resolve } from "node:path"

/**
 * Private folder for Kokoro's model, voices, cache and Python environment:
 * Application Support on macOS, the XDG data folder elsewhere. Must match
 * `scripts/setup-kokoro.sh`.
 */
export const dataDirectory = resolve(
  /* turbopackIgnore: true */
  process.env.BLITZ_KOKORO_DIR ||
    (process.platform === "darwin"
      ? join(homedir(), "Library", "Application Support", "Blitz", "kokoro")
      : join(
          process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"),
          "blitz",
          "kokoro"
        ))
)
/** Python that runs the local speech workers, for speaking and for speech to text. */
export const pythonExecutable =
  process.env.BLITZ_KOKORO_PYTHON?.trim() ||
  join(dataDirectory, "venv", "bin", "python3")
/** Python that downloads the model it's given, which can also be a folder that's already here. */
const DOWNLOAD_MODEL = `
import os, sys
from huggingface_hub import snapshot_download
if not os.path.exists(sys.argv[1]):
    snapshot_download(sys.argv[1])
`

/** Whether this server may add to the speech software. A test host shares the learner's own, so it may not. */
export const canInstall = process.env.BLITZ_SPEECH_SETUP !== "0"

/**
 * Downloads a model from Hugging Face, unless it's already here, for as long as that takes. A worker asked to
 * load one downloads it too, but is stopped after a while and starts again from nothing, so on a slow
 * connection it would never finish.
 */
export async function downloadModel(model: string): Promise<void> {
  await run(pythonExecutable, ["-IB", "-c", DOWNLOAD_MODEL, model], process.env)
}

/** Runs a command quietly. Rejects with the end of what it printed if it fails, and stops it if Blitz exits. */
export function run(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<void> {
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
