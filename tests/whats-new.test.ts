/**
 * Verifies the What's new tour: which versions' tours open by themselves
 * (`lib/whats-new.ts`), which version a build counts as
 * (`lib/server/release-version.ts`), and that every step can be shown.
 */

import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { BUNDLE_MARKER } from "../electron/bundle.mjs"
import { readReleaseVersion } from "../lib/server/release-version.ts"
import { settingById } from "../lib/settings-list.ts"
import { compareVersions } from "../lib/version.ts"
import { latestTour, RELEASE_TOURS, unseenTours, type ReleaseTour } from "../lib/whats-new.ts"
import { requireTour } from "../scripts/release-tag.mjs"

/** Three versions, the middle one of fixes only. */
const TOURS: ReleaseTour[] = [
  { version: "1.10.0", steps: [{ title: "Ten", body: "New in ten." }] },
  { version: "1.9.1", steps: [] },
  { version: "1.9.0", steps: [{ title: "Nine", body: "New in nine." }] },
]

/** Lists the versions whose tours would open by themselves. */
const opens = (running: string, seen?: string) => unseenTours(running, seen, TOURS).map(({ version }) => version)

test("versions compare by number, not by letter", () => {
  assert.ok(compareVersions("1.10.0", "1.9.9") > 0)
  assert.ok(compareVersions("1.9.0", "2.0.0") < 0)
  assert.equal(compareVersions("1.9.0", "1.9.0"), 0)
  assert.equal(compareVersions("1.9.0-beta.1", "1.8.0"), 0)
})

test("a version's tour opens once, and only once the version is out", () => {
  assert.deepEqual(opens("1.10.0", "1.9.0"), ["1.10.0"])
  assert.deepEqual(opens("1.10.0", "1.10.0"), [])
  // A Beta build of 1.10.0 still counts as the version before it.
  assert.deepEqual(opens("1.9.1", "1.9.0"), [])
  // Going back to an older build doesn't bring its tour back.
  assert.deepEqual(opens("1.9.0", "1.10.0"), [])
})

test("skipped versions are shown too, but not the whole history the first time", () => {
  assert.deepEqual(opens("1.10.0", "1.8.0"), ["1.10.0", "1.9.0"])
  assert.deepEqual(opens("1.10.0"), ["1.10.0"])
})

test("a version of fixes shows nothing new, and Settings keeps the tour before it", () => {
  assert.deepEqual(opens("1.9.1", "1.9.0"), [])
  assert.equal(latestTour("1.9.1", TOURS)?.version, "1.9.0")
  assert.equal(latestTour("1.8.0", TOURS), undefined)
  assert.equal(latestTour("abc1234", TOURS), undefined)
})

test("every tour is in order, and its pictures, settings and highlighted parts exist", async () => {
  const root = new URL("..", import.meta.url)
  const pages = await Promise.all(
    [
      "components/practice/practice-quiz-panel.tsx",
      "components/practice/mock-exam-panel.tsx",
      "components/page-header.tsx",
    ].map((path) => readFile(new URL(path, root), "utf8"))
  )
  RELEASE_TOURS.forEach(({ version, steps }, index) => {
    const older = RELEASE_TOURS[index + 1]
    if (older) assert.ok(compareVersions(version, older.version) > 0, `${version} comes before ${older.version}`)
    for (const step of steps) {
      if (step.image)
        for (const theme of ["light", "dark"])
          assert.ok(
            existsSync(new URL(`public/whats-new/${step.image.name}-${theme}.webp`, root)),
            `${step.image.name}-${theme}.webp is missing`
          )
      const action = step.try?.action
      if (action?.type === "setting") assert.ok(settingById(action.id), `there is no setting ${action.id}`)
      if (action?.type === "project" && action.light) {
        const { light } = action
        assert.ok(
          pages.some((page) => /data-tour=/.test(page) && page.includes(`"${light}"`)),
          `nothing is marked data-tour="${light}"`
        )
      }
    }
  })
})

test("a build counts as its version, or the one it follows on Beta updates", async () => {
  const root = await mkdtemp(join(tmpdir(), "blitz-version-"))
  const directory = join(root, "release")
  /** Writes the updater's state for a release and asks for the version. */
  const versionWith = async (release: Record<string, string>) => {
    await writeFile(join(root, "run", "state.json"), JSON.stringify({ release }))
    return readReleaseVersion({ directory, home: root, override: "" })
  }
  try {
    await mkdir(directory)
    await mkdir(join(root, "run"))
    assert.equal(await readReleaseVersion({ directory, home: root, override: "" }), undefined)
    assert.equal(await readReleaseVersion({ directory, home: root, override: "1.2.3" }), "1.2.3")

    await writeFile(join(directory, ".blitz-release.json"), JSON.stringify({ id: "a", commit: "a".repeat(40) }))
    assert.equal(await versionWith({ id: "a", version: "1.6.0" }), "1.6.0")
    assert.equal(await versionWith({ id: "a", baseVersion: "1.5.0" }), "1.5.0")
    // Part way through an update, the state is about another build.
    assert.equal(await versionWith({ id: "b", version: "1.6.0" }), undefined)

    await writeFile(join(directory, BUNDLE_MARKER), JSON.stringify({ version: "1.7.0" }))
    assert.equal(await versionWith({ id: "b", version: "1.6.0" }), "1.7.0")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a version can't be published without its tour", () => {
  assert.doesNotThrow(() => requireTour("1.9.1", TOURS))
  assert.throws(() => requireTour("1.11.0", TOURS), /lib\/whats-new\.ts/)
})
