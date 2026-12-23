/**
 * Builds immutable Blitz releases from the tracked branch, outside the coding checkout.
 *
 * A home that follows `main` installs the versions tagged on it (`v0.3.0`), or
 * every commit once Beta updates is on (`beta` in `config.json`). A home that
 * follows any other branch installs every commit of it. See `fetchTarget`.
 *
 * A long-lived `next dev` keeps every compiled route and hot-reload state in
 * memory and recompiles whenever an agent commits or switches branches in the
 * checkout, so the always-on server runs `next start` from a release instead: a
 * detached Git worktree of one commit with its own dependencies and production
 * build. A release is never edited after it is built. An update builds a new one
 * beside the running one, and `current` points at the release being served.
 *
 * Layout of the Blitz home (`BLITZ_HOME`, default `~/.blitz`):
 * - `config.json`: the repository URL, the tracked branch, whether Beta updates
 *   is on, and `sharedRoot`, the checkout whose `.env.local` and local Convex
 *   database every release uses.
 * - `repo.git`: a bare clone that releases are checked out from.
 * - `releases/<commit>-<time>`: one worktree per build attempt.
 * - `current`: a symlink to the release being served.
 * - `logs/`: build logs and service output. `run/`: state read by the desktop app.
 *
 * `buildCheckout` covers the other production case: serving a plain checkout
 * (a fresh clone without the background server), built into `.next-production`
 * so `npm run build` and `next dev` in the same checkout never replace the files
 * a running server is reading.
 */

import { execFile } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import { createWriteStream, existsSync } from "node:fs"
import {
  copyFile,
  cp,
  link,
  lstat,
  mkdir,
  readFile,
  readdir,
  readlink,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises"
// Finds Windows `.cmd` shims such as `npm.cmd`, which Node cannot spawn itself.
import spawn from "cross-spawn"
import { homedir } from "node:os"
import { join, resolve } from "node:path"

/** A commit is served only if it contains this file, so a release can always update itself. */
export const RELEASE_MARKER = "electron/release-manager.mjs"

/** The branch whose version tags are releases. Other branches have none, so every commit counts. */
const RELEASE_BRANCH = "main"

/** Where the repository's version tags are kept in `repo.git`, apart from any tags cloned with it. */
const VERSION_REFS = "refs/blitz/versions"

/** Written into each finished release; its absence marks an incomplete build. */
const RELEASE_METADATA = ".blitz-release.json"

/** Ignored files every release links from `sharedRoot`: settings and the local database. */
const SHARED_FILES = [".env.local", ".convex"]

/** Finished releases kept on disk, including the one being served, for rollback. */
const KEPT_RELEASES = 3

/** Build logs kept in `logs/`. */
const KEPT_BUILD_LOGS = 10

/** Distribution directory for production builds of a plain checkout. */
export const CHECKOUT_DIST_DIR = ".next-production"

/**
 * @typedef {{repository: string, branch: string, sharedRoot: string, beta?: boolean}} ServerConfig
 *   `beta` installs every commit of `main` instead of only its tagged versions.
 * @typedef {{commit: string, version?: string, baseVersion?: string}} ReleaseTarget A commit to install, its version (`0.3.0`) when it was picked by its tag, and the version it follows once `describe` has found it.
 * @typedef {Record<string, string | undefined>} BuildEnvironment Variables inlined into the browser bundle, at least `NEXT_PUBLIC_CONVEX_URL`.
 * @typedef {{commit: string, id: string, builtAt: string, convexUrl: string, convexSiteUrl?: string, lockfileHash: string}} ReleaseMetadata
 * @typedef {{trackGroup: (pid: number) => void, untrackGroup: (pid: number) => void}} ProcessTracker
 *   Records running command groups so a crashed launcher's builds are stopped
 *   on its next start; `ServiceManager` implements it.
 * @typedef {{cwd?: string, env?: NodeJS.ProcessEnv, logPath?: string, timeoutMs?: number, label?: string, processes?: ProcessTracker}} RunOptions
 *   `label` names the command in errors, such as `next build` for a `nice` wrapper.
 *   `processes` is told when the command's process group starts and ends.
 * @typedef {(command: string, args: string[], options?: RunOptions) => Promise<string>} RunCommand
 */

/** A failed release build, carrying the log that explains it. */
export class ReleaseBuildError extends Error {
  /**
   * @param {string} message What failed, in one line.
   * @param {string | undefined} logPath The build log, when one was written.
   */
  constructor(message, logPath) {
    super(message)
    this.name = "ReleaseBuildError"
    this.logPath = logPath
  }
}

/**
 * Returns the Blitz home that holds releases and server state.
 * @param {NodeJS.ProcessEnv} [environment] Reads `BLITZ_HOME` when set.
 */
export function blitzHome(environment = process.env) {
  return resolve(environment.BLITZ_HOME?.trim() || join(homedir(), ".blitz"))
}

/**
 * Returns the fixed paths inside a Blitz home.
 * @param {string} home The Blitz home directory.
 */
export function homePaths(home) {
  return {
    config: join(home, "config.json"),
    repository: join(home, "repo.git"),
    releases: join(home, "releases"),
    current: join(home, "current"),
    logs: join(home, "logs"),
    run: join(home, "run"),
  }
}

/**
 * Reads the server configuration written by `npm run server -- install`.
 * @param {string} home The Blitz home directory.
 * @returns {Promise<ServerConfig | undefined>} Nothing when the server was never installed.
 */
export async function readServerConfig(home) {
  try {
    const config = JSON.parse(await readFile(homePaths(home).config, "utf8"))
    if (
      typeof config?.repository !== "string" ||
      typeof config?.branch !== "string" ||
      typeof config?.sharedRoot !== "string"
    )
      return undefined
    return config
  } catch {
    return undefined
  }
}

/**
 * Writes the server configuration through a temporary file and rename, so an
 * update check that reads it at the same moment never sees half a file.
 * @param {string} home The Blitz home directory.
 * @param {ServerConfig} config The whole configuration.
 */
export async function writeServerConfig(home, config) {
  const { config: path } = homePaths(home)
  const pending = `${path}.${process.pid}.${randomUUID()}.tmp`
  try {
    await writeFile(pending, JSON.stringify(config, null, 2))
    await rename(pending, path)
  } catch (error) {
    await rm(pending, { force: true })
    throw error
  }
}

/**
 * Returns whether a home installs only tagged versions, rather than every
 * commit of the branch it follows.
 * @param {Pick<ServerConfig, "branch" | "beta">} config The home's configuration.
 */
export function followsVersions({ branch, beta }) {
  return branch === RELEASE_BRANCH && beta !== true
}

/**
 * Says what a home installs, to end a sentence such as "Blitz updates itself to …".
 * @param {Pick<ServerConfig, "branch" | "beta">} config The home's configuration.
 */
export function updateSource(config) {
  if (followsVersions(config)) return "each new version"
  return config.branch === RELEASE_BRANCH
    ? "every change on main (Beta updates is on)"
    : `every change on ${config.branch}`
}

/**
 * Picks the newest version from tag names and their commits. Names that aren't
 * a finished version, such as `v0.3.0-beta.1`, don't count.
 * @param {Array<{tag: string, commit: string}>} tags The candidates, in any order.
 * @returns {{commit: string, version: string} | undefined} Nothing when no tag is a version.
 */
export function newestVersion(tags) {
  /** @type {{commit: string, version: string, parts: number[]} | undefined} */
  let newest
  for (const { tag, commit } of tags) {
    const match = tag.match(/^v(\d+)\.(\d+)\.(\d+)$/)
    if (!match) continue
    const parts = match.slice(1).map(Number)
    const difference = newest
      ? parts.map((part, index) => part - newest.parts[index]).find((step) => step !== 0)
      : 1
    if (difference && difference > 0) newest = { commit, version: parts.join("."), parts }
  }
  return newest && { commit: newest.commit, version: newest.version }
}

/**
 * Reads a finished release's metadata.
 * @param {string} directory A release directory.
 * @returns {Promise<(ReleaseMetadata & {directory: string}) | undefined>} Nothing for an unfinished or foreign directory.
 */
export async function readRelease(directory) {
  try {
    const metadata = JSON.parse(
      await readFile(join(directory, RELEASE_METADATA), "utf8")
    )
    return typeof metadata?.commit === "string"
      ? { ...metadata, directory }
      : undefined
  } catch {
    return undefined
  }
}

/**
 * Returns the release `current` points at.
 * @param {string} home The Blitz home directory.
 */
export async function currentRelease(home) {
  try {
    const target = await readlink(homePaths(home).current)
    return await readRelease(resolve(home, target))
  } catch {
    return undefined
  }
}

/**
 * Runs a command in its own process group and resolves with its standard output.
 * Output is also appended to `logPath` when given. A timeout kills the whole
 * group, so a hung build cannot leave workers behind.
 * @type {RunCommand}
 * @throws When the command cannot start, exits non-zero, or times out. The
 * first line names the command and the first line of output that looks like
 * an error (a build prints many warnings after it); the last lines follow.
 */
export function runCommand(command, args, options = {}) {
  const {
    cwd,
    env = process.env,
    logPath,
    timeoutMs = 10 * 60_000,
    label = `${command} ${args[0] ?? ""}`.trim(),
    processes,
  } = options
  return new Promise((resolvePromise, reject) => {
    const log = logPath ? createWriteStream(logPath, { flags: "a" }) : undefined
    log?.write(`\n$ ${command} ${args.join(" ")}\n`)
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
      // The Windows app has no console, so each Git or npm run would open one.
      windowsHide: true,
    })
    const pid = child.pid
    if (pid) processes?.trackGroup(pid)
    let stdout = ""
    let tail = ""
    let firstError
    /** Keeps the output for the caller and the error message, and copies it to the log. */
    const collect = (isStdout) => (chunk) => {
      const text = chunk.toString()
      if (isStdout && stdout.length < 1_000_000) stdout += text
      tail = (tail + text).slice(-2_000)
      firstError ??= text
        .split("\n")
        .find((line) => /\berror\b|ERR!|Failed to|^fatal:/i.test(line.trim()))
        ?.trim()
        .slice(0, 300)
      log?.write(chunk)
    }
    child.stdout.on("data", collect(true))
    child.stderr.on("data", collect(false))
    const timer = setTimeout(() => {
      if (process.platform === "win32") {
        // Windows has no process groups; taskkill stops the command's whole tree.
        if (child.pid)
          execFile("taskkill", ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true }, () => undefined)
        return
      }
      try {
        process.kill(-child.pid, "SIGKILL")
      } catch {}
    }, timeoutMs)
    /** Settles once, after the log has flushed. */
    const finish = (error) => {
      clearTimeout(timer)
      if (pid) processes?.untrackGroup(pid)
      const settle = () => (error ? reject(error) : resolvePromise(stdout))
      if (log) log.end(settle)
      else settle()
    }
    child.once("error", (error) =>
      finish(new Error(`Could not run ${command}: ${error.message}`))
    )
    child.once("close", (code, signal) => {
      if (code === 0) return finish()
      const reason = signal ? `was stopped (${signal})` : `exited with ${code}`
      const detail = tail.trim().split("\n").slice(-8).join("\n")
      const summary = firstError ? `: ${firstError}` : "."
      finish(new Error(`${label} ${reason}${summary}${detail ? `\n${detail}` : ""}`))
    })
  })
}

/**
 * Returns the environment for `next build`: the caller's environment plus the
 * Convex URLs inlined into the browser bundle. A custom `distDir` from an
 * earlier development launch must not leak into a production build.
 * @param {NodeJS.ProcessEnv} environment The base environment.
 * @param {BuildEnvironment} buildEnvironment The Convex URLs.
 * @param {string | undefined} distDir The distribution directory, or the default `.next`.
 */
function nextBuildEnvironment(environment, buildEnvironment, distDir) {
  const result = { ...environment, ...buildEnvironment, NODE_ENV: "production" }
  delete result.BLITZ_NEXT_DIST_DIR
  if (distDir) result.BLITZ_NEXT_DIST_DIR = distDir
  return result
}

/**
 * Runs `next build` at low CPU priority, so an update does not slow the Mac.
 * Windows has no `nice`, so there the build runs at normal priority.
 * @param {RunCommand} run The command runner.
 * @param {string} directory The project directory to build.
 * @param {NodeJS.ProcessEnv} env The full build environment.
 * @param {string | undefined} logPath Where to append the build output.
 * @param {NodeJS.Platform} [platform] The operating system, for tests.
 */
export function runNextBuild(run, directory, env, logPath, platform = process.platform) {
  const build = ["node", join("node_modules", "next", "dist", "bin", "next"), "build"]
  const [command, ...args] = platform === "win32" ? build : ["nice", "-n", "10", ...build]
  return run(
    command,
    args,
    { cwd: directory, env, logPath, timeoutMs: 20 * 60_000, label: "next build" }
  )
}

/**
 * Hashes a file's contents, or returns undefined when it is missing.
 * @param {string} path The file to hash.
 */
async function hashFile(path) {
  try {
    return createHash("sha256").update(await readFile(path)).digest("hex")
  } catch {
    return undefined
  }
}

/**
 * Builds a plain checkout for `next start` when its source or Convex URL changed
 * since the last build. The source fingerprint is the commit plus the hash of
 * uncommitted changes, so switching branches or editing files triggers a build.
 * @param {string} directory The checkout.
 * @param {BuildEnvironment} buildEnvironment The Convex URLs.
 * @param {{run?: RunCommand, environment?: NodeJS.ProcessEnv, force?: boolean, log?: (message: string) => void}} [options]
 * @returns {Promise<boolean>} Whether a build ran.
 * @throws When `next build` fails.
 */
export async function buildCheckout(directory, buildEnvironment, options = {}) {
  const {
    run = runCommand,
    environment = process.env,
    force = false,
    log = () => undefined,
  } = options
  const stampPath = join(directory, CHECKOUT_DIST_DIR, "blitz-build.json")
  let fingerprint = "unversioned"
  try {
    const head = await run("git", ["rev-parse", "HEAD"], { cwd: directory })
    const changes = await run("git", ["status", "--porcelain=v1"], {
      cwd: directory,
    })
    const diff = await run("git", ["diff", "HEAD"], { cwd: directory })
    fingerprint = createHash("sha256")
      .update(`${head}\0${changes}\0${diff}`)
      .digest("hex")
  } catch {
    // Not a Git checkout: build every launch, since changes cannot be detected.
    log("This folder is not a Git checkout, so Blitz rebuilds it on every launch.")
  }
  const stamp = { fingerprint, convexUrl: buildEnvironment.NEXT_PUBLIC_CONVEX_URL }
  if (!force && fingerprint !== "unversioned") {
    try {
      const previous = JSON.parse(await readFile(stampPath, "utf8"))
      if (
        previous.fingerprint === stamp.fingerprint &&
        previous.convexUrl === stamp.convexUrl
      )
        return false
    } catch {
      // No earlier build.
    }
  }
  log("Building Blitz for production. This takes about a minute.")
  await runNextBuild(
    run,
    directory,
    nextBuildEnvironment(environment, buildEnvironment, CHECKOUT_DIST_DIR),
    undefined
  )
  await writeFile(stampPath, JSON.stringify(stamp))
  return true
}

/**
 * Fetches the tracked branch and builds, activates, and prunes releases in a Blitz home.
 * Running processes are not touched here; see `AutoUpdater` for the switch-over.
 */
export class ReleaseManager {
  /**
   * @param {{home: string, config: ServerConfig, environment?: NodeJS.ProcessEnv, run?: RunCommand, processes?: ProcessTracker, now?: () => Date}} options
   *   `processes` records every command's process group; pass the supervisor,
   *   so builds stop with it and a crashed launcher's builds are reaped.
   */
  constructor({
    home,
    config,
    environment = process.env,
    run = runCommand,
    processes,
    now = () => new Date(),
  }) {
    this.home = home
    this.config = config
    this.paths = homePaths(home)
    this.environment = environment
    /** @type {RunCommand} */
    this.run = (command, args, options = {}) => run(command, args, { processes, ...options })
    this.now = now
  }

  /**
   * Runs Git against the bare release repository.
   * @param {string[]} args Git arguments after `--git-dir`.
   * @param {RunOptions} [options] Extra runner options.
   */
  git(args, options = {}) {
    return this.run("git", ["--git-dir", this.paths.repository, ...args], {
      env: this.environment,
      ...options,
    })
  }

  /**
   * Fetches from the repository named in `config.json` and returns what to
   * install, so editing that file is enough to follow something else.
   *
   * A home that follows versions gets the newest version tag on `main` that
   * contains everything `running` took from `main`. An older one is never
   * returned, even to replace a commit that has no version yet (one from Beta
   * updates, or from before versions were followed), because an older Blitz can
   * refuse study data a newer one saved. Any other home gets its branch's
   * newest commit.
   * @param {string} [running] The commit being served, or whose data is in use.
   * @returns {Promise<ReleaseTarget | undefined>} Nothing when no version is as new as `running`.
   *   The version `running` already is counts, so its name is known.
   * @throws When the network or repository is unavailable.
   */
  async fetchTarget(running) {
    const { branch, repository } = this.config
    const versions = followsVersions(this.config)
    await this.git(
      [
        "fetch",
        "--quiet",
        "--no-tags",
        // Forgets a version whose tag was deleted, such as one found to be broken.
        "--prune",
        repository,
        `+refs/heads/${branch}:${this.branchRef}`,
        // Every home needs the tags: one that takes every commit names them by
        // the version they follow (`describe`).
        `+refs/tags/v*:${VERSION_REFS}/v*`,
      ],
      { timeoutMs: 2 * 60_000 }
    )
    if (!versions) return { commit: await this.resolveCommit(this.branchRef) }

    const base = running && (await this.branchBase(running))
    // Without shared history there is no telling whether a version is older.
    if (running && !base) return undefined
    const newest = await this.newestVersionIn(this.branchRef, base)
    // A build that adds its own commits to a version is newer than that version.
    return newest?.commit === base && base !== running ? undefined : newest
  }

  /**
   * Finds the newest fetched version whose commit is part of `ref`.
   * @param {string} ref A branch or commit.
   * @param {string} [containing] Only counts versions that contain this commit.
   */
  async newestVersionIn(ref, containing) {
    const tags = await this.git([
      "for-each-ref",
      "--merged",
      ref,
      ...(containing ? ["--contains", containing] : []),
      // An annotated tag names its commit in the second hash; a plain one has only the first.
      "--format=%(refname:lstrip=3) %(objectname) %(*objectname)",
      VERSION_REFS,
    ])
    return newestVersion(
      tags
        .split("\n")
        .map((line) => line.trim().split(" "))
        .map(([tag, object, commit]) => ({ tag, commit: commit || object }))
    )
  }

  /**
   * Finds what to call a commit from the versions fetched last: its own
   * version, or the one it was built after. Only names depend on it, so a
   * repository that can't answer gives neither instead of failing.
   * @param {string} commit Any commit.
   * @returns {Promise<{version?: string, baseVersion?: string}>} At most one of the two.
   */
  async describe(commit) {
    const newest = await this.newestVersionIn(commit).catch(() => undefined)
    if (!newest) return {}
    return newest.commit === commit ? { version: newest.version } : { baseVersion: newest.version }
  }

  /**
   * Fetches and returns what a home without a release should install. Unlike
   * `fetchTarget` it always finds something. When no version is known to be new
   * enough for the study data, that is the branch's newest commit, which is
   * never older than what saved it.
   * @param {{newDatabase?: boolean, dataCommit?: string}} [options]
   *   `newDatabase` says there is no study data yet, so any version will do.
   *   `dataCommit` is the commit whose Blitz last used the database, when known.
   * @returns {Promise<ReleaseTarget>}
   * @throws When the network or repository is unavailable.
   */
  async fetchFirstTarget({ newDatabase = false, dataCommit } = {}) {
    const target = await this.fetchTarget(newDatabase ? undefined : dataCommit)
    if (target && (newDatabase || dataCommit)) return target
    if (!newDatabase && dataCommit && (await this.branchBase(dataCommit)) === dataCommit)
      return { commit: dataCommit }
    return { commit: await this.resolveCommit(this.branchRef) }
  }

  /** The fetched copy of the tracked branch in `repo.git`. */
  get branchRef() {
    return `refs/remotes/origin/${this.config.branch}`
  }

  /**
   * Finds the newest commit a commit shares with the tracked branch: itself
   * when it is on the branch, otherwise where it left the branch.
   * @param {string} commit Any commit.
   * @returns {Promise<string | undefined>} Nothing when they share no history or `repo.git` lacks the commit.
   */
  async branchBase(commit) {
    try {
      return (await this.git(["merge-base", commit, this.branchRef])).trim() || undefined
    } catch {
      return undefined
    }
  }

  /**
   * Resolves any ref in the release repository to a commit.
   * @param {string} ref A branch, tag, or commit.
   */
  async resolveCommit(ref) {
    return (await this.git(["rev-parse", `${ref}^{commit}`])).trim()
  }

  /**
   * Reports whether a commit has the release runner, so serving it keeps updates working.
   * @param {string} commit The commit to inspect.
   */
  async canServe(commit) {
    try {
      await this.git(["cat-file", "-e", `${commit}:${RELEASE_MARKER}`])
      return true
    } catch {
      return false
    }
  }

  /**
   * Checks out, installs, and builds one commit into a fresh release directory.
   * Nothing that is running is changed. A failed attempt is removed, and its
   * log is kept.
   * @param {string} commit The commit to build.
   * @param {BuildEnvironment} buildEnvironment The Convex URLs inlined into the browser bundle.
   * @returns {Promise<ReleaseMetadata & {directory: string, logPath: string}>}
   * @throws {ReleaseBuildError} With the build log's path.
   */
  async build(commit, buildEnvironment) {
    await mkdir(this.paths.releases, { recursive: true })
    await mkdir(this.paths.logs, { recursive: true })
    const stamp = this.now().toISOString().replace(/[-:]/g, "").slice(0, 15)
    const id = `${commit.slice(0, 12)}-${stamp}`
    const directory = join(this.paths.releases, id)
    const logPath = join(this.paths.logs, `build-${id}.log`)
    let stage = "check out the commit"
    // `prune` must not delete a release while it is being built.
    this.building = directory
    try {
      await this.git(["worktree", "add", "--detach", directory, commit], {
        logPath,
      })
      stage = "link the shared settings"
      await this.linkSharedFiles(directory)
      stage = "install dependencies"
      const lockfileHash = await this.installDependencies(directory, logPath)
      stage = "build the app"
      await runNextBuild(
        this.run,
        directory,
        nextBuildEnvironment(this.environment, buildEnvironment, undefined),
        logPath
      )
      /** @type {ReleaseMetadata} */
      const metadata = {
        commit,
        id,
        builtAt: this.now().toISOString(),
        convexUrl: buildEnvironment.NEXT_PUBLIC_CONVEX_URL ?? "",
        convexSiteUrl: buildEnvironment.NEXT_PUBLIC_CONVEX_SITE_URL,
        lockfileHash: lockfileHash ?? "",
      }
      await writeFile(join(directory, RELEASE_METADATA), JSON.stringify(metadata, null, 2))
      return { ...metadata, directory, logPath }
    } catch (error) {
      await this.remove(directory)
      const reason = error instanceof Error ? error.message.split("\n")[0] : String(error)
      throw new ReleaseBuildError(`Could not ${stage}: ${reason}`, logPath)
    } finally {
      this.building = undefined
      await this.pruneLogs()
    }
  }

  /**
   * Links `.env.local` and the local Convex state from the shared checkout, so
   * every release talks to the same database. The `.convex` folder is created
   * first when missing, so Convex never keeps a database inside a release that
   * will later be deleted.
   *
   * Windows only lets administrators and developer mode create symbolic links,
   * so there `.convex` is a directory junction, which needs no privilege, and
   * `.env.local` is a hard link, so settings the learner edits in the checkout
   * reach the running release as they do elsewhere. A hard link only works on
   * one drive, and an editor that saves by replacing the file breaks it, so
   * a release on another drive gets a copy, and either way the next release
   * links the file again.
   * @param {string} directory The new release.
   * @param {NodeJS.Platform} [platform] The operating system, for tests.
   */
  async linkSharedFiles(directory, platform = process.platform) {
    const { sharedRoot } = this.config
    await mkdir(join(sharedRoot, ".convex"), { recursive: true })
    for (const name of SHARED_FILES) {
      const source = join(sharedRoot, name)
      if (!existsSync(source)) continue
      const target = join(directory, name)
      await rm(target, { recursive: true, force: true })
      if (platform !== "win32") await symlink(source, target)
      else if (name === ".convex") await symlink(source, target, "junction")
      else await link(source, target).catch(() => copyFile(source, target))
    }
  }

  /**
   * Installs dependencies. When a kept release has the same lockfile, its
   * `node_modules` is cloned copy-on-write where the file system allows (APFS,
   * Btrfs, XFS), which takes seconds and almost no disk, or copied; otherwise
   * `npm ci` runs.
   * @param {string} directory The new release.
   * @param {string} logPath The build log.
   * @returns {Promise<string | undefined>} The lockfile hash.
   */
  async installDependencies(directory, logPath) {
    const lockfileHash = await hashFile(join(directory, "package-lock.json"))
    for (const release of await this.listReleases()) {
      if (
        release.directory === directory ||
        release.lockfileHash !== lockfileHash ||
        !existsSync(join(release.directory, "node_modules"))
      )
        continue
      try {
        const source = join(release.directory, "node_modules")
        const target = join(directory, "node_modules")
        if (process.platform === "win32") {
          // Windows has no `cp`; npm's `.bin` shims there are plain files.
          await cp(source, target, { recursive: true, verbatimSymlinks: true })
          return lockfileHash
        }
        // macOS `cp -c` clones on APFS. GNU `cp --reflink=auto` clones on
        // Btrfs and XFS and copies elsewhere, which is still faster than npm.
        const cloneFlags = process.platform === "darwin" ? ["-cR"] : ["-R", "--reflink=auto"]
        await this.run("cp", [...cloneFlags, source, target], { logPath, timeoutMs: 5 * 60_000 })
        return lockfileHash
      } catch {
        // A failed clone falls back to a clean install below.
        await rm(join(directory, "node_modules"), { recursive: true, force: true })
      }
    }
    const install = ["npm", "ci", "--no-audit", "--no-fund"]
    // Windows has no `nice`, so there npm runs at normal priority.
    const [command, ...args] = process.platform === "win32" ? install : ["nice", "-n", "10", ...install]
    await this.run(
      command,
      args,
      {
        cwd: directory,
        env: this.environment,
        logPath,
        timeoutMs: 15 * 60_000,
        label: "npm ci",
      }
    )
    return lockfileHash
  }

  /**
   * Points `current` at a finished release with an atomic rename, so readers
   * never see a missing link. On Windows `current` is a directory junction,
   * which needs no privilege but cannot be renamed over another, so it is
   * replaced in two steps; a reader in between finds no release and waits for
   * the next launch, which reads it again.
   * @param {string} directory The release to serve.
   * @param {NodeJS.Platform} [platform] The operating system, for tests.
   */
  async activate(directory, platform = process.platform) {
    if (platform === "win32") {
      // Without `recursive`, `rm` removes the junction, never the release it points at.
      await rm(this.paths.current, { force: true })
      await symlink(directory, this.paths.current, "junction")
      return
    }
    const pending = `${this.paths.current}.${process.pid}.pending`
    await rm(pending, { force: true })
    await symlink(directory, pending)
    await rename(pending, this.paths.current)
  }

  /**
   * Lists finished releases, newest first.
   * @returns {Promise<Array<ReleaseMetadata & {directory: string}>>}
   */
  async listReleases() {
    let names = []
    try {
      names = await readdir(this.paths.releases)
    } catch {
      return []
    }
    const releases = []
    for (const name of names) {
      const release = await readRelease(join(this.paths.releases, name))
      if (release) releases.push(release)
    }
    return releases.sort((left, right) => right.builtAt.localeCompare(left.builtAt))
  }

  /**
   * Deletes all but the newest kept releases, plus unfinished directories left
   * by an interrupted build. The release being served and any directory in
   * `keep` always survive.
   * @param {string[]} [keep] Directories still in use, such as the previous release.
   */
  async prune(keep = []) {
    const current = await currentRelease(this.home)
    const protectedDirectories = new Set(
      [current?.directory, ...keep].filter(Boolean).map((path) => resolve(path))
    )
    const finished = await this.listReleases()
    for (const release of finished.slice(0, KEPT_RELEASES))
      protectedDirectories.add(resolve(release.directory))
    let names = []
    try {
      names = await readdir(this.paths.releases)
    } catch {
      return
    }
    for (const name of names) {
      const directory = resolve(this.paths.releases, name)
      if (protectedDirectories.has(directory)) continue
      if (this.building === directory) continue
      await this.remove(directory)
    }
  }

  /**
   * Removes one release worktree, falling back to deleting the folder.
   * @param {string} directory The release to remove.
   */
  async remove(directory) {
    // Unlink the shared database first, so no recursive delete below can
    // follow a link (or a Windows junction) into it. Without `recursive`,
    // `rm` removes a link and refuses a real folder.
    for (const name of SHARED_FILES)
      await rm(join(directory, name), { force: true }).catch(() => undefined)
    try {
      await this.git(["worktree", "remove", "--force", directory])
    } catch {
      // Not a registered worktree, or Git refused; delete the folder directly.
    }
    try {
      await lstat(directory)
      await rm(directory, { recursive: true, force: true })
    } catch {}
    await this.git(["worktree", "prune"]).catch(() => undefined)
  }

  /** Keeps only the newest build logs. */
  async pruneLogs() {
    let names = []
    try {
      names = (await readdir(this.paths.logs)).filter(
        (name) => name.startsWith("build-") && name.endsWith(".log")
      )
    } catch {
      return
    }
    // Names embed the build time after the commit, so sort on that part.
    const byTime = names.sort((left, right) =>
      right.slice(19).localeCompare(left.slice(19))
    )
    for (const name of byTime.slice(KEPT_BUILD_LOGS))
      await rm(join(this.paths.logs, name), { force: true })
  }

  /**
   * Pushes a release's Convex functions to the running local backend. The push
   * is atomic: if the schema does not match the stored data, nothing changes and
   * this throws, so the running release keeps working.
   * @param {string} directory The release whose `convex/` folder to push.
   * @param {string} convexUrl The running backend's loopback URL.
   * @param {string} [logPath] Where to append the output.
   */
  async pushConvexFunctions(directory, convexUrl, logPath) {
    const config = JSON.parse(
      await readFile(
        join(directory, ".convex", "local", "default", "config.json"),
        "utf8"
      )
    )
    if (typeof config?.adminKey !== "string")
      throw new Error("The local Convex deployment has no admin key.")
    await this.run(
      "node",
      [
        join("node_modules", "convex", "bin", "main.js"),
        "dev",
        "--once",
        "--typecheck",
        "disable",
        "--codegen",
        "disable",
        "--tail-logs",
        "disable",
        "--url",
        convexUrl,
        "--admin-key",
        config.adminKey,
      ],
      {
        cwd: directory,
        env: this.environment,
        logPath,
        timeoutMs: 5 * 60_000,
        label: "The Convex function push",
      }
    )
  }
}
