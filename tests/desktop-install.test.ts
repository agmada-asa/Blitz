/**
 * Verifies `npm run desktop:install`'s parts that run without packaging an
 * app: the Windows icon and Linux `.desktop` helpers, and the Blitz home
 * setup leaving an installed release alone.
 */

import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { desktopExecQuote, packIco } from "../scripts/desktop-files.mjs"
import { ensureLocalDatabase, setUpHome } from "../scripts/install-home.mjs"

test("packs PNGs into an icon whose directory points at each image", () => {
  const small = Buffer.from("small-png")
  const large = Buffer.from("large-png-bytes")
  const ico = packIco([
    { size: 16, png: small },
    { size: 256, png: large },
  ])
  assert.equal(ico.readUInt16LE(2), 1)
  assert.equal(ico.readUInt16LE(4), 2)
  // First entry: 16 px, its bytes right after the header and both entries.
  assert.equal(ico.readUInt8(6), 16)
  assert.equal(ico.readUInt32LE(6 + 8), small.length)
  assert.equal(ico.readUInt32LE(6 + 12), 6 + 32)
  // Second entry: 256 px is written as 0.
  assert.equal(ico.readUInt8(22), 0)
  const offset = ico.readUInt32LE(22 + 12)
  assert.equal(ico.subarray(offset, offset + large.length).toString(), "large-png-bytes")
})

test("quotes a desktop entry's program path only when it needs it", () => {
  assert.equal(desktopExecQuote("/home/sam/.local/share/blitz/app/blitz"), "/home/sam/.local/share/blitz/app/blitz")
  assert.equal(desktopExecQuote("/home/sam/My Apps/blitz"), '"/home/sam/My Apps/blitz"')
  // The file holds `\\"` and `\\$`: the string escape `\\` comes first, then the quoting.
  assert.equal(desktopExecQuote('/home/a"b/$x'), '"/home/a\\\\"b/\\\\$x"')
  assert.equal(desktopExecQuote("/home/a\\b c"), '"/home/a\\\\\\\\b c"')
  assert.equal(desktopExecQuote("/home/100%/blitz"), "/home/100%%/blitz")
})

/** Runs Git in a directory for fixture setup. */
function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim()
}

test("a checkout that already has a database is left alone", async () => {
  const root = await mkdtemp(join(tmpdir(), "blitz-database-"))
  try {
    await mkdir(join(root, ".convex", "local", "default"), { recursive: true })
    await writeFile(join(root, ".convex", "local", "default", "config.json"), "{}")
    await writeFile(join(root, ".env.local"), "")
    // Without node_modules a new database would fail, so returning false shows nothing ran.
    assert.equal(await ensureLocalDatabase(root, { log: () => undefined }), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a checkout set up for a cloud deployment is refused, not pushed to", async () => {
  const root = await mkdtemp(join(tmpdir(), "blitz-database-"))
  try {
    await writeFile(join(root, ".env.local"), "OTHER=1\nCONVEX_DEPLOYMENT=dev:happy-cat-123\n")
    await assert.rejects(ensureLocalDatabase(root, { log: () => undefined }), /isn't on this computer/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a home whose database is gone switches to this checkout and builds again", async () => {
  const root = await mkdtemp(join(tmpdir(), "blitz-home-"))
  try {
    const checkout = join(root, "checkout")
    const home = join(root, "home")
    await mkdir(join(checkout, ".convex", "local", "default"), { recursive: true })
    await writeFile(
      join(checkout, ".convex", "local", "default", "config.json"),
      JSON.stringify({ ports: { cloud: 4100, site: 4101 } })
    )
    git(checkout, "init", "-q", "-b", "main")
    git(checkout, "remote", "add", "origin", checkout)
    git(checkout, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "--allow-empty", "-m", "start")

    // A release for the same ports, built for a checkout that has since been deleted.
    const release = join(home, "releases", "abc")
    await mkdir(release, { recursive: true })
    await writeFile(
      join(release, ".blitz-release.json"),
      JSON.stringify({ commit: "a".repeat(40), id: "abc", builtAt: "t", convexUrl: "http://127.0.0.1:4100" })
    )
    await symlink(release, join(home, "current"))
    const gone = join(root, "deleted-checkout")
    await writeFile(
      join(home, "config.json"),
      JSON.stringify({ repository: checkout, branch: "main", sharedRoot: gone })
    )
    git(root, "clone", "-q", "--bare", checkout, join(home, "repo.git"))

    // Reaching the build step, which this empty commit can't pass, shows the
    // release linking the missing database was not kept.
    // Trying again must not take that release for one built for this database.
    for (const attempt of ["first attempt", "retry"])
      await assert.rejects(
        setUpHome({ home, checkout, sharedRoot: checkout, log: () => undefined }),
        /does not include the Blitz server/,
        attempt
      )
    assert.ok(existsSync(release), "only the link to it is removed")
    const config = JSON.parse(await readFile(join(home, "config.json"), "utf8"))
    assert.equal(config.sharedRoot, checkout)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("installing again keeps the home's settings and its release for this database", async () => {
  const root = await mkdtemp(join(tmpdir(), "blitz-home-"))
  try {
    const checkout = join(root, "checkout")
    const home = join(root, "home")
    await mkdir(join(checkout, ".convex", "local", "default"), { recursive: true })
    await writeFile(
      join(checkout, ".convex", "local", "default", "config.json"),
      JSON.stringify({ ports: { cloud: 4100, site: 4101 } })
    )
    git(checkout, "init", "-q", "-b", "main")
    git(checkout, "remote", "add", "origin", "git@github.com:someone/Blitz.git")
    git(checkout, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "--allow-empty", "-m", "start")

    // A home set up earlier with its own choices, already serving a release.
    const release = join(home, "releases", "abc")
    await mkdir(release, { recursive: true })
    await writeFile(
      join(release, ".blitz-release.json"),
      JSON.stringify({ commit: "a".repeat(40), id: "abc", builtAt: "t", convexUrl: "http://127.0.0.1:4100" })
    )
    await symlink(release, join(home, "current"))
    git(root, "clone", "-q", "--bare", checkout, join(home, "repo.git"))
    for (const saved of [
      { repository: "https://example.com/fork.git", branch: "next", sharedRoot: checkout },
      { repository: "https://example.com/fork.git", branch: "main", sharedRoot: checkout, beta: true },
    ]) {
      await writeFile(join(home, "config.json"), JSON.stringify(saved))
      const current = await setUpHome({ home, checkout, sharedRoot: checkout, log: () => undefined })
      assert.equal(current.directory, release)
      assert.deepEqual(JSON.parse(await readFile(join(home, "config.json"), "utf8")), saved)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a first install takes the newest version, unless the database was already used", async () => {
  const root = await mkdtemp(join(tmpdir(), "blitz-home-"))
  try {
    const checkout = join(root, "checkout")
    await mkdir(join(checkout, ".convex", "local", "default"), { recursive: true })
    await writeFile(
      join(checkout, ".convex", "local", "default", "config.json"),
      JSON.stringify({ ports: { cloud: 4100, site: 4101 } })
    )
    git(checkout, "init", "-q", "-b", "main")
    git(checkout, "remote", "add", "origin", checkout)
    const commit = () =>
      git(checkout, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "--allow-empty", "-m", "change")
    commit()
    git(checkout, "tag", "v0.1.0")
    commit()
    const ran = git(checkout, "rev-parse", "HEAD")
    commit()
    const tip = git(checkout, "rev-parse", "HEAD")
    // The checkout is often far behind what an installed Blitz updated itself to.
    git(checkout, "branch", "published")
    git(checkout, "reset", "-q", "--hard", "v0.1.0")
    const repository = join(root, "origin.git")
    git(root, "clone", "-q", "--bare", checkout, repository)
    git(repository, "update-ref", "refs/heads/main", tip)

    // These empty commits can't be built, and the message names what was picked.
    const install = (home: string, newDatabase: boolean) =>
      setUpHome({ home: join(root, home), checkout, sharedRoot: checkout, repository, newDatabase, log: () => undefined })
    await assert.rejects(install("new", true), /^Error: 0\.1\.0 \(/)
    await assert.rejects(install("used", false), new RegExp(`^Error: main \\(${tip.slice(0, 7)}\\)`))
    // The home remembers what it last ran, even when that release is gone.
    await mkdir(join(root, "lost", "run"), { recursive: true })
    await writeFile(join(root, "lost", "run", "state.json"), JSON.stringify({ release: { commit: ran } }))
    await assert.rejects(install("lost", false), new RegExp(`^Error: main \\(${ran.slice(0, 7)}\\)`))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
