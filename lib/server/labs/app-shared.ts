/**
 * Labs that came in a `.blitz` file.
 *
 * A lab is a program, so one that somebody else made doesn't run until the
 * learner has read the warning and agreed. A marker in the lab's folder holds
 * that, rather than the database, so it goes wherever the folder does and
 * nothing can start the lab by missing it. A lab travels without the packages
 * it installed, so the first start puts those back.
 */
import { execFile, type ChildProcess } from "node:child_process"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"

import { spawnCommand } from "../providers/spawn-command.ts"
import { labEnvironment, LabStartError } from "./app-process.ts"

/** The marker's name. No entry of a `.blitz` file can have it, since names with a dot in front are left out. */
export const SHARED_LAB_FILE = ".shared.json"

/** Longest to spend installing a lab's packages, or building it. */
const INSTALL_TIMEOUT_MS = 10 * 60 * 1000

/** Most characters kept of what npm prints. */
const LOG_CHARACTERS = 20_000

/** What the marker says. */
type SharedLab = { accepted: boolean; installed: boolean }

/** A lab whose packages couldn't be put back, with the end of npm's output. */
export class LabInstallError extends LabStartError {
  readonly log: string

  /** @param log The end of what npm printed. */
  constructor(message: string, log: string) {
    super(message)
    this.log = log
  }
}

/** Reads a lab's marker. Null when it was made here. One that can't be read counts as not agreed to. */
async function readShared(folder: string): Promise<SharedLab | null> {
  try {
    const value = JSON.parse(await readFile(join(folder, SHARED_LAB_FILE), "utf8")) as Partial<SharedLab> | null
    return { accepted: value?.accepted === true, installed: value?.installed === true }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
    return { accepted: false, installed: false }
  }
}

/** Saves a lab's marker, swapped in whole so it can never be read half written. */
async function writeShared(folder: string, shared: SharedLab): Promise<void> {
  const whole = join(folder, `${SHARED_LAB_FILE}.new`)
  await writeFile(whole, JSON.stringify(shared))
  await rename(whole, join(folder, SHARED_LAB_FILE))
}

/** Marks a lab that was just unpacked as somebody else's. */
export async function markSharedLab(folder: string): Promise<void> {
  await writeShared(folder, { accepted: false, installed: false })
  // The learner's work isn't shared, and the lab may expect its folder to be there.
  await mkdir(join(folder, "data"), { recursive: true })
}

/** Whether a lab is somebody else's and the learner hasn't agreed to run it. */
export async function isUntrustedLab(folder: string): Promise<boolean> {
  const shared = await readShared(folder)
  return shared !== null && !shared.accepted
}

/** Records that the learner has agreed to run a lab. */
export async function acceptSharedLab(folder: string): Promise<void> {
  const shared = await readShared(folder)
  if (shared && !shared.accepted) await writeShared(folder, { ...shared, accepted: true })
}

/** Ends npm and everything it started. */
function kill(child: ChildProcess): void {
  if (!child.pid) return
  try {
    if (process.platform === "win32") execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"], () => undefined)
    else process.kill(-child.pid, "SIGKILL")
  } catch {
    // It ended by itself.
  }
}

/**
 * Runs npm in a lab's folder. Resolves with whether it worked and the end of its output.
 * @param signal Stops it.
 */
function npm(folder: string, args: string[], signal?: AbortSignal): Promise<{ ok: boolean; log: string }> {
  return new Promise((resolve) => {
    // Its own packages for building aren't installed when this says production.
    const env = { ...labEnvironment(0), NODE_ENV: undefined, PORT: undefined } as unknown as NodeJS.ProcessEnv
    const child = spawnCommand("npm", args, {
      cwd: folder,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      // A group of its own, so what npm starts can be stopped with it.
      detached: process.platform !== "win32",
    })
    const stop = () => kill(child)
    let log = ""
    /** Keeps the end of what npm prints. */
    const keep = (chunk: Buffer) => {
      log = (log + chunk.toString("utf8")).slice(-LOG_CHARACTERS)
    }
    child.stdout?.on("data", keep)
    child.stderr?.on("data", keep)
    const timer = setTimeout(stop, INSTALL_TIMEOUT_MS)
    signal?.addEventListener("abort", stop)
    if (signal?.aborted) stop()
    /** Settles once, however it ended. */
    const end = (ok: boolean) => {
      clearTimeout(timer)
      signal?.removeEventListener("abort", stop)
      resolve({ ok: ok && !signal?.aborted, log })
    }
    child.once("error", (error) => {
      keep(Buffer.from(String(error)))
      end(false)
    })
    child.once("close", (code) => end(code === 0))
  })
}

/**
 * Gets a shared lab ready to start, the first time only: installs its packages
 * and builds it. Does nothing for a lab made here.
 * @param signal Stops the installing, for a lab that is being deleted.
 * @throws {LabStartError} When it hasn't been agreed to, its packages can't be installed, or it was stopped.
 */
export async function prepareSharedLab(folder: string, signal?: AbortSignal): Promise<void> {
  const shared = await readShared(folder)
  if (!shared) return
  if (!shared.accepted) throw new LabStartError("You haven't agreed to run this lab yet.")
  if (shared.installed) return
  /** Gives up once the lab has been stopped. */
  const check = () => {
    if (signal?.aborted) throw new LabStartError("It was stopped while it was starting.")
  }
  check()
  const text = await readFile(join(folder, "package.json"), "utf8").catch(() => null)
  let packages: { dependencies?: object; devDependencies?: object; scripts?: Record<string, unknown> } | null = null
  try {
    packages = text === null ? null : JSON.parse(text)
  } catch {
    // The lab's own start will say what is wrong with it.
  }
  if (Object.keys({ ...packages?.dependencies, ...packages?.devDependencies }).length) {
    const locked = await readFile(join(folder, "package-lock.json")).then(
      () => true,
      () => false
    )
    const quiet = ["--include=dev", "--no-audit", "--no-fund"]
    const installed = await npm(folder, locked ? ["ci", ...quiet] : ["install", "--no-package-lock", ...quiet], signal)
    check()
    if (!installed.ok)
      throw new LabInstallError(
        "Blitz couldn't install what this lab needs. Check that you're online, then try again.",
        installed.log
      )
    // A build kept in a folder that isn't shared, as Next.js does, has to be made again. If this fails, the start says why.
    if (packages?.scripts?.build) await npm(folder, ["run", "build"], signal)
    check()
  }
  await writeShared(folder, { accepted: true, installed: true })
}
