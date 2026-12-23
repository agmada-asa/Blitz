/**
 * Keeps the self-contained Mac app (`./bundle.mjs`) up to date from the
 * repository's GitHub Releases, through Electron's `autoUpdater` (Squirrel.Mac)
 * and the free update service for open-source Electron apps,
 * update.electronjs.org.
 *
 * The packaging script writes the service's address for this repository into
 * the bundle marker (`updateFeed`); a build without one never checks. The app
 * checks once Blitz has started and every four hours, downloads a newer
 * release in the background, and asks to restart. An update left waiting is
 * installed when Blitz next quits. Squirrel.Mac only installs updates signed
 * like the running app, so unsigned builds skip all of this.
 *
 * A release replaces only the app: the learner's database and settings live
 * in the app's data folder (see `./bundle-entry.mjs`), which every build links to.
 */

import { app, autoUpdater, dialog } from "electron"

/** How often to check while Blitz is open. */
const CHECK_INTERVAL_MS = 4 * 60 * 60_000

/**
 * Returns the feed URL for this app: the service's per-platform address for
 * the running version. `BLITZ_UPDATE_FEED` replaces it, for testing against
 * a local server.
 * @param {string} base The service's address for the repository, such as
 *   `https://update.electronjs.org/<owner>/<repo>`.
 * @param {string} version This app's version.
 * @param {string} arch This app's processor, `x64` or `arm64`.
 * @returns {string} The URL Squirrel.Mac asks for updates.
 */
export function updateFeedUrl(base, version, arch, environment = process.env) {
  const override = environment.BLITZ_UPDATE_FEED?.trim()
  if (override) return override
  return `${base.replace(/\/$/, "")}/darwin-${arch}/${version}`
}

/**
 * Starts checking for updates.
 * @param {{feed: string, window?: () => Electron.BrowserWindow | undefined, onBeforeRestart?: () => Promise<void>}} options
 *   `feed` is the service's address for the repository; `window` returns
 *   Blitz's window, which the dialogs attach to; `onBeforeRestart` stops
 *   Blitz's services before the app quits to install an update.
 * @returns {{check: () => void}} `check` runs a check the learner asked for,
 *   which reports its outcome even when there is nothing new.
 */
export function startBundleUpdates({ feed, window = () => undefined, onBeforeRestart = async () => {} }) {
  autoUpdater.setFeedURL({ url: updateFeedUrl(feed, app.getVersion(), process.arch) })

  /**
   * Shows a dialog as a sheet on Blitz's window when there is one. A dialog
   * of its own runs an app-wide modal loop, which keeps Blitz from quitting
   * cleanly while it is open, so its services would outlive it.
   * @param {Electron.MessageBoxOptions} options The dialog.
   */
  const ask = (options) => {
    const parent = window()
    return parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options)
  }
  /** True while a check the learner asked for is running, so its outcome is shown. */
  let manual = false
  /** True once an update is downloaded; later checks would only download it again. */
  let downloaded = false
  /**
   * True from a check until its outcome, which includes the download.
   * Squirrel.Mac refuses a second check meanwhile with an error ("The command
   * is disabled and cannot be executed"), so a check asked for then waits
   * for the running one instead.
   */
  let checking = false
  /** True once the running check has found an update, which is then downloading. */
  let downloading = false
  /** @type {AbortController | undefined} Closes the sheet that says what a check is doing. */
  let progress

  /** Closes the progress sheet, if it is still open. */
  const endProgress = () => {
    progress?.abort()
    progress = undefined
  }
  /**
   * Says what the check the learner asked for is doing, in a sheet that stays
   * until its outcome replaces it or the learner hides it. The outcome shows
   * either way.
   */
  const showProgress = () => {
    endProgress()
    const sheet = new AbortController()
    progress = sheet
    const hidden = ask({
      type: "info",
      message: downloading ? "Downloading an update…" : "Checking for updates…",
      detail: downloading
        ? "Blitz keeps working while it downloads, and asks before it restarts."
        : "This takes a few seconds.",
      buttons: ["Hide"],
      signal: sheet.signal,
    })
    // A hidden sheet is gone, so there is nothing left to close.
    void hidden.then(() => {
      if (progress === sheet) progress = undefined
    })
  }

  autoUpdater.on("update-available", () => {
    downloading = true
    if (manual) showProgress()
  })
  autoUpdater.on("update-not-available", () => {
    checking = false
    endProgress()
    if (!manual) return
    manual = false
    void ask({
      type: "info",
      message: "Blitz is up to date",
      detail: `You have version ${app.getVersion()}.`,
    })
  })
  /** The downloaded release's name, such as `Blitz 0.2.0`, once there is one. */
  let downloadedName = ""

  /**
   * Asks to restart into the downloaded update, and restarts if the learner agrees.
   * @param {string} releaseName The release's name, if the feed gave one.
   */
  const offerRestart = async (releaseName) => {
    const { response } = await ask({
      type: "info",
      message: `${releaseName || "A new version of Blitz"} is ready`,
      detail:
        "Restart Blitz to use it. Your projects and progress stay as they are. If you wait, it installs the next time you quit.",
      buttons: ["Restart now", "Later"],
      defaultId: 0,
      cancelId: 1,
    })
    if (response !== 0) return
    await onBeforeRestart()
    autoUpdater.quitAndInstall()
  }

  autoUpdater.on("update-downloaded", (_event, _notes, releaseName) => {
    checking = false
    downloading = false
    manual = false
    endProgress()
    downloaded = true
    downloadedName = releaseName
    void offerRestart(releaseName)
  })
  autoUpdater.on("error", (error) => {
    // Background checks fail quietly, such as when the Mac is offline; the
    // next one tries again.
    console.error(`Update check failed: ${error.message}`)
    checking = false
    downloading = false
    endProgress()
    if (!manual) return
    manual = false
    void ask({
      type: "warning",
      message: "Couldn't check for updates",
      detail: `${error.message}\n\nCheck your internet connection and try again.`,
    })
  })

  /**
   * Asks the feed for a newer release, unless one is already downloaded or a
   * check is still running, whose outcome then answers this one too.
   */
  const checkNow = () => {
    if (downloaded || checking) return
    checking = true
    autoUpdater.checkForUpdates()
  }
  checkNow()
  setInterval(checkNow, CHECK_INTERVAL_MS).unref?.()

  return {
    check() {
      if (downloaded) {
        void offerRestart(downloadedName)
        return
      }
      manual = true
      showProgress()
      checkNow()
    },
  }
}

/**
 * Offers to move the app into the Applications folder, where it can replace
 * itself when it updates. macOS runs an app opened straight from a disk
 * image or Downloads from a read-only copy, which can't be updated.
 * `moveToApplicationsFolder` relaunches Blitz from its new place.
 * @returns {Promise<boolean>} Whether the app is moving and about to relaunch.
 */
export async function offerMoveToApplications() {
  if (app.isInApplicationsFolder()) return false
  const { response } = await dialog.showMessageBox({
    type: "question",
    message: "Move Blitz to your Applications folder?",
    detail: "Blitz can only update itself from the Applications folder.",
    buttons: ["Move to Applications", "Not now"],
    defaultId: 0,
    cancelId: 1,
  })
  if (response !== 0) return false
  try {
    return app.moveToApplicationsFolder()
  } catch (error) {
    await dialog.showMessageBox({
      type: "warning",
      message: "Couldn't move Blitz",
      detail: `${error instanceof Error ? error.message : String(error)}\n\nDrag Blitz into Applications in Finder instead.`,
    })
    return false
  }
}
