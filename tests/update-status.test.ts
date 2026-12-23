/**
 * Verifies what Settings › Updates and the update notice show: the rules that
 * pick one thing to say (`lib/update-status.ts`), and what the server passes on
 * from the updater's state (`lib/server/update-status.ts`).
 */

import assert from "node:assert/strict"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { askForUpdate, readUpdateStatus } from "../lib/server/update-status.ts"
import { needsReload, timeAgo, updateView, type UpdateStatus } from "../lib/update-status.ts"
import { processStartTime } from "../scripts/process-groups.mjs"

/** The build the page was loaded from. */
const loaded = { id: "a", name: "0.3.0" }

/** A status for the build the page runs, checked four minutes ago. */
function status(changes: Partial<UpdateStatus> = {}): UpdateStatus {
  return {
    now: "2026-12-23T18:04:00.000Z",
    servedId: "a",
    release: loaded,
    canCheck: true,
    lastCheck: { status: "up-to-date", at: "2026-12-23T18:00:00.000Z", hasLog: false },
    ...changes,
  }
}

test("a check shows from the click until the updater has answered it", () => {
  assert.deepEqual(updateView(status(), loaded), { kind: "current", justChecked: false })
  assert.equal(updateView(status(), loaded, {}).kind, "checking", "before the request is sent")
  const pending = { requestedAt: "2026-12-23T18:03:58.000Z" }
  assert.equal(updateView(status(), loaded, pending).kind, "checking", "the last check is an older one")
  assert.equal(updateView(status({ phase: { step: "checking" } }), loaded, pending).kind, "checking")
  const answered = status({
    lastCheck: { status: "up-to-date", at: "2026-12-23T18:03:59.000Z", hasLog: false },
  })
  assert.deepEqual(updateView(answered, loaded, pending), { kind: "current", justChecked: true })
})

test("a check nothing answers stops showing as one", () => {
  const pending = { requestedAt: "2026-12-23T18:03:58.000Z" }
  assert.equal(updateView(status({ canCheck: false }), loaded, pending).kind, "unanswered", "the updater stopped")
  assert.equal(updateView(status({ now: "2026-12-23T18:04:57.000Z" }), loaded, pending).kind, "checking")
  const late = status({ now: "2026-12-23T18:04:58.000Z" })
  assert.equal(updateView(late, loaded, pending).kind, "unanswered")
  assert.equal(updateView(late, loaded, {}).kind, "checking", "asking again")
  // An answer that comes after all still shows.
  const lastCheck = { status: "up-to-date", at: "2026-12-23T18:04:50.000Z", hasLog: false } as const
  assert.equal(updateView({ ...late, lastCheck }, loaded, pending).kind, "current")
})

test("an update shows its step, then offers a reload until the page has loaded it", () => {
  const building = status({ phase: { step: "building", targetName: "0.3.1" } })
  assert.deepEqual(updateView(building, loaded), {
    kind: "updating",
    step: "building",
    targetName: "0.3.1",
    rebuilding: false,
  })
  const release = { id: "b", name: "0.3.1" }
  // The new build already serves pages, but the update can still be undone.
  const restarting = status({ servedId: "b", release, phase: { step: "restarting", targetName: "0.3.1" } })
  assert.equal(needsReload(restarting, "a"), false)
  assert.equal(updateView(restarting, loaded).kind, "updating")

  const done = status({ servedId: "b", release })
  assert.equal(needsReload(done, "a"), true)
  assert.deepEqual(updateView(done, loaded), {
    kind: "updated",
    name: "0.3.1",
    rebuilt: false,
    unfinished: false,
  })
  assert.equal(updateView(done, release).kind, "current")
  // A later failure doesn't hide that the page is behind.
  const failedSince = { status: "failed", at: "2026-12-23T18:03:00.000Z", hasLog: true } as const
  assert.equal(updateView({ ...done, lastCheck: failedSince }, loaded).kind, "updated")
  // A build that stayed because the one before it wouldn't start isn't a finished update.
  const stuck = updateView({ ...done, lastCheck: { ...failedSince, targetName: "0.3.1" } }, loaded)
  assert.equal((stuck as { unfinished: boolean }).unfinished, true)

  const rebuilding = status({ phase: { step: "building", targetName: "0.3.0" } })
  assert.equal((updateView(rebuilding, loaded) as { rebuilding: boolean }).rebuilding, true)
  const rebuilt = status({ servedId: "c", release: { id: "c", name: "0.3.0" } })
  assert.deepEqual(updateView(rebuilt, loaded), {
    kind: "updated",
    name: "0.3.0",
    rebuilt: true,
    unfinished: false,
  })
})

test("a check that installed nothing says why", () => {
  const at = "2026-12-23T18:03:59.000Z"
  /** Shows the view for a finished check. */
  const after = (lastCheck: UpdateStatus["lastCheck"]) => updateView(status({ lastCheck }), loaded)
  assert.deepEqual(after({ status: "failed", at, targetName: "0.3.1", hasLog: true }), {
    kind: "failed",
    targetName: "0.3.1",
  })
  assert.deepEqual(after({ status: "offline", at, hasLog: false }), { kind: "offline" })
  assert.deepEqual(after({ status: "skipped", at, message: "Staying on 0.3.0.", hasLog: false }), {
    kind: "skipped",
    message: "Staying on 0.3.0.",
  })
  assert.equal(after(undefined).kind, "current", "nothing has been checked yet")
})

test("times are rounded down, and a clock that runs behind never shows a negative one", () => {
  const now = "2026-12-23T18:00:00.000Z"
  assert.equal(timeAgo("2026-12-23T17:59:10.000Z", now), "just now")
  assert.equal(timeAgo("2026-12-23T17:58:30.000Z", now), "1 minute ago")
  assert.equal(timeAgo("2026-12-23T15:30:00.000Z", now), "2 hours ago")
  assert.equal(timeAgo("2026-12-22T17:00:00.000Z", now), "1 day ago")
  assert.equal(timeAgo("2026-12-23T18:05:00.000Z", now), "just now")
})

test("the server passes on the updater's state without its paths, and only where Blitz updates itself", async () => {
  const home = await mkdtemp(join(tmpdir(), "blitz-status-"))
  try {
    const directory = join(home, "releases", "a")
    await mkdir(directory, { recursive: true })
    await mkdir(join(home, "run"))
    await writeFile(
      join(home, "config.json"),
      JSON.stringify({ repository: "r", branch: "main", sharedRoot: "/shared" })
    )
    const state = {
      pid: process.pid,
      processStartedAt: processStartTime(process.pid),
      release: { commit: "a".repeat(40), baseVersion: "0.3.0", id: "a", directory },
      phase: { name: "switching", target: "b", targetName: "0.3.1" },
      lastCheck: {
        status: "failed",
        at: "2026-12-23T18:00:00.000Z",
        target: "b".repeat(40),
        message: "Blitz could not build bbbbbbb. /Users/someone/file.ts: error",
        logPath: "/Users/someone/.blitz/logs/build.log",
      },
    }
    /** Saves the updater's state. */
    const save = (changes = {}) =>
      writeFile(join(home, "run", "state.json"), JSON.stringify({ ...state, ...changes }))
    await save()
    const options = { directory, home, platform: "darwin" } as const
    assert.equal(await readUpdateStatus(options), undefined, "a checkout isn't a release")

    await writeFile(join(directory, ".blitz-release.json"), JSON.stringify({ commit: "a".repeat(40), id: "a" }))
    const read = await readUpdateStatus(options)
    assert.deepEqual(read?.release, { id: "a", name: "0.3.0 beta aaaaaaa" })
    assert.deepEqual(read?.phase, { step: "restarting", targetName: "0.3.1" })
    assert.equal(read?.lastCheck?.targetName, "bbbbbbb", "a check from before names were kept")
    assert.equal(read?.lastCheck?.hasLog, true)
    assert.ok(!JSON.stringify(read).includes("/Users/"))
    assert.equal((await readUpdateStatus({ ...options, platform: "win32" }))?.canCheck, false)

    // An updater that was killed is neither working nor able to check.
    await save({ processStartedAt: "Thu Jan  1 00:00:00 1970" })
    const stopped = await readUpdateStatus(options)
    assert.equal(stopped?.phase, undefined)
    assert.equal(stopped?.canCheck, false)
    assert.equal(await askForUpdate(false, options), undefined)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test("a check is asked for as one, and trying a failed version again as a rebuild", { skip: process.platform === "win32" }, async () => {
  const home = await mkdtemp(join(tmpdir(), "blitz-status-"))
  let signals = 0
  /** Takes the signal the updater would, which otherwise ends the process. */
  const onSignal = () => (signals += 1)
  // Where Node is set to write a diagnostic report on SIGUSR2, it would land in the checkout.
  const { reportOnSignal } = process.report
  process.report.reportOnSignal = false
  process.on("SIGUSR2", onSignal)
  try {
    await mkdir(join(home, "run"))
    await writeFile(join(home, ".blitz-release.json"), JSON.stringify({ commit: "a".repeat(40), id: "a" }))
    await writeFile(
      join(home, "config.json"),
      JSON.stringify({ repository: "r", branch: "main", sharedRoot: "/shared" })
    )
    const options = { directory: home, home, platform: "darwin" } as const
    const requests = join(home, "run", "requests")
    /** Asks after a check that ended with `last`, and returns what was asked for. */
    const asked = async (last: string, retry: boolean) => {
      await writeFile(
        join(home, "run", "state.json"),
        JSON.stringify({
          pid: process.pid,
          release: { commit: "a".repeat(40), id: "a" },
          lastCheck: { status: last, at: "2026-12-23T18:00:00.000Z" },
        })
      )
      await rm(requests, { recursive: true, force: true })
      assert.ok(await askForUpdate(retry, options))
      const [name] = await readdir(requests)
      return JSON.parse(await readFile(join(requests, name), "utf8")).action
    }
    assert.equal(await asked("failed", false), "check")
    assert.equal(await asked("failed", true), "rebuild")
    assert.equal(await asked("updated", true), "check", "a page that hasn't seen Blitz recover")
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.ok(signals >= 1)
  } finally {
    process.report.reportOnSignal = reportOnSignal
    process.off("SIGUSR2", onSignal)
    await rm(home, { recursive: true, force: true })
  }
})
