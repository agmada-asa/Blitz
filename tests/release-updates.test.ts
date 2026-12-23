/**
 * Verifies production releases and automatic updates: picking a version or
 * commit and building releases from a real temporary Git repository, the Beta
 * updates setting, the updater's switch-over order and failure
 * handling, and the supervisor's production mode, relocation, and database guard.
 */

import assert from "node:assert/strict"
import { type ChildProcess, execFileSync, spawn } from "node:child_process"
import { EventEmitter } from "node:events"
import { existsSync, lstatSync, readlinkSync, realpathSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import {
  AutoUpdater,
  isUpdaterProcess,
  releaseName,
  requestUpdate,
  RETRY_FAILED_MS,
  waitForCheck,
} from "../electron/auto-update.mjs"
import {
  currentRelease,
  newestVersion,
  readServerConfig,
  RELEASE_MARKER,
  ReleaseManager,
  runCommand,
  runNextBuild,
  updateSource,
} from "../electron/release-manager.mjs"
import {
  DatabaseInUseError,
  ServiceManager,
} from "../electron/service-manager.mjs"
import { readBetaUpdates, saveBetaUpdates } from "../lib/server/update-settings.ts"
import { processGroupExists, processStartTime } from "../scripts/process-groups.mjs"
import { publishableCommit } from "../scripts/release-tag.mjs"

/** Runs Git in a directory for fixture setup. */
function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim()
}

/** Commits files to the fixture's source repository and returns the commit. */
async function commit(source: string, files: Record<string, string>) {
  for (const [name, content] of Object.entries(files)) {
    await mkdir(join(source, name, ".."), { recursive: true })
    await writeFile(join(source, name), content)
  }
  git(source, "add", "-A")
  git(source, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "change")
  return git(source, "rev-parse", "HEAD")
}

/**
 * Creates a source repository, a bare release repository cloned from it, a
 * shared checkout with settings, and a release manager whose only fakes are
 * the slow steps: npm, `next build`, and the `node_modules` clone.
 * @param beta Whether every commit counts, or only tagged versions.
 */
async function releaseFixture(beta = true) {
  const root = await mkdtemp(join(tmpdir(), "blitz-releases-"))
  const source = join(root, "source")
  const shared = join(root, "shared")
  const home = join(root, "home")
  await mkdir(source)
  await mkdir(join(shared, ".convex", "local", "default"), { recursive: true })
  await writeFile(join(shared, ".env.local"), "CONVEX_DEPLOYMENT=local\n")
  git(source, "init", "-q", "-b", "main")
  const first = await commit(source, {
    [RELEASE_MARKER]: "// runner\n",
    "package-lock.json": "{}\n",
  })
  await mkdir(home)
  git(root, "clone", "-q", "--bare", source, join(home, "repo.git"))
  const calls: string[] = []
  const manager = new ReleaseManager({
    home,
    config: { repository: source, branch: "main", sharedRoot: shared, beta },
    run: async (command, args, options = {}) => {
      if (command === "git") return runCommand(command, args, options)
      calls.push([command, ...args].join(" "))
      // Stand-ins for npm ci and the node_modules clone.
      if (args.includes("ci") || command === "cp")
        await mkdir(join(options.cwd ?? args.at(-1) ?? "", "node_modules"), { recursive: true })
      return ""
    },
  })
  return { root, source, shared, home, first, manager, calls }
}

test("builds with nice on macOS and runs Node directly on Windows, which has no nice", async () => {
  const calls: string[] = []
  const run = async (command: string, args: string[]) => {
    calls.push([command, ...args].join(" "))
    return ""
  }
  await runNextBuild(run, "/checkout", process.env, undefined, "darwin")
  await runNextBuild(run, "C:\\checkout", process.env, undefined, "win32")
  assert.match(calls[0], /^nice -n 10 node .*next build$/)
  assert.match(calls[1], /^node .*next build$/)
})

test("the newest version is picked by number, and unfinished ones don't count", () => {
  const tags = ["v0.9.0", "v0.10.0", "v0.10.0-beta.1", "v1.0.0-rc.1", "v2", "version", "v0.2.11"]
  assert.deepEqual(newestVersion(tags.map((tag) => ({ tag, commit: `at ${tag}` }))), {
    commit: "at v0.10.0",
    version: "0.10.0",
  })
  assert.equal(newestVersion([{ tag: "v1.0.0-rc.1", commit: "a" }]), undefined)
})

test("without Beta updates, only a newer version on main is installed", async () => {
  const { root, source, first, manager } = await releaseFixture(false)
  try {
    git(source, "tag", "v0.1.0", first)
    const beta = await commit(source, { "README.md": "beta\n" })
    // A first install takes the version, not the newest commit.
    assert.deepEqual(await manager.fetchTarget(), { commit: first, version: "0.1.0" })
    // The version already running is named, and a commit after it waits.
    assert.deepEqual(await manager.fetchTarget(first), { commit: first, version: "0.1.0" })
    assert.equal(await manager.fetchTarget(beta), undefined)

    // Tags that aren't versions, or aren't on main, are not releases.
    git(source, "tag", "v0.2.0-beta.1", beta)
    git(source, "switch", "-qc", "side", first)
    git(source, "tag", "v9.0.0", await commit(source, { "side.md": "side\n" }))
    git(source, "switch", "-q", "main")
    assert.equal(await manager.fetchTarget(beta), undefined)

    // An annotated tag counts as the commit it names, and 0.10 is newer than 0.9.
    const nine = await commit(source, { "README.md": "nine\n" })
    git(source, "tag", "v0.9.0", nine)
    const ten = await commit(source, { "README.md": "ten\n" })
    git(source, "-c", "user.name=Test", "-c", "user.email=test@example.com", "tag", "-am", "Ten", "v0.10.0", ten)
    await commit(source, { "README.md": "after\n" })
    assert.deepEqual(await manager.fetchTarget(beta), { commit: ten, version: "0.10.0" })
    assert.deepEqual(await manager.fetchTarget(first), { commit: ten, version: "0.10.0" })

    // A version withdrawn before anyone installed it is forgotten.
    git(source, "tag", "-d", "v0.10.0")
    assert.deepEqual(await manager.fetchTarget(beta), { commit: nine, version: "0.9.0" })
    assert.equal(await manager.fetchTarget(ten), undefined, "but nobody who has it goes back")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a build from a branch waits for a version newer than where it left main", async () => {
  const { root, source, home, first, manager } = await releaseFixture(false)
  try {
    git(source, "tag", "v0.1.0", first)
    git(source, "switch", "-qc", "review")
    const review = await commit(source, { "review.md": "under review\n" })
    git(home, "--git-dir", "repo.git", "fetch", "-q", source, "review")
    git(source, "switch", "-q", "main")
    assert.equal(await manager.fetchTarget(review), undefined, "0.1.0 is older than the branch")

    const next = await commit(source, { "README.md": "next\n" })
    git(source, "tag", "v0.2.0", next)
    assert.deepEqual(await manager.fetchTarget(review), { commit: next, version: "0.2.0" })
    assert.equal(await manager.fetchTarget("f".repeat(40)), undefined, "an unknown commit can't be compared")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a tagged side commit that lacks what is running is not installed", async () => {
  const { root, source, first, manager } = await releaseFixture(false)
  try {
    const running = await commit(source, { "README.md": "newer than the fix's base\n" })
    // A fix released from an older commit, then merged into main.
    git(source, "switch", "-qc", "fix", first)
    git(source, "tag", "v0.1.1", await commit(source, { "fix.md": "fix\n" }))
    git(source, "switch", "-q", "main")
    git(source, "-c", "user.name=Test", "-c", "user.email=test@example.com", "merge", "-q", "--no-edit", "fix")
    assert.equal(await manager.fetchTarget(running), undefined)
    assert.equal((await manager.fetchTarget(first))?.version, "0.1.1")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("Beta updates and other branches take every commit", async () => {
  const { root, source, first, manager } = await releaseFixture()
  try {
    git(source, "tag", "v0.1.0", first)
    const newest = await commit(source, { "README.md": "newest\n" })
    assert.deepEqual(await manager.fetchTarget(first), { commit: newest })

    git(source, "branch", "next", first)
    manager.config = { ...manager.config, beta: false, branch: "next" }
    assert.deepEqual(await manager.fetchTarget(newest), { commit: first })

    assert.equal(updateSource({ branch: "main" }), "each new version")
    assert.equal(updateSource({ branch: "main", beta: true }), "every change on main (Beta updates is on)")
    assert.equal(updateSource({ branch: "next" }), "every change on next")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a commit without a tag is named by the version it follows", async () => {
  const { root, source, first, manager } = await releaseFixture()
  try {
    await manager.fetchTarget()
    assert.deepEqual(await manager.describe(first), {}, "no versions yet")
    git(source, "tag", "v0.1.0", first)
    const beta = await commit(source, { "README.md": "beta\n" })
    await manager.fetchTarget(first)
    assert.deepEqual(await manager.describe(first), { version: "0.1.0" })
    assert.deepEqual(await manager.describe(beta), { baseVersion: "0.1.0" })
    assert.equal(releaseName({ commit: beta, baseVersion: "0.1.0" }), `0.1.0 beta ${beta.slice(0, 7)}`)

    // A newer version's tag doesn't rename a commit from before it.
    const next = await commit(source, { "README.md": "next\n" })
    git(source, "tag", "v0.2.0", next)
    await manager.fetchTarget(beta)
    assert.deepEqual(await manager.describe(beta), { baseVersion: "0.1.0" })
    assert.deepEqual(await manager.describe("f".repeat(40)), {}, "an unknown commit has no name")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a first install always finds something no older than the study data", async () => {
  const { root, source, first, manager } = await releaseFixture(false)
  try {
    const second = await commit(source, { "README.md": "second\n" })
    assert.deepEqual(await manager.fetchFirstTarget({ newDatabase: true }), { commit: second }, "no versions yet")
    git(source, "tag", "v0.1.0", first)
    assert.equal((await manager.fetchFirstTarget({ newDatabase: true })).version, "0.1.0")
    assert.equal((await manager.fetchFirstTarget({ dataCommit: first })).version, "0.1.0")
    const third = await commit(source, { "README.md": "third\n" })
    assert.deepEqual(await manager.fetchFirstTarget({ dataCommit: second }), { commit: second })
    // Not knowing what saved the data, only the newest commit is sure to read it.
    assert.deepEqual(await manager.fetchFirstTarget(), { commit: third })
    assert.deepEqual(await manager.fetchFirstTarget({ dataCommit: "f".repeat(40) }), { commit: third })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("builds a release from the tracked branch with the shared settings linked", async () => {
  const { root, source, shared, home, first, manager, calls } = await releaseFixture()
  try {
    assert.deepEqual(await manager.fetchTarget(), { commit: first })
    assert.equal(await manager.canServe(first), true)
    const built = await manager.build(first, { NEXT_PUBLIC_CONVEX_URL: "http://127.0.0.1:4100" })
    assert.equal(readlinkSync(join(built.directory, ".env.local")), join(shared, ".env.local"))
    assert.equal(readlinkSync(join(built.directory, ".convex")), join(shared, ".convex"))
    assert.ok(calls.some((call) => call.startsWith("nice -n 10 npm ci")))
    assert.ok(calls.some((call) => call.endsWith("next build")))
    await manager.activate(built.directory)
    const current = await currentRelease(home)
    assert.equal(current?.commit, first)
    assert.equal(current?.convexUrl, "http://127.0.0.1:4100")

    // A later commit with the same lockfile clones the dependencies instead of installing.
    const second = await commit(source, { "README.md": "next\n" })
    assert.deepEqual(await manager.fetchTarget(first), { commit: second })
    calls.length = 0
    await manager.build(second, { NEXT_PUBLIC_CONVEX_URL: "http://127.0.0.1:4100" })
    assert.ok(calls.some((call) => call.startsWith("cp -cR")))
    assert.ok(!calls.some((call) => call.includes("npm ci")))

    // A commit without the runner could not update itself, so it is not served.
    git(source, "rm", "-q", RELEASE_MARKER)
    git(source, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "drop")
    const dropped = await manager.fetchTarget(second)
    assert.ok(dropped)
    assert.equal(await manager.canServe(dropped.commit), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a failed build is removed and keeps its log", async () => {
  const { root, first, manager } = await releaseFixture()
  try {
    const failing = new ReleaseManager({
      home: manager.home,
      config: manager.config,
      run: async (command, args, options = {}) => {
        if (command === "git") return runCommand(command, args, options)
        if (args.at(-1) === "build") throw new Error("next build exited with 1:\nType error")
        await mkdir(join(options.cwd ?? "", "node_modules"), { recursive: true })
        return ""
      },
    })
    await failing.fetchTarget()
    await assert.rejects(
      failing.build(first, { NEXT_PUBLIC_CONVEX_URL: "http://127.0.0.1:4100" }),
      (error: Error & { logPath?: string }) =>
        error.message === "Could not build the app: next build exited with 1:" &&
        Boolean(error.logPath && existsSync(error.logPath))
    )
    assert.deepEqual(await failing.listReleases(), [])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a failed command names its first error, not the warnings after it", async () => {
  await assert.rejects(
    runCommand(
      "sh",
      ["-c", 'echo "compiling"; echo "x.ts(1,1): error TS2322: bad" >&2; echo "warning: later"; exit 2'],
      { label: "next build" }
    ),
    (error: Error) =>
      error.message.split("\n")[0] ===
      "next build exited with 2: x.ts(1,1): error TS2322: bad"
  )
  // Git explains a failed fetch on a `fatal:` line.
  await assert.rejects(
    runCommand("sh", ["-c", "echo \"fatal: unable to access 'https://example.com/'\" >&2; exit 128"], {
      label: "git fetch",
    }),
    (error: Error) =>
      error.message.split("\n")[0] ===
      "git fetch exited with 128: fatal: unable to access 'https://example.com/'"
  )
})

test("pruning keeps the served release and the newest builds", async () => {
  const { root, source, home, first, manager } = await releaseFixture()
  try {
    await manager.fetchTarget()
    const served = await manager.build(first, { NEXT_PUBLIC_CONVEX_URL: "u" })
    await manager.activate(served.directory)
    for (let index = 0; index < 4; index += 1) {
      const next = await commit(source, { [`file-${index}`]: String(index) })
      await manager.fetchTarget()
      await manager.build(next, { NEXT_PUBLIC_CONVEX_URL: "u" })
    }
    await manager.prune()
    const kept = await manager.listReleases()
    assert.equal(kept.length, 4)
    assert.ok(kept.some((release) => release.directory === served.directory))
    assert.equal((await currentRelease(home))?.directory, served.directory)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("removing a release never deletes the shared database it links to", async () => {
  const { root, shared, first, manager } = await releaseFixture()
  try {
    await manager.fetchTarget()
    const built = await manager.build(first, { NEXT_PUBLIC_CONVEX_URL: "u" })
    const data = join(shared, ".convex", "local", "default", "convex_local_backend.sqlite3")
    await writeFile(data, "learner data")
    await manager.remove(built.directory)
    assert.equal(existsSync(built.directory), false)
    assert.equal(await readFile(data, "utf8"), "learner data")
    assert.equal(await readFile(join(shared, ".env.local"), "utf8"), "CONVEX_DEPLOYMENT=local\n")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("on Windows a release copies the settings, links the database, and swaps current in place", async () => {
  const { root, shared, home, manager } = await releaseFixture()
  try {
    const release = join(root, "release")
    await mkdir(release)
    await manager.linkSharedFiles(release, "win32")
    // Windows can't make a file symlink without privilege, so the settings are
    // hard linked: an edit in the checkout still reaches the release.
    assert.equal(lstatSync(join(release, ".env.local")).isSymbolicLink(), false)
    assert.equal(await readFile(join(release, ".env.local"), "utf8"), "CONVEX_DEPLOYMENT=local\n")
    await writeFile(join(shared, ".env.local"), "CONVEX_DEPLOYMENT=local\nBLITZ_PORT=3100\n")
    assert.equal(await readFile(join(release, ".env.local"), "utf8"), "CONVEX_DEPLOYMENT=local\nBLITZ_PORT=3100\n")
    // A junction there; this test's platform makes it a symbolic link.
    assert.equal(realpathSync(join(release, ".convex")), realpathSync(join(shared, ".convex")))

    const other = join(root, "other")
    await mkdir(other)
    await manager.activate(release, "win32")
    await manager.activate(other, "win32")
    assert.equal(realpathSync(join(home, "current")), realpathSync(other))
    assert.equal(existsSync(release), true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

/** An updater wired to recording fakes; each step can be made to fail. */
function updaterFixture(home: string, overrides: Record<string, unknown> = {}) {
  const steps: string[] = []
  const current = { commit: "a".repeat(40), id: "a", builtAt: "t0", directory: "/releases/a" }
  const releases = {
    config: { branch: "main", beta: true },
    fetchTarget: async (): Promise<unknown> => ({ commit: "b".repeat(40) }),
    canServe: async () => true,
    describe: async (): Promise<unknown> => ({}),
    build: async (target: string) => {
      steps.push("build")
      return { commit: target, id: "b", builtAt: "t1", directory: "/releases/b", logPath: "/logs/b" }
    },
    pushConvexFunctions: async (directory: string) => {
      steps.push(`push ${directory}`)
    },
    activate: async (directory: string) => {
      steps.push(`activate ${directory}`)
    },
    remove: async (directory: string) => {
      steps.push(`remove ${directory}`)
    },
    prune: async () => {
      steps.push("prune")
    },
    ...overrides,
  }
  const services: Record<string, unknown> & { cwd: string } = {
    port: 4007,
    cwd: current.directory,
    environment: { BLITZ_CONVEX_URL: "http://127.0.0.1:4100" },
    prepareEnvironment: async () => ({
      NEXT_PUBLIC_CONVEX_URL: "http://127.0.0.1:4100",
      NEXT_PUBLIC_CONVEX_SITE_URL: "http://127.0.0.1:4101",
    }),
    probe: async (directory: string) => {
      steps.push(`probe ${directory}`)
    },
    relocate: async (directory: string) => {
      steps.push(`relocate ${directory}`)
      services.cwd = directory
    },
    ...((overrides.services as object) ?? {}),
  }
  let busyChecks = Number(overrides.busyChecks ?? 0)
  const updater = new AutoUpdater({
    releases: releases as never,
    services: services as never,
    home,
    host: "server",
    idlePollMs: 1,
    log: () => undefined,
    fetchImpl: (async () => {
      steps.push("idle?")
      return { json: async () => ({ activeChatRuns: busyChecks-- > 0 ? 1 : 0 }) }
    }) as never,
  })
  updater.recordRelease(current)
  return { updater, steps, services }
}

/** Reads the state the updater wrote. */
async function readState(home: string) {
  return JSON.parse(await readFile(join(home, "run", "state.json"), "utf8"))
}

test("a push that fails after the backend may have taken it restores the old functions", async () => {
  const home = await mkdtemp(join(tmpdir(), "blitz-update-"))
  try {
    const { updater, steps } = updaterFixture(home, {
      pushConvexFunctions: async (directory: string) => {
        steps.push(`push ${directory}`)
        if (directory === "/releases/b") throw new Error("The Convex function push was stopped (SIGKILL).")
      },
    })
    const result = await updater.check()
    assert.equal(result.status, "failed")
    assert.deepEqual(steps.slice(-3), ["push /releases/b", "push /releases/a", "remove /releases/b"])
    assert.equal((await readState(home)).release.commit, "a".repeat(40))
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test("when the old functions cannot be pushed back, the old release restarts to push them", async () => {
  const home = await mkdtemp(join(tmpdir(), "blitz-update-"))
  try {
    const { updater, steps, services } = updaterFixture(home, {
      pushConvexFunctions: async (directory: string) => {
        steps.push(`push ${directory}`)
        throw new Error("timed out")
      },
    })
    assert.equal((await updater.check()).status, "failed")
    assert.deepEqual(steps.slice(-4), [
      "push /releases/b",
      "push /releases/a",
      "relocate /releases/a",
      "remove /releases/b",
    ])
    assert.equal(services.cwd, "/releases/a")
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test("a failed activation moves the services back, so what runs matches what is recorded", async () => {
  const home = await mkdtemp(join(tmpdir(), "blitz-update-"))
  try {
    const { updater, steps, services } = updaterFixture(home, {
      activate: async () => {
        throw new Error("EACCES: permission denied, rename")
      },
    })
    const result = await updater.check()
    assert.equal(result.status, "failed")
    assert.match(result.message, /still running aaaaaaa/)
    assert.deepEqual(steps.slice(-3), ["relocate /releases/b", "relocate /releases/a", "remove /releases/b"])
    assert.equal(services.cwd, "/releases/a")
    assert.equal((await readState(home)).release.commit, "a".repeat(40))
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test("when the old release will not start again, the new one is kept and recorded", async () => {
  const home = await mkdtemp(join(tmpdir(), "blitz-update-"))
  try {
    const fixture = updaterFixture(home, {
      activate: async () => {
        throw new Error("EACCES: permission denied, rename")
      },
      services: {
        relocate: async (directory: string) => {
          fixture.steps.push(`relocate ${directory}`)
          // Going back fails, and the supervisor starts the new release again.
          if (directory === "/releases/a") throw new Error("Blitz did not become healthy: timeout")
          fixture.services.cwd = directory
        },
      },
    })
    const result = await fixture.updater.check()
    assert.equal(result.status, "failed")
    assert.equal(fixture.services.cwd, "/releases/b")
    assert.ok(!fixture.steps.includes("remove /releases/b"))
    assert.equal((await readState(home)).release.commit, "b".repeat(40))
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test("a rebuild asked for during a check runs after it and gets its own answer", async () => {
  const home = await mkdtemp(join(tmpdir(), "blitz-update-"))
  try {
    const fetches: Array<() => void> = []
    const { updater, steps } = updaterFixture(home, {
      fetchTarget: () =>
        new Promise((resolve) => {
          fetches.push(() => resolve({ commit: "a".repeat(40) }))
        }),
    })
    /** Answers the next fetch once the updater has asked, however slow the machine is. */
    const answerFetch = async () => {
      while (!fetches.length) await new Promise((resolve) => setTimeout(resolve, 5))
      fetches.shift()!()
    }
    const scheduled = updater.check({ reason: "scheduled" })
    const rebuild = updater.check({ rebuild: true, reason: "manual", requestId: "r1" })
    const plain = updater.check({ reason: "manual", requestId: "r2" })
    assert.notEqual(scheduled, rebuild)
    assert.equal(rebuild, plain, "a check asked for while a rebuild waits joins the rebuild")
    await answerFetch()
    assert.equal((await scheduled).status, "up-to-date")
    await answerFetch()
    assert.equal((await rebuild).status, "updated")
    assert.equal(steps[0], "build")
    const answers = (await readState(home)).answers
    assert.equal(answers.r1.status, "updated")
    assert.equal(answers.r2.status, "updated")
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

/** Skips tests of POSIX process groups and signals, which the supervisor does not use on Windows. */
const posixOnly = process.platform === "win32" && "POSIX process groups and signals are not used on Windows"

/** Skips tests of the background server, which runs on macOS and Linux only. */
const backgroundServerOnly = process.platform === "win32" && "The background server and its SIGUSR2 requests run on macOS and Linux only"

test("requests sent while the server starts wait for it instead of ending it", { skip: backgroundServerOnly }, async () => {
  const home = await mkdtemp(join(tmpdir(), "blitz-update-"))
  const listeners = process.listeners("SIGUSR2")
  // The test runner writes a diagnostic report on SIGUSR2; Blitz's server does not.
  const reportOnSignal = process.report.reportOnSignal
  process.report.reportOnSignal = false
  try {
    const { updater, steps } = updaterFixture(home)
    // As the launcher does: listen before the state names this process.
    updater.listenForRequests()
    await updater.writeState()
    const rebuildId = await requestUpdate(home, "rebuild")
    const checkId = await requestUpdate(home, "check")
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.deepEqual(steps, [], "nothing runs before start")
    assert.equal(updater.waitingRequests.length, 2)

    updater.start()
    const [rebuilt, checked] = await Promise.all([
      waitForCheck(home, rebuildId, { pollMs: 5, timeoutMs: 5_000 }),
      waitForCheck(home, checkId, { pollMs: 5, timeoutMs: 5_000 }),
    ])
    updater.stop()
    assert.equal(rebuilt.status, "updated")
    assert.ok(["updated", "up-to-date"].includes(checked.status))
  } finally {
    process.report.reportOnSignal = reportOnSignal
    for (const listener of process.listeners("SIGUSR2"))
      if (!listeners.includes(listener)) process.off("SIGUSR2", listener)
    await rm(home, { recursive: true, force: true })
  }
})

test("a request to a process that only reused the server's ID is refused", async () => {
  const home = await mkdtemp(join(tmpdir(), "blitz-update-"))
  try {
    await mkdir(join(home, "run"), { recursive: true })
    await writeFile(
      join(home, "run", "state.json"),
      JSON.stringify({ pid: process.pid, processStartedAt: "Thu Jan  1 00:00:00 1970" })
    )
    await assert.rejects(requestUpdate(home, "check"), /not running/)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test("a check brings back an updater whose start time reads differently in a new time zone", { skip: backgroundServerOnly }, async () => {
  const home = await mkdtemp(join(tmpdir(), "blitz-update-"))
  const timeZone = process.env.TZ
  try {
    process.env.TZ = "Asia/Tokyo"
    const { updater } = updaterFixture(home, { fetchTarget: async () => ({ commit: "a".repeat(40) }) })
    await updater.writeState()
    assert.equal(isUpdaterProcess(await readState(home)), true)
    process.env.TZ = "America/Lima"
    assert.equal(isUpdaterProcess(await readState(home)), false)
    await updater.check()
    assert.equal(isUpdaterProcess(await readState(home)), true)
  } finally {
    if (timeZone === undefined) delete process.env.TZ
    else process.env.TZ = timeZone
    await rm(home, { recursive: true, force: true })
  }
})

test("an update builds, tries, waits for replies, pushes, then switches", async () => {
  const home = await mkdtemp(join(tmpdir(), "blitz-update-"))
  try {
    const { updater, steps } = updaterFixture(home, { busyChecks: 2 })
    const result = await updater.check({ reason: "manual" })
    assert.equal(result.status, "updated")
    assert.deepEqual(steps, [
      "build",
      "probe /releases/b",
      "idle?",
      "idle?",
      "idle?",
      "push /releases/b",
      "relocate /releases/b",
      "activate /releases/b",
      "prune",
    ])
    const state = JSON.parse(await readFile(join(home, "run", "state.json"), "utf8"))
    assert.equal(state.release.commit, "b".repeat(40))
    assert.equal(state.failure, null)
    assert.equal(state.lastCheck.status, "updated")
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test("a failed switch restores the old functions and is retried once a day, or when asked", async () => {
  const home = await mkdtemp(join(tmpdir(), "blitz-update-"))
  try {
    const { updater, steps } = updaterFixture(home, {
      services: {
        relocate: async () => {
          throw new Error("Blitz did not become healthy: timeout")
        },
      },
    })
    const failed = await updater.check({ reason: "scheduled" })
    assert.equal(failed.status, "failed")
    assert.equal(failed.logPath, "/logs/b")
    assert.match(failed.message, /still running aaaaaaa/)
    assert.ok(steps.includes("push /releases/a"))
    assert.ok(steps.includes("remove /releases/b"))
    assert.ok(!steps.some((step) => step.startsWith("activate")))

    steps.length = 0
    const repeated = await updater.check({ reason: "scheduled" })
    assert.equal(repeated.status, "failed")
    assert.deepEqual(steps, [])

    await updater.check({ rebuild: true, reason: "manual" })
    assert.equal(steps[0], "build")

    // The next version can be weeks away, so this one is tried again a day later.
    steps.length = 0
    assert.ok(updater.state.failure)
    updater.state.failure.at = new Date(Date.now() - RETRY_FAILED_MS).toISOString()
    await updater.check({ reason: "scheduled" })
    assert.equal(steps[0], "build")
    steps.length = 0
    await updater.check({ reason: "scheduled" })
    assert.deepEqual(steps, [], "and then left alone for another day")
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test("a build failure leaves the running release alone", async () => {
  const home = await mkdtemp(join(tmpdir(), "blitz-update-"))
  try {
    const { updater, steps } = updaterFixture(home, {
      build: async () => {
        throw Object.assign(new Error("Could not build the app: next build exited with 1"), {
          logPath: "/logs/b",
        })
      },
    })
    const result = await updater.check()
    assert.equal(result.status, "failed")
    assert.match(result.message, /could not build bbbbbbb/)
    assert.deepEqual(steps, [])
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test("stays on the current release when it is newest or the branch lacks the runner", async () => {
  const home = await mkdtemp(join(tmpdir(), "blitz-update-"))
  try {
    const upToDate = updaterFixture(home, { fetchTarget: async () => ({ commit: "a".repeat(40) }) })
    assert.equal((await upToDate.updater.check()).status, "up-to-date")
    const old = updaterFixture(home, { canServe: async () => false })
    const skipped = await old.updater.check()
    assert.equal(skipped.status, "skipped")
    assert.deepEqual(old.steps, [])
    const offline = updaterFixture(home, {
      fetchTarget: async () => {
        throw new Error("Could not resolve host")
      },
    })
    assert.equal((await offline.updater.check()).status, "offline")
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test("messages name versions, and no newer version means up to date", async () => {
  const home = await mkdtemp(join(tmpdir(), "blitz-update-"))
  try {
    const waiting = updaterFixture(home, { fetchTarget: async () => undefined })
    const waited = await waiting.updater.check()
    assert.equal(waited.status, "up-to-date")
    assert.equal(waited.message, "Blitz is up to date (aaaaaaa).")
    assert.deepEqual(waiting.steps, [])
    // "Rebuild now" still rebuilds what is running.
    assert.equal((await waiting.updater.check({ rebuild: true })).commit, "a".repeat(40))
    assert.equal(waiting.steps[0], "build")

    let version = "0.2.0"
    const versions = updaterFixture(home, {
      fetchTarget: async () => ({ commit: (version === "0.2.0" ? "a" : "b").repeat(40), version }),
    })
    assert.equal((await versions.updater.check()).message, "Blitz is up to date (0.2.0).")
    assert.equal((await readState(home)).release.version, "0.2.0")
    version = "0.3.0"
    assert.equal((await versions.updater.check()).message, "Blitz updated to 0.3.0.")
    assert.equal((await readState(home)).release.version, "0.3.0")

    // Beta updates: each step and the outcome say what is being installed.
    const phases: unknown[] = []
    const beta = updaterFixture(home, {
      describe: async () => ({ baseVersion: "0.3.0" }),
      services: { probe: async () => phases.push((await readState(home)).phase.targetName) },
    })
    const updated = await beta.updater.check()
    assert.equal(updated.message, "Blitz updated to 0.3.0 beta bbbbbbb.")
    assert.equal(updated.targetName, "0.3.0 beta bbbbbbb")
    assert.deepEqual(phases, ["0.3.0 beta bbbbbbb"])
    assert.equal((await readState(home)).release.baseVersion, "0.3.0")
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test("a changed setting is checked after the check under way, which has already read the old one", async () => {
  const home = await mkdtemp(join(tmpdir(), "blitz-update-"))
  try {
    const config = { repository: "r", branch: "main", sharedRoot: "/shared" }
    await writeFile(join(home, "config.json"), JSON.stringify({ ...config, beta: false }))
    const read: unknown[] = []
    let release = () => undefined as unknown
    const { updater } = updaterFixture(home, {
      fetchTarget: async () => {
        read.push(updater.releases.config.beta)
        if (read.length === 1) await new Promise<unknown>((resolve) => (release = () => resolve(undefined)))
        return undefined
      },
    })
    const scheduled = updater.check({ reason: "scheduled" })
    while (read.length === 0) await new Promise((resolve) => setTimeout(resolve, 1))
    await writeFile(join(home, "config.json"), JSON.stringify({ ...config, beta: true }))
    const changed = updater.check({ settingsChanged: true })
    assert.equal(updater.check({ settingsChanged: true }), changed, "two changes share the check that hasn't started")
    release()
    await Promise.all([scheduled, changed])
    assert.deepEqual(read, [false, true])
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test("a launch that fails keeps knowing which release last used the study data", async () => {
  const home = await mkdtemp(join(tmpdir(), "blitz-update-"))
  try {
    const last = { commit: "c".repeat(40), id: "c", builtAt: "t", directory: "/releases/c" }
    await mkdir(join(home, "run"), { recursive: true })
    await writeFile(join(home, "run", "state.json"), JSON.stringify({ release: last }))
    // `current` is gone, so each launch has to pick something to build.
    for (const launch of ["first launch", "launch after it failed"]) {
      const asked: unknown[] = []
      const { updater } = updaterFixture(home, {
        fetchFirstTarget: async (options: unknown) => {
          asked.push(options)
          return { commit: last.commit }
        },
        build: async () => {
          throw new Error("Could not install dependencies: offline")
        },
      })
      // A new process starts without a recorded release.
      updater.state.release = undefined
      await assert.rejects(updater.prepare(), /offline/)
      await updater.writeState()
      assert.deepEqual(asked, [{ dataCommit: last.commit }], launch)
    }
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test("a version is only published from a clean commit on main that its tag names", async () => {
  const { root, source, first } = await releaseFixture()
  try {
    const checkout = join(root, "checkout")
    git(root, "clone", "-q", source, checkout)
    assert.equal(publishableCommit(checkout, "v0.1.0"), first)
    await writeFile(join(checkout, "notes.txt"), "not committed\n")
    assert.throws(() => publishableCommit(checkout, "v0.1.0"), /uncommitted changes/)
    const ahead = await commit(checkout, { "notes.txt": "committed\n" })
    assert.throws(() => publishableCommit(checkout, "v0.1.0"), /isn't on main on GitHub/)

    git(source, "fetch", "-q", checkout, "HEAD")
    git(source, "merge", "-q", "--ff-only", ahead)
    assert.equal(publishableCommit(checkout, "v0.1.0"), ahead)
    // The other processor's build of a version adds to its release, annotated tag or not.
    git(source, "tag", "v0.1.0", first)
    assert.throws(() => publishableCommit(checkout, "v0.1.0"), /already names/)
    git(source, "-c", "user.name=Test", "-c", "user.email=test@example.com", "tag", "-am", "Two", "v0.2.0", ahead)
    assert.equal(publishableCommit(checkout, "v0.2.0"), ahead)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("turning Beta updates off during a beta build drops it, but a version still installs", async () => {
  const home = await mkdtemp(join(tmpdir(), "blitz-update-"))
  const config = { repository: "r", branch: "main", sharedRoot: "/shared" }
  try {
    for (const [version, status] of [[undefined, "skipped"], ["0.3.0", "updated"]] as const) {
      await writeFile(join(home, "config.json"), JSON.stringify({ ...config, beta: true }))
      const { updater, steps } = updaterFixture(home, {
        fetchTarget: async () => ({ commit: "b".repeat(40), version }),
        services: {
          // The learner turns it off while the new build is being tried.
          probe: () => writeFile(join(home, "config.json"), JSON.stringify({ ...config, beta: false })),
        },
      })
      const result = await updater.check()
      assert.equal(result.status, status)
      if (status === "skipped") {
        assert.match(result.message, /staying on aaaaaaa until the next version/)
        assert.equal(steps.at(-1), "remove /releases/b")
        assert.ok(!steps.some((step) => step.startsWith("push")))
        assert.equal((await readState(home)).failure, null)
      }
    }
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test("the Beta updates setting is kept with the home and only offered where it applies", async () => {
  const home = await mkdtemp(join(tmpdir(), "blitz-update-"))
  try {
    const directory = join(home, "releases", "a")
    await mkdir(directory, { recursive: true })
    const config = { repository: "r", branch: "main", sharedRoot: "/shared" }
    const asked: string[] = []
    const options = {
      directory,
      home,
      checkNow: async (target: string) => {
        asked.push(target)
        throw new Error("The Blitz server is not running")
      },
    }
    await writeFile(join(home, "config.json"), JSON.stringify(config))
    // A checkout has no release metadata, so it doesn't update itself.
    assert.equal(await readBetaUpdates(options), undefined)
    assert.equal(await saveBetaUpdates(true, options), false)

    await writeFile(join(directory, ".blitz-release.json"), JSON.stringify({ commit: "a".repeat(40) }))
    assert.equal(await readBetaUpdates(options), false)
    assert.equal(await saveBetaUpdates(true, options), true)
    assert.equal(await readBetaUpdates(options), true)
    assert.deepEqual(await readServerConfig(home), { ...config, beta: true })
    assert.deepEqual(asked, [home])
    assert.equal(await saveBetaUpdates(false, options), true)
    assert.equal(await readBetaUpdates(options), false)
    assert.equal(asked.length, 1, "turning it off has nothing to install")

    // A home that follows another branch already takes every change there.
    await writeFile(join(home, "config.json"), JSON.stringify({ ...config, branch: "next" }))
    assert.equal(await readBetaUpdates(options), undefined)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

/** Child-process double for supervisor tests. */
type FakeChild = EventEmitter & { pid: number; command: string; args: string[]; cwd: string }

/** A production supervisor wired to fake processes. */
function productionHarness(cwd: string, options: Record<string, unknown> = {}) {
  const children: FakeChild[] = []
  const byPid = new Map<number, FakeChild>()
  const manager = new ServiceManager({
    cwd,
    port: 43211,
    production: true,
    spawnProcess: (command: string, args: string[], spawnOptions: object) => {
      const child = new EventEmitter() as FakeChild
      child.pid = 1000 + children.length
      child.command = command
      child.args = args
      child.cwd = (spawnOptions as { cwd: string }).cwd
      child.once("exit", () => byPid.delete(child.pid))
      children.push(child)
      byPid.set(child.pid, child)
      return child
    },
    fetchImpl: async () => ({ ok: true, status: 200 }),
    healthIntervalMs: 1,
    shutdownGraceMs: 5,
    killProcess: (pid: number, signal?: string | number) => {
      // A group lives until its child exits; signal 0 only checks that.
      const child = byPid.get(Math.abs(pid))
      if (!child) throw Object.assign(new Error("No such process"), { code: "ESRCH" })
      if (signal !== 0) child.emit("exit", 0, null)
      return true
    },
    ...options,
  })
  return { manager, children }
}

test("stopping a service waits for its whole group, not just the first process", { skip: posixOnly }, async () => {
  const cwd = await mkdtemp(join(tmpdir(), "blitz-production-"))
  try {
    // The leader exits on SIGTERM, but a descendant keeps the group alive until SIGKILL.
    const survivors = new Set<number>()
    const signals: string[] = []
    const harness = productionHarness(cwd, {
      killProcess: (pid: number, signal?: string | number) => {
        const group = Math.abs(pid)
        const child = harness.children.find((candidate) => candidate.pid === group)
        if (!child || !survivors.has(group)) throw Object.assign(new Error("gone"), { code: "ESRCH" })
        if (signal === 0) return true
        signals.push(`${group} ${signal}`)
        child.emit("exit", 0, null)
        if (signal === "SIGKILL") survivors.delete(group)
        return true
      },
    })
    const { manager, children } = harness
    const spawn = manager.spawnProcess
    manager.spawnProcess = (command: string, args: string[], options: object) => {
      const child = spawn(command, args, options)
      survivors.add(child.pid as number)
      return child
    }
    await manager.start()
    await manager.stop()
    for (const child of children) {
      assert.ok(signals.includes(`${child.pid} SIGTERM`))
      assert.ok(signals.includes(`${child.pid} SIGKILL`), "the surviving group is killed")
    }
    assert.equal(survivors.size, 0)
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})

test("orphan cleanup stops recorded groups and spares a process that reused an ID", { skip: posixOnly }, async () => {
  const cwd = await mkdtemp(join(tmpdir(), "blitz-production-"))
  const sleepers: ChildProcess[] = []
  try {
    const start = () => {
      const child = spawn("sleep", ["30"], { detached: true, stdio: "ignore" })
      sleepers.push(child)
      return child.pid as number
    }
    const orphan = start()
    const stranger = start()
    const pidFile = join(cwd, "services.json")
    await writeFile(
      pidFile,
      JSON.stringify({
        next: { pid: orphan, startedAt: processStartTime(orphan) },
        // Recorded for an earlier process with the same ID.
        worker: { pid: stranger, startedAt: "Thu Jan  1 00:00:00 1970" },
      })
    )
    const manager = new ServiceManager({ cwd, production: true, pidFile, shutdownGraceMs: 500 })
    await manager.reapOrphans()
    assert.equal(processGroupExists(orphan), false)
    assert.equal(processGroupExists(stranger), true)
    assert.deepEqual(JSON.parse(await readFile(pidFile, "utf8")), {})

    // Builds and trial servers are recorded too, so the next launch can stop them.
    manager.trackGroup(stranger)
    assert.equal(JSON.parse(await readFile(pidFile, "utf8"))[`temporary:${stranger}`].pid, stranger)
    manager.untrackGroup(stranger)
    assert.deepEqual(JSON.parse(await readFile(pidFile, "utf8")), {})
  } finally {
    for (const child of sleepers) child.kill("SIGKILL")
    await rm(cwd, { recursive: true, force: true })
  }
})

test("release commands report their process groups while they run", async () => {
  const events: string[] = []
  await runCommand("true", [], {
    processes: {
      trackGroup: (pid: number) => events.push(`track ${pid}`),
      untrackGroup: (pid: number) => events.push(`untrack ${pid}`),
    },
  })
  assert.equal(events.length, 2)
  assert.equal(events[0].replace("track", "untrack"), events[1])
})

test("production mode runs next start and skips workers the release lacks", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "blitz-production-"))
  try {
    const { manager, children } = productionHarness(cwd)
    await manager.start()
    const [convex, next] = children
    assert.equal(convex.command, "node")
    assert.ok(convex.args.includes("--codegen") && convex.args.includes("--typecheck"))
    assert.deepEqual(next.args.slice(1, 2), ["start"])
    assert.equal(children.length, 2, "scripts/worker.ts is missing from the release")
    assert.equal(manager.environment?.BLITZ_NEXT_DIST_DIR, undefined)
    await manager.stop()

    await mkdir(join(cwd, "scripts"))
    await writeFile(join(cwd, "scripts", "worker.ts"), "")
    const withWorker = productionHarness(cwd)
    await withWorker.manager.start()
    assert.equal(withWorker.children.length, 3)
    await withWorker.manager.stop()
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})

test("relocating restarts every service from the new release without restart loops", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "blitz-production-"))
  try {
    const { manager, children } = productionHarness(cwd, { restartBaseDelayMs: 1 })
    await manager.start()
    await manager.relocate("/releases/new")
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(children.length, 4)
    assert.deepEqual(
      children.slice(2).map((child) => child.cwd),
      ["/releases/new", "/releases/new"]
    )
    assert.equal(manager.snapshot().next.restarts, 0)
    await manager.stop()
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})

test("relocating back when the new release does not answer", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "blitz-production-"))
  try {
    const broken = "/releases/broken"
    const harness = productionHarness(cwd, {
      healthTimeoutMs: 30,
      // Nothing answers while the supervisor serves the broken release.
      fetchImpl: async () => {
        if (harness.manager.cwd === broken) throw new Error("refused")
        return { ok: true, status: 200 }
      },
    })
    const { manager, children } = harness
    await manager.start()
    await assert.rejects(manager.relocate(broken), /did not become healthy/)
    assert.equal(manager.cwd, cwd)
    assert.equal(children.at(-1)?.cwd, cwd)
    await manager.stop()
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})

test("refuses to open a database another Blitz is serving", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "blitz-production-"))
  try {
    await mkdir(join(cwd, ".convex", "local", "default"), { recursive: true })
    await writeFile(
      join(cwd, ".convex", "local", "default", "config.json"),
      JSON.stringify({ ports: { cloud: 4300, site: 4301 }, deploymentName: "local-blitz" })
    )
    const answering = (name: string) => async () => ({
      ok: true,
      status: 200,
      text: async () => name,
    })
    const busy = productionHarness(cwd, { fetchImpl: answering("local-blitz") })
    await assert.rejects(busy.manager.prepareEnvironment(), DatabaseInUseError)
    const other = productionHarness(cwd, { fetchImpl: answering("someone-else") })
    const environment = await other.manager.prepareEnvironment()
    assert.equal(environment.BLITZ_CONVEX_URL, "http://127.0.0.1:4300")
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})
