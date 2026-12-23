/**
 * Gives labs a Node.js with npm on a computer that has none.
 *
 * An agent installs a lab's packages with npm, and most labs start with it.
 * Anyone who runs Blitz from source has it, but the Mac app is for people who
 * may not, and the Node it brings is Electron's: it has no npm, and some
 * packages with compiled parts don't load in it. So the Mac app, and any Mac without npm,
 * gets the official Node.js in Blitz's own data folder. Nothing outside that
 * folder changes, and only labs and agents are pointed at it.
 *
 * `scripts/setup-lab-node.ts` does the same for an agent making a lab in a
 * chat. This has no Blitz imports, so the script can run it.
 */
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { accessSync, constants } from "node:fs"
import { mkdir, mkdtemp, open, readdir, rename, rm, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { delimiter, join, resolve } from "node:path"
import { Readable } from "node:stream"
import type { ReadableStream } from "node:stream/web"

/** The version labs get, from the line the lab guide asks agents to build for. */
const NODE_VERSION = "v24.24.0"

/** The builds Blitz can set up, by platform and processor, with the SHA-256 nodejs.org publishes for each. */
const NODE_BUILDS: Record<string, string> = {
  "darwin-arm64": "a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14",
  "darwin-x64": "584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272",
}

/** How temporary setup folders start. */
const WORK_PREFIX = "setup-"

/** A setup folder this old was left by one that never finished. */
const ABANDONED_MS = 24 * 60 * 60 * 1000

/** Why labs have no Node.js, in words for the learner. */
export class LabNodeError extends Error {}

/** What decides which Node.js labs use. Tests stand in for other computers with it. */
export type LabNodeHost = {
  /** This process's platform and processor, such as `darwin-arm64`. */
  build: string
  /** Whether Blitz runs on Electron's Node.js, as in the Mac app. */
  electron: boolean
  /** Folder that holds Blitz's own copies. */
  folder: string
}

/** Describes the computer this runs on. `BLITZ_LAB_NODE_DIR` moves the folder, for tests. */
export function labNodeHost(): LabNodeHost {
  return {
    build: `${process.platform}-${process.arch}`,
    electron: Boolean(process.versions.electron),
    folder: resolve(
      /* turbopackIgnore: true */
      process.env.BLITZ_LAB_NODE_DIR?.trim() || join(homedir(), "Library", "Application Support", "Blitz", "node")
    ),
  }
}

/** Whether a program is there and can be run. */
function canRun(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/** Whether an environment's `PATH` has npm. */
function hasNpm(environment: Record<string, string | undefined>): boolean {
  const name = process.platform === "win32" ? "npm.cmd" : "npm"
  return (environment.PATH ?? "").split(delimiter).some((folder) => folder && canRun(join(folder, name)))
}

/** Folder of the programs in Blitz's copy, which is there only once the whole copy is. */
function copyPrograms(host: LabNodeHost): string {
  return join(host.folder, `${NODE_VERSION}-${host.build}`, "bin")
}

/**
 * Whether labs need Blitz's own copy here. The Mac app always does, even beside
 * a Node.js the learner installed, because its own `node` comes first there.
 */
function needsCopy(environment: Record<string, string | undefined>, host: LabNodeHost): boolean {
  return (host.electron && host.build in NODE_BUILDS) || !hasNpm(environment)
}

/**
 * Whether labs run on Blitz's own copy here, set up yet or not. An agent has to
 * build with the same one, and its shell may find another first.
 */
export function usesLabNode(environment: Record<string, string | undefined> = process.env, host = labNodeHost()): boolean {
  return needsCopy(environment, host)
}

/** Whether labs still have to be given a Node.js before one can be made or opened. */
export function labNodeMissing(environment: Record<string, string | undefined> = process.env, host = labNodeHost()): boolean {
  return needsCopy(environment, host) && !canRun(join(copyPrograms(host), "npm"))
}

/**
 * Puts Blitz's copy first on an environment's `PATH` when labs use it.
 * @returns The same environment when they don't, or when it isn't set up yet.
 */
export function withLabNode(
  environment: Record<string, string | undefined>,
  host = labNodeHost()
): Record<string, string | undefined> {
  const programs = copyPrograms(host)
  if (!needsCopy(environment, host) || !canRun(join(programs, "npm"))) return environment
  return { ...environment, PATH: [programs, environment.PATH].filter(Boolean).join(delimiter) }
}

/** The setup under way, kept on the global object because routes are bundled apart. */
const SETTING_UP = Symbol.for("blitz.lab-node")
type WithSetup = typeof globalThis & { [SETTING_UP]?: Promise<void> }

/**
 * Makes sure labs have a Node.js with npm, downloading one if need be. Does
 * nothing when they do. Asking again during a download waits for the same one.
 * @throws {LabNodeError} When they can't have one, with the reason.
 */
export async function ensureLabNode(): Promise<void> {
  if (labNodeMissing()) await setUpLabNode()
}

/**
 * Sets up Blitz's copy whatever else this computer has, unless it is there.
 * @returns The folder of its programs.
 * @throws {LabNodeError} When it can't be, with the reason.
 */
export async function setUpLabNode(): Promise<string> {
  const host = labNodeHost()
  const programs = copyPrograms(host)
  if (canRun(join(programs, "npm"))) return programs
  const target = globalThis as WithSetup
  target[SETTING_UP] ??= setUp(host).finally(() => delete target[SETTING_UP])
  await target[SETTING_UP]
  return programs
}

/** Downloads, checks and tries out Node.js in a temporary folder, then moves it into place. */
async function setUp(host: LabNodeHost): Promise<void> {
  const sha256 = NODE_BUILDS[host.build]
  if (!sha256) throw new LabNodeError("Labs need Node.js. Install it from nodejs.org, restart Blitz, then try again.")
  let work: string | undefined
  try {
    await mkdir(host.folder, { recursive: true })
    await removeAbandoned(host.folder)
    work = await mkdtemp(join(host.folder, WORK_PREFIX))
    const name = `node-${NODE_VERSION}-${host.build}`
    const archive = join(work, `${name}.tar.gz`)
    await download(`https://nodejs.org/dist/${NODE_VERSION}/${name}.tar.gz`, archive, sha256)
    await run("/usr/bin/tar", ["-xzf", archive, "-C", work])
    const unpacked = join(work, name)
    const programs = join(unpacked, "bin")
    // A macOS too old for this Node.js is found out here rather than half way through a lab.
    await run(join(programs, "npm"), ["--version"], { ...process.env, PATH: [programs, process.env.PATH].join(delimiter) }).catch(
      (error: unknown) => {
        throw new LabNodeError("Node.js, which labs need, can't run on this Mac. It may need a newer version of macOS.", { cause: error })
      }
    )
    const place = join(host.folder, `${NODE_VERSION}-${host.build}`)
    await rename(unpacked, place).catch(async () => {
      // An agent's script and Blitz can both be setting it up, and either copy will do.
      if (canRun(join(place, "bin", "npm"))) return
      // What is there has lost files, so it is replaced.
      await rm(place, { recursive: true, force: true })
      await rename(unpacked, place)
    })
    await removeOldVersions(host.folder)
  } catch (error) {
    console.error("Node.js for labs could not be set up", error)
    if (error instanceof LabNodeError) throw error
    throw new LabNodeError(
      (error as NodeJS.ErrnoException).code === "ENOSPC"
        ? "There isn't enough space to download Node.js, which labs need. Free some up, then try again."
        : "Node.js, which labs need, could not be downloaded. Check the internet connection, then try again."
    )
  } finally {
    if (work) await rm(work, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** Saves a file, checking that it is exactly the one expected. */
async function download(address: string, path: string, sha256: string): Promise<void> {
  const reply = await fetch(address)
  if (!reply.ok || !reply.body) throw new Error(`${address} answered ${reply.status}`)
  const hash = createHash("sha256")
  const file = await open(path, "w")
  try {
    for await (const chunk of Readable.fromWeb(reply.body as ReadableStream<Uint8Array>)) {
      hash.update(chunk as Uint8Array)
      await file.writeFile(chunk as Uint8Array)
    }
  } finally {
    await file.close()
  }
  if (hash.digest("hex") !== sha256) throw new Error(`${address} isn't the file expected`)
}

/** Clears what a setup that was cut off left behind. */
async function removeAbandoned(folder: string): Promise<void> {
  for (const name of await readdir(folder)) {
    if (!name.startsWith(WORK_PREFIX)) continue
    const path = join(folder, name)
    const found = await stat(path).catch(() => undefined)
    if (found && found.mtimeMs < Date.now() - ABANDONED_MS) await rm(path, { recursive: true, force: true })
  }
}

/** Deletes the copies an older Blitz set up, about 200 MB each. */
async function removeOldVersions(folder: string): Promise<void> {
  for (const name of await readdir(folder))
    if (/^v\d/.test(name) && !name.startsWith(`${NODE_VERSION}-`)) await rm(join(folder, name), { recursive: true, force: true })
}

/** Runs a command to its end. Rejects with what it printed when it fails. */
function run(command: string, args: string[], env: NodeJS.ProcessEnv = process.env): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(/* turbopackIgnore: true */ command, args, { env, stdio: ["ignore", "ignore", "pipe"] })
    let printed = ""
    child.stderr.on("data", (chunk: Buffer) => {
      printed = (printed + chunk.toString("utf8")).slice(-2_000)
    })
    child.once("error", reject)
    child.once("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`${command} ended with ${code ?? "a signal"}: ${printed.trim()}`))
    )
  })
}
