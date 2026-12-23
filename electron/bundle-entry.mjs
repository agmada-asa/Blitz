/**
 * Entry point of the self-contained Mac app that `scripts/package-mac.mjs`
 * builds (see `electron/bundle.mjs`). The packaging script copies this file
 * into the app as its `main.mjs`.
 *
 * Blitz writes beside its code: Next.js keeps a cache in its build folder and
 * Convex keeps the database under `.convex`. A signed app bundle must not
 * change, so on the first launch of each build this copies the prebuilt Blitz
 * from `Contents/Resources/blitz` into `~/Library/Application Support/Blitz/
 * runtime/<build id>`, as an APFS clone that takes no extra disk space, and
 * then loads `electron/main.mjs` from the copy. The database and settings live
 * in `…/Blitz/data` and every copy links to them, so a newer build keeps the
 * learner's projects. Copies of older builds are removed. Before any of that,
 * an app opened from outside Applications offers to move there.
 *
 * Like the shell `install-desktop.mjs` writes, it queues `blitz://` links and
 * the paths of `.blitz` files on `globalThis.blitzLinkQueue` until the loaded
 * code takes them, because macOS can deliver the one that launched the app
 * before the import has finished.
 */

import { app, dialog } from "electron"
import { execFileSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

// Lets a test run this app beside an installed Blitz without sharing its data
// folder, which also holds the lock that keeps Blitz to one running copy.
const testDataDirectory = process.env.BLITZ_APP_DATA_DIR?.trim()
if (testDataDirectory) {
  app.setPath("userData", testDataDirectory)
  app.setPath("logs", join(testDataDirectory, "logs"))
}

const links = []

/**
 * Keeps a `blitz://` link or a `.blitz` file that arrives before Blitz has loaded.
 * @param {Electron.Event} event The `open-url` or `open-file` event.
 * @param {string} link The link, or the file's path.
 */
const queueLink = (event, link) => {
  event.preventDefault()
  links.push(link)
}
app.on("open-url", queueLink)
app.on("open-file", queueLink)
globalThis.blitzLinkQueue = {
  links,
  stop: () => {
    app.off("open-url", queueLink)
    app.off("open-file", queueLink)
  },
}

/**
 * Returns the copy of this build that Blitz runs from, making it on the first
 * launch: clones the bundled build into a temporary folder, links the shared
 * database and settings into it, and renames it into place, so an
 * interrupted copy is never mistaken for a finished one. Removes the copies of
 * other builds.
 * @returns {string} The copy's folder.
 * @throws When the copy or the links cannot be made.
 */
function prepareRuntime() {
  const bundled = join(process.resourcesPath, "blitz")
  const { id } = JSON.parse(readFileSync(join(bundled, ".blitz-bundle.json"), "utf8"))
  const support = app.getPath("userData")
  const runtimes = join(support, "runtime")
  const runtime = join(runtimes, id)
  const data = join(support, "data")
  if (!existsSync(runtime)) {
    const partial = `${runtime}.partial`
    rmSync(partial, { recursive: true, force: true })
    mkdirSync(runtimes, { recursive: true })
    // `cp -c` clones each file on APFS, so the copy is quick and shares disk blocks.
    execFileSync("/bin/cp", ["-cR", bundled, partial])
    mkdirSync(join(data, ".convex"), { recursive: true })
    // Convex writes the database's address here on the first launch; the
    // link must point at a file that exists for the write to follow it.
    if (!existsSync(join(data, ".env.local"))) writeFileSync(join(data, ".env.local"), "")
    symlinkSync(join(data, ".convex"), join(partial, ".convex"))
    symlinkSync(join(data, ".env.local"), join(partial, ".env.local"))
    renameSync(partial, runtime)
  }
  for (const name of readdirSync(runtimes))
    if (name !== id) rmSync(join(runtimes, name), { recursive: true, force: true })
  return runtime
}

/**
 * Offers to move the app into Applications before anything is copied out of
 * it, where it can update itself (see `electron/bundle-updates.mjs`). Asked
 * first because an app opened from the disk image is copied byte for byte,
 * not cloned: minutes with no window on the first launch, and a second copy
 * of the build on disk. A build without an update feed, or a test run with
 * its own data folder, stays where it is.
 * @returns {Promise<boolean>} Whether the app is moving, and so quitting to relaunch.
 */
async function offerMove() {
  const bundled = join(process.resourcesPath, "blitz")
  const { updateFeed } = JSON.parse(readFileSync(join(bundled, ".blitz-bundle.json"), "utf8"))
  if (!updateFeed || testDataDirectory) return false
  await app.whenReady()
  const { offerMoveToApplications } = await import(
    pathToFileURL(join(bundled, "electron", "bundle-updates.mjs")).href
  )
  return offerMoveToApplications()
}

// A second launch hands its links to the running copy through the lock that
// `main.mjs` takes, and must not touch the runtime folder the first copy uses.
if (app.requestSingleInstanceLock()) {
  let main
  try {
    // Moving quits this copy and opens the one in Applications.
    if (!(await offerMove())) {
      main = join(prepareRuntime(), "electron", "main.mjs")
      await import(pathToFileURL(main).href)
    }
  } catch (error) {
    await app.whenReady()
    dialog.showErrorBox(
      "Blitz could not start",
      `${main ? `Could not load Blitz from ${main}.` : "Could not prepare Blitz."}\n\n${error instanceof Error ? error.message : String(error)}`
    )
    app.quit()
  }
} else {
  app.quit()
}
