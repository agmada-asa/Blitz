/**
 * Decides where a test host may run and what it uses: which checkouts are
 * safe, the ports each one keeps, its dependencies, and its environment.
 *
 * A test host puts its database in the checkout it runs from, so these checks
 * are what keep it away from a learner's own. Only Node built-ins are imported,
 * because the host has to start before the checkout has any dependencies.
 */

import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs"
import { mkdir, readdir, readFile, rename, rm, rmdir, writeFile } from "node:fs/promises"
import { createServer } from "node:net"
import { homedir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { promisify } from "node:util"

const run = promisify(execFile)

/** Marks a `.convex` folder as a test host's own, so it is safe to run on and delete. */
export const MARKER = join(".convex", "test-host.json")

/** Next's build folder for a test host, apart from `.next` so `npm run build` can't break a running host. */
export const DIST_DIR = ".next-test-host"

/** First web port. Host `n` uses `WEB_PORT + n`; the other services follow the same pattern. */
const WEB_PORT = 3400
const VOICE_PORT = 3500
const CONVEX_PORT = 3600

/** How many checkouts can hold ports at once. */
const SLOTS = 100

/** Settings that could point a host at another Blitz, so they are never inherited. */
const INHERITED_SETTINGS =
  /^(CONVEX_|NEXT_PUBLIC_CONVEX_|BLITZ_(CONVEX_|DESKTOP|PORT$|VOICE_PORT$|SERVER_URL$|DATA_DIR$|CODEX_WORKSPACE$|HOME$|LAN_ADDRESS$|NEXT_DIST_DIR$))/

/** @typedef {{web: number, voice: number, convex: number, convexSite: number}} HostPorts */

/** Returns the folder holding every test host's state, outside any checkout. */
export function testHostsHome(environment = process.env) {
  return resolve(environment.BLITZ_TEST_HOSTS?.trim() || join(homedir(), ".blitz", "test-hosts"))
}

/**
 * Returns the paths one checkout's host uses.
 * @param {string} checkout The checkout's absolute path.
 * @param {string} [home] The folder from `testHostsHome`.
 */
export function hostPaths(checkout, home = testHostsHome()) {
  const hash = createHash("sha256").update(checkout).digest("hex").slice(0, 8)
  const root = join(home, `${basename(checkout).replace(/[^A-Za-z0-9._-]+/g, "-")}-${hash}`)
  return {
    root,
    /** Held while `start` or `reset` works. The locks sit beside `root`, which `reset` deletes. */
    startLock: `${root}.start.lock`,
    /** Held by the supervisor for as long as it runs. */
    lock: `${root}.lock`,
    /** What is running: process, addresses and sample pages. */
    state: join(root, "state.json"),
    /** When the host stops by itself, moved on by each use. */
    lease: join(root, "lease.json"),
    log: join(root, "host.log"),
    pids: join(root, "services.json"),
    /** Uploaded files, instead of `~/Documents/Blitz`. */
    data: join(root, "data"),
    /** Chat working folders, instead of the learner's. */
    workspace: join(root, "workspace"),
    marker: join(checkout, MARKER),
  }
}

/** Returns whether `path` is a symbolic link, including a broken one. */
function isLink(path) {
  return lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false
}

/**
 * Refuses a checkout whose database might be real. A host may only use a linked
 * worktree with no database yet, or one a test host made.
 * @param {string} checkout The checkout to run from.
 * @param {string} main The repository's main checkout, whose database is the learner's.
 * @throws With what to do instead.
 */
export function assertSafeCheckout(checkout, main) {
  if (realpathSync(checkout) === realpathSync(main))
    throw new Error(
      "This is the main checkout, where your own Blitz database lives. Run the test host from a worktree: git worktree add ../Blitz-my-change -b feat/my-change origin/main"
    )
  // Installed releases link these to the learner's own.
  for (const name of [".convex", ".env.local"])
    if (isLink(join(checkout, name)))
      throw new Error(`${name} here links to another checkout's, so a test host could change its data. Use a new worktree.`)
  if (existsSync(join(checkout, ".convex")) && !existsSync(join(checkout, MARKER)))
    throw new Error(
      "This worktree already has a database that a test host didn't make, so it may be a copy of real data. Use a new worktree, or move .convex away first."
    )
  const envPath = join(checkout, ".env.local")
  const settings = existsSync(envPath) ? readFileSync(envPath, "utf8") : ""
  // `convex dev` pushes to whatever deployment is configured here.
  if (
    /^\s*CONVEX_DEPLOYMENT\s*=\s*["']?(?!anonymous:)[^\s"'#]/m.test(settings) ||
    /^\s*CONVEX_SELF_HOSTED_URL\s*=/m.test(settings)
  )
    throw new Error(".env.local points at a Convex deployment that isn't a local test one. Remove its CONVEX_ lines, or use a new worktree.")
}

/**
 * Builds the environment a host's services share, with nothing inherited that
 * could reach another Blitz.
 * @param {ReturnType<typeof hostPaths>} paths The host's paths.
 * @param {HostPorts} ports The host's ports.
 * @param {NodeJS.ProcessEnv} [inherited] The caller's environment.
 * @returns {NodeJS.ProcessEnv}
 */
export function hostEnvironment(paths, ports, inherited = process.env) {
  return {
    ...Object.fromEntries(Object.entries(inherited).filter(([name]) => !INHERITED_SETTINGS.test(name))),
    // Keeps the database on this computer even when the Convex CLI is signed in.
    CONVEX_AGENT_MODE: "anonymous",
    BLITZ_CONVEX_CLOUD_PORT: String(ports.convex),
    BLITZ_CONVEX_SITE_PORT: String(ports.convexSite),
    BLITZ_VOICE_PORT: String(ports.voice),
    BLITZ_DATA_DIR: paths.data,
    BLITZ_VOICE_DIR: join(paths.root, "voice"),
    // Speech is the learner's own, wherever they keep it, and setting it up here would replace theirs. So
    // that needs a folder given to test hosts alone.
    ...(inherited.BLITZ_TEST_SPEECH_DIR?.trim()
      ? { BLITZ_KOKORO_DIR: inherited.BLITZ_TEST_SPEECH_DIR.trim() }
      : { BLITZ_SPEECH_SETUP: "0" }),
    // The desktop app opens the learner's own Blitz, so a test page must stay in its browser.
    BLITZ_DESKTOP_HANDOFF: "0",
    BLITZ_CODEX_WORKSPACE: paths.workspace,
    BLITZ_HOME: join(paths.root, "home"),
    BLITZ_NEXT_DIST_DIR: DIST_DIR,
  }
}

/**
 * Returns a slot's ports.
 * @param {number} slot From 0 to 99.
 * @returns {HostPorts}
 */
export function slotPorts(slot) {
  return {
    web: WEB_PORT + slot,
    voice: VOICE_PORT + slot,
    convex: CONVEX_PORT + slot * 2,
    convexSite: CONVEX_PORT + slot * 2 + 1,
  }
}

/** Returns whether nothing listens on a port, on loopback or on every interface. */
async function isPortFree(port) {
  for (const host of ["127.0.0.1", "0.0.0.0"]) {
    const free = await new Promise((resolvePromise) => {
      const server = createServer()
      server.once("error", () => resolvePromise(false))
      server.listen({ host, port, exclusive: true }, () => server.close(() => resolvePromise(true)))
    })
    if (!free) return false
  }
  return true
}

/**
 * Gives a checkout a set of ports it keeps until the checkout is deleted. Each
 * claim is a file created only if absent, so two hosts starting together can't
 * take the same ports.
 * @param {string} checkout The checkout's absolute path.
 * @param {string} [home] The folder from `testHostsHome`.
 * @param {(port: number) => Promise<boolean>} [isFree] Port check, for tests.
 * @returns {Promise<HostPorts>}
 * @throws When every slot is taken, or this checkout's ports are in use by something else.
 */
export async function claimPorts(checkout, home = testHostsHome(), isFree = isPortFree) {
  const claims = join(home, "ports")
  await mkdir(claims, { recursive: true })
  /** Returns whether every port in a slot is free. */
  const allFree = async (slot) => (await Promise.all(Object.values(slotPorts(slot)).map(isFree))).every(Boolean)
  /** Returns the checkout a slot belongs to, if any. */
  const owner = (slot) => readFile(join(claims, String(slot)), "utf8").catch(() => undefined)

  const owners = await Promise.all(Array.from({ length: SLOTS }, (_, slot) => owner(slot)))
  const held = owners.indexOf(checkout)
  if (held >= 0) {
    if (await allFree(held)) return slotPorts(held)
    // Something else took these ports while the host was stopped.
    await rm(join(claims, String(held)), { force: true })
  }
  for (let slot = 0; slot < SLOTS; slot += 1) {
    if (owners[slot] !== undefined || !(await allFree(slot))) continue
    try {
      await writeFile(join(claims, String(slot)), checkout, { flag: "wx" })
      return slotPorts(slot)
    } catch (error) {
      if (error.code !== "EEXIST") throw error
    }
  }
  throw new Error("No free ports for another test host. Run npm run test:host -- list to see what is running.")
}

/**
 * Clears up after a worktree that was removed while its host ran. Git leaves the
 * folder behind when Next is still writing its build there. Only that build is
 * deleted, and then the folder if nothing else is in it.
 * @param {string} checkout The checkout's absolute path.
 * @returns {Promise<boolean>} Whether the worktree has been removed.
 */
export async function clearRemovedCheckout(checkout) {
  if (existsSync(join(checkout, ".git"))) return false
  await rm(join(checkout, DIST_DIR), { recursive: true, force: true })
  await rmdir(checkout).catch(() => undefined)
  return true
}

/**
 * Forgets hosts whose checkout has been deleted: their ports, logs and test files.
 * @param {(paths: ReturnType<typeof hostPaths>) => Promise<boolean>} clearLeftovers Stops
 *   services a killed host left running. Returns false when the host itself still
 *   runs, and it is then kept.
 * @param {string} [home] The folder from `testHostsHome`.
 */
export async function forgetDeletedCheckouts(clearLeftovers, home = testHostsHome()) {
  const claims = join(home, "ports")
  for (const slot of await readdir(claims).catch(() => [])) {
    const checkout = await readFile(join(claims, slot), "utf8").catch(() => "")
    if (!checkout || existsSync(join(checkout, ".git"))) continue
    const paths = hostPaths(checkout, home)
    if (!(await clearLeftovers(paths))) continue
    await clearRemovedCheckout(checkout)
    await rm(paths.root, { recursive: true, force: true })
    for (const file of [paths.startLock, paths.lock, join(claims, slot)]) await rm(file, { force: true })
  }
}

/** Reads the package list of a lockfile, or nothing when it can't be read. */
async function lockedPackages(path) {
  try {
    return JSON.parse(await readFile(path, "utf8")).packages
  } catch {
    return undefined
  }
}

/**
 * Compares a lockfile with what npm recorded in `node_modules/.package-lock.json`.
 * @param {Record<string, {version?: string, optional?: boolean}> | undefined} wanted The lockfile's packages.
 * @param {Record<string, {version?: string}> | undefined} installed The installed packages.
 * @returns {boolean} Whether every package is installed at its locked version.
 *   Optional packages may be missing, since npm skips other platforms' builds.
 */
export function dependenciesMatch(wanted, installed) {
  if (!wanted || !installed) return false
  return Object.entries(wanted).every(([path, entry]) => {
    if (!path) return true
    const found = installed[path]
    return found ? found.version === entry.version : Boolean(entry.optional)
  })
}

/**
 * Makes sure a checkout has its own dependencies. A worktree without any gets a
 * copy-on-write clone from a checkout with the same versions, which takes
 * seconds and almost no disk space; otherwise `npm ci` runs. It can't be a link,
 * because Turbopack refuses a `node_modules` outside the project.
 * @param {string} checkout The checkout to prepare.
 * @param {string[]} donors Checkouts to clone from, best first.
 * @param {(message: string) => void} log Reports what is happening.
 * @throws When installed packages don't match the lockfile, or `npm ci` fails.
 */
export async function ensureDependencies(checkout, donors, log) {
  const wanted = await lockedPackages(join(checkout, "package-lock.json"))
  /** Reads what is installed in one checkout. */
  const installedIn = (root) => lockedPackages(join(root, "node_modules", ".package-lock.json"))
  const target = join(checkout, "node_modules")
  if (isLink(target))
    throw new Error("node_modules is a link, which Turbopack refuses. Remove the link and start again; the test host clones a real copy.")
  if (existsSync(target)) {
    if (dependenciesMatch(wanted, await installedIn(checkout))) return
    throw new Error("The installed packages don't match package-lock.json. Run npm ci, then start again.")
  }
  // Cloned under another name, then renamed: npm's own record is copied part way
  // through, so a clone that was cut short would otherwise look complete.
  const partial = join(checkout, DIST_DIR, "node_modules.partial")
  const cloneFlags = process.platform === "darwin" ? ["-cR"] : process.platform === "linux" ? ["-R", "--reflink=auto"] : undefined
  if (cloneFlags)
    for (const donor of donors) {
      const source = join(donor, "node_modules")
      if (donor === checkout || !existsSync(source) || !dependenciesMatch(wanted, await installedIn(donor))) continue
      log(`Cloning dependencies from ${donor}…`)
      try {
        await rm(partial, { recursive: true, force: true })
        await mkdir(dirname(partial), { recursive: true })
        await run("cp", [...cloneFlags, realpathSync(source), partial])
        await rename(partial, target)
        return
      } catch {
        // Such as a donor on another volume; install normally instead.
        await rm(partial, { recursive: true, force: true })
      }
    }
  log("Installing dependencies…")
  await run("npm", ["ci", "--no-audit", "--no-fund"], {
    cwd: checkout,
    maxBuffer: 64 * 1024 * 1024,
    shell: process.platform === "win32",
  })
}
