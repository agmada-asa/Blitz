/**
 * Verifies what keeps a test host away from real study data, and that hosts
 * running at once don't share ports. Starting a host needs a database, so
 * `scripts/smoke-start.mjs` checks the sample module in CI instead.
 */

import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test, { type TestContext } from "node:test"
import {
  assertSafeCheckout,
  claimPorts,
  clearRemovedCheckout,
  dependenciesMatch,
  ensureDependencies,
  forgetDeletedCheckouts,
  hostEnvironment,
  hostPaths,
  slotPorts,
} from "../scripts/test-host/checkout.mjs"
import { takeLock } from "../scripts/test-host/lock.mjs"
import { samplePath } from "../scripts/test-host/sample-module.mjs"

/** Makes a temporary folder with a main checkout and a worktree in it, removed after the test. */
async function checkouts(context: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "blitz-test-host-")))
  context.after(() => rm(root, { recursive: true, force: true }))
  const main = join(root, "Blitz")
  const worktree = join(root, "Blitz-change")
  await mkdir(join(main, ".convex"), { recursive: true })
  await mkdir(worktree)
  await writeFile(join(worktree, ".git"), "gitdir: elsewhere\n")
  return { root, main, worktree, home: join(root, "hosts") }
}

/** Treats every port as free. */
const allFree = async () => true

test("refuses the main checkout, also through a link to it", async (context) => {
  const { root, main } = await checkouts(context)
  assert.throws(() => assertSafeCheckout(main, main), /main checkout/)
  await symlink(main, join(root, "link"))
  assert.throws(() => assertSafeCheckout(join(root, "link"), main), /main checkout/)
})

test("accepts a new worktree and one a test host made", async (context) => {
  const { main, worktree } = await checkouts(context)
  assertSafeCheckout(worktree, main)
  await mkdir(join(worktree, ".convex"))
  await writeFile(hostPaths(worktree).marker, "{}")
  await writeFile(join(worktree, ".env.local"), "CONVEX_DEPLOYMENT=anonymous:anonymous-Blitz # local\n")
  assertSafeCheckout(worktree, main)
})

test("refuses a database it did not make, and links to another checkout's", async (context) => {
  const { main, worktree } = await checkouts(context)
  await mkdir(join(worktree, ".convex"))
  assert.throws(() => assertSafeCheckout(worktree, main), /didn't make/)
  await rm(join(worktree, ".convex"), { recursive: true })
  await symlink(join(main, ".convex"), join(worktree, ".convex"))
  assert.throws(() => assertSafeCheckout(worktree, main), /links to another checkout/)
  await rm(join(worktree, ".convex"))
  await symlink(join(main, ".env.local"), join(worktree, ".env.local"))
  assert.throws(() => assertSafeCheckout(worktree, main), /links to another checkout/)
})

test("refuses settings for a cloud or self-hosted database", async (context) => {
  const { main, worktree } = await checkouts(context)
  for (const line of ["CONVEX_DEPLOYMENT=dev:happy-animal-1", 'CONVEX_DEPLOYMENT="prod:x"', "CONVEX_SELF_HOSTED_URL=http://10.0.0.1"]) {
    await writeFile(join(worktree, ".env.local"), `${line}\n`)
    assert.throws(() => assertSafeCheckout(worktree, main), /isn't a local test one/, line)
  }
})

test("drops inherited settings that point at another Blitz", () => {
  const paths = hostPaths("/work/Blitz-change", "/hosts")
  const environment = hostEnvironment(paths, slotPorts(4), {
    NODE_ENV: "test",
    PATH: "/bin",
    BLITZ_PORT: "3007",
    BLITZ_CONVEX_URL: "http://127.0.0.1:3212",
    NEXT_PUBLIC_CONVEX_URL: "http://127.0.0.1:3212",
    CONVEX_DEPLOYMENT: "prod:real",
    BLITZ_DESKTOP_SKIP_CONVEX: "1",
    BLITZ_DATA_DIR: "/real",
    BLITZ_CODEX_COMMAND: "/opt/codex",
  })
  // Setting speech up would replace the learner's own, unless the host was given a folder for it.
  assert.equal(environment.BLITZ_SPEECH_SETUP, "0")
  const moved = hostEnvironment(paths, slotPorts(4), { NODE_ENV: "test", BLITZ_KOKORO_DIR: "/my/speech" })
  assert.deepEqual([moved.BLITZ_KOKORO_DIR, moved.BLITZ_SPEECH_SETUP], ["/my/speech", "0"])
  const own = hostEnvironment(paths, slotPorts(4), {
    NODE_ENV: "test",
    BLITZ_KOKORO_DIR: "/my/speech",
    BLITZ_TEST_SPEECH_DIR: "/tmp/speech",
  })
  assert.deepEqual([own.BLITZ_KOKORO_DIR, own.BLITZ_SPEECH_SETUP], ["/tmp/speech", undefined])
  assert.equal(environment.PATH, "/bin")
  assert.equal(environment.BLITZ_CODEX_COMMAND, "/opt/codex")
  assert.equal(environment.BLITZ_DATA_DIR, paths.data)
  assert.equal(environment.BLITZ_CONVEX_CLOUD_PORT, "3608")
  for (const name of ["BLITZ_PORT", "BLITZ_CONVEX_URL", "NEXT_PUBLIC_CONVEX_URL", "CONVEX_DEPLOYMENT", "BLITZ_DESKTOP_SKIP_CONVEX"])
    assert.equal(environment[name], undefined, name)
})

test("no two slots share a port", () => {
  const ports = Array.from({ length: 100 }, (_, slot) => Object.values(slotPorts(slot))).flat()
  assert.equal(new Set(ports).size, ports.length)
})

test("gives hosts starting together different ports, and each its own again", async (context) => {
  const { home } = await checkouts(context)
  const names = Array.from({ length: 8 }, (_, index) => `/work/${index}`)
  const claimed = await Promise.all(names.map((name) => claimPorts(name, home, allFree)))
  assert.equal(new Set(claimed.map((ports) => ports.web)).size, names.length)
  assert.deepEqual(await claimPorts(names[3], home, allFree), claimed[3])
})

test("moves on from ports something else uses", async (context) => {
  const { home } = await checkouts(context)
  const first = slotPorts(0)
  assert.deepEqual(await claimPorts("/work/a", home, async (port) => port !== first.convexSite), slotPorts(1))
  // A held slot is given up once something else is on it.
  assert.deepEqual(await claimPorts("/work/a", home, async (port) => port !== slotPorts(1).web), slotPorts(0))
})

test("forgets a deleted worktree, but not one that exists or still runs", async (context) => {
  const { worktree, home } = await checkouts(context)
  const gone = "/nowhere/Blitz-gone"
  for (const checkout of [worktree, gone]) {
    await claimPorts(checkout, home, allFree)
    await mkdir(hostPaths(checkout, home).data, { recursive: true })
  }
  await forgetDeletedCheckouts(async () => false, home)
  assert.ok(existsSync(hostPaths(gone, home).root))
  /** The hosts whose leftover services were stopped before anything was deleted. */
  const cleared: string[] = []
  await forgetDeletedCheckouts(async (paths) => {
    assert.ok(existsSync(paths.root))
    cleared.push(paths.root)
    return true
  }, home)
  assert.deepEqual(cleared, [hostPaths(gone, home).root])
  assert.ok(!existsSync(hostPaths(gone, home).root))
  assert.ok(existsSync(hostPaths(worktree, home).root))
  assert.equal(await readFile(join(home, "ports", "0"), "utf8"), worktree)
  assert.ok(!existsSync(join(home, "ports", "1")))
})

test("clears up only its own build after a removed worktree", async (context) => {
  const { worktree } = await checkouts(context)
  await mkdir(join(worktree, ".next-test-host", "dev"), { recursive: true })
  assert.equal(await clearRemovedCheckout(worktree), false)
  assert.ok(existsSync(join(worktree, ".next-test-host")))
  await rm(join(worktree, ".git"))
  await writeFile(join(worktree, "notes.txt"), "mine")
  assert.equal(await clearRemovedCheckout(worktree), true)
  assert.deepEqual(await readdir(worktree), ["notes.txt"])
  await rm(join(worktree, "notes.txt"))
  await clearRemovedCheckout(worktree)
  assert.ok(!existsSync(worktree))
})

test("lets one command at a time hold a lock, and replaces a dead one", { skip: process.platform === "win32" }, async (context) => {
  const { home } = await checkouts(context)
  const path = join(home, "host.lock")
  /** Takes the lock many times at once and returns what the winners got. */
  const race = async () => (await Promise.all(Array.from({ length: 12 }, () => takeLock(path)))).filter((release) => release !== undefined)
  const first = await race()
  assert.equal(first.length, 1)
  assert.equal(await takeLock(path), undefined)
  await first[0]()
  // This process's ID with another start time is a process that has since died.
  await writeFile(path, JSON.stringify({ pid: process.pid, startedAt: "Thu Jan  1 00:00:00 1970", id: "dead" }))
  const second = await race()
  assert.equal(second.length, 1)
  // Releasing an old lock again leaves the new holder's alone.
  await first[0]()
  assert.ok(existsSync(path))
  await second[0]()
  assert.deepEqual(await readdir(home), [])
})

test("compares installed packages with the lockfile", () => {
  const wanted = { "": {}, "node_modules/a": { version: "1.0.0" }, "node_modules/b": { version: "2.0.0", optional: true } }
  assert.ok(dependenciesMatch(wanted, { "node_modules/a": { version: "1.0.0" } }))
  assert.ok(!dependenciesMatch(wanted, { "node_modules/a": { version: "1.0.1" } }))
  assert.ok(!dependenciesMatch(wanted, { "node_modules/b": { version: "2.0.0" } }))
  assert.ok(!dependenciesMatch(wanted, undefined))
})

test("clones dependencies from a checkout with the same versions", { skip: process.platform === "win32" }, async (context) => {
  const { main, worktree } = await checkouts(context)
  /** Writes a lockfile that needs one package at `version`. */
  const lock = (path: string, version: string) =>
    writeFile(path, JSON.stringify({ packages: { "node_modules/a": { version } } }))
  await mkdir(join(main, "node_modules", "a"), { recursive: true })
  await writeFile(join(main, "node_modules", "a", "index.js"), "a")
  await lock(join(main, "node_modules", ".package-lock.json"), "1.0.0")
  await lock(join(worktree, "package-lock.json"), "1.0.0")
  // Left by a clone that was cut short.
  const partial = join(worktree, ".next-test-host", "node_modules.partial")
  await mkdir(join(partial, "stale"), { recursive: true })
  await ensureDependencies(worktree, [join(main, "missing"), main], () => undefined)
  assert.ok(!existsSync(partial))
  assert.ok(!existsSync(join(worktree, "node_modules", "stale")))
  assert.equal(await readFile(join(worktree, "node_modules", "a", "index.js"), "utf8"), "a")
  // Merging a branch that changes packages leaves the clone out of date.
  await lock(join(worktree, "package-lock.json"), "2.0.0")
  await assert.rejects(ensureDependencies(worktree, [main], () => undefined), /npm ci/)
})

test("finds sample pages by name or path", () => {
  const pages = { module: "/projects/p1", results: "/exam?attempt=1" }
  assert.equal(samplePath("module/listen", pages), "/projects/p1/listen")
  assert.equal(samplePath("results", pages), "/exam?attempt=1")
  assert.equal(samplePath("/review?x=1", pages), "/review?x=1")
  assert.throws(() => samplePath("nope", pages), /one of: module, results/)
})
