/**
 * Finds out whether the learner's system blocks Blitz's notifications, so the
 * Notifications page can say so, and where they turn them back on. Electron
 * can't tell: it reports a notification macOS withheld as shown.
 *
 * - macOS answers only the app itself, through a small addon
 *   (`notification-status.m`). The downloaded app ships it built; an app
 *   installed from a checkout compiles it once with Apple's command line tools.
 * - Windows keeps the switches in the registry.
 * - Linux desktops differ. GNOME's switch is read; others count as unknown.
 *
 * Anything unknown counts as not blocked, so the page never warns by mistake.
 */

import { execFile, spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdir, readFile, rename, rm } from "node:fs/promises"
import { createRequire } from "node:module"
import { join } from "node:path"
import { promisify } from "node:util"

/** The addon beside this file in the downloaded app, built by `scripts/package-mac.mjs`. */
const SHIPPED_ADDON = join(import.meta.dirname, "notification-status.node")
const ADDON_SOURCE = join(import.meta.dirname, "notification-status.m")
/** `UNAuthorizationStatusDenied`. */
const MAC_DENIED = 1
/** The ID Electron gives Blitz's notifications on Windows, from its product name. */
export const WINDOWS_APP_ID = "electron.app.Blitz"
const WINDOWS_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion"
/** GNOME's name for Blitz: its `.desktop` file's, lower case with dashes. */
export const GNOME_APP_ID = "dev-blitz-blitz"

/**
 * @typedef {(command: string, args: string[]) => Promise<string>} Run
 *   Runs a program and returns its output. Rejects when it is missing or fails.
 */

/** @type {Run} */
async function runProgram(command, args) {
  const { stdout } = await promisify(execFile)(command, args, {
    encoding: "utf8",
    timeout: 20_000,
    windowsHide: true,
  })
  return stdout
}

/**
 * Compiles the macOS addon.
 * @param {string} output Where to write the `.node` file.
 * @param {string} arch Node's name for the processor, `arm64` or `x64`.
 * @param {Run} [run] Runs the compiler.
 * @throws When Apple's command line tools are missing or the build fails.
 */
export async function buildMacAddon(output, arch, run = runProgram) {
  // Without the tools, macOS answers `clang` with a window offering to install them.
  await run("/usr/bin/xcode-select", ["-p"])
  await run("/usr/bin/clang", [
    "-arch",
    arch === "x64" ? "x86_64" : arch,
    // The oldest macOS Electron runs on.
    "-mmacosx-version-min=13.0",
    "-fobjc-arc",
    "-O2",
    "-Wall",
    "-Werror",
    "-bundle",
    // Node's own functions are found when Blitz loads it.
    "-undefined",
    "dynamic_lookup",
    "-framework",
    "Foundation",
    "-framework",
    "UserNotifications",
    ADDON_SOURCE,
    "-o",
    output,
  ])
}

/**
 * Returns the macOS addon's path, compiling it if this version of it hasn't been yet.
 * @param {string} cacheDirectory Where compiled copies are kept.
 */
async function macAddon(cacheDirectory) {
  if (existsSync(SHIPPED_ADDON)) return SHIPPED_ADDON
  const version = createHash("sha256").update(await readFile(ADDON_SOURCE)).digest("hex").slice(0, 12)
  const addon = join(cacheDirectory, `notification-status-${version}-${process.arch}.node`)
  if (existsSync(addon)) return addon
  await mkdir(cacheDirectory, { recursive: true })
  const partial = `${addon}.${process.pid}`
  try {
    await buildMacAddon(partial, process.arch)
    await rename(partial, addon)
  } finally {
    await rm(partial, { force: true })
  }
  return addon
}

/** @type {Promise<{ status: () => Promise<number> }> | undefined} The loaded addon. */
let loadedMacAddon

/**
 * Asks macOS whether Blitz's notifications are off.
 * @param {string} cacheDirectory Where the compiled addon is kept.
 */
async function blockedOnMac(cacheDirectory) {
  // A failed build isn't tried again until Blitz is reopened.
  loadedMacAddon ??= macAddon(cacheDirectory).then((path) => createRequire(import.meta.url)(path))
  return (await (await loadedMacAddon).status()) === MAC_DENIED
}

/**
 * Reads whether Windows has notifications off, for Blitz or for every app.
 * A switch that was never touched has no value.
 * @param {Run} run Runs `reg`.
 */
async function blockedOnWindows(run) {
  const switches = [
    [`${WINDOWS_KEY}\\Notifications\\Settings\\${WINDOWS_APP_ID}`, "Enabled"],
    [`${WINDOWS_KEY}\\PushNotifications`, "ToastEnabled"],
  ]
  const values = await Promise.all(
    switches.map(([key, name]) => run("reg", ["query", key, "/v", name]).catch(() => ""))
  )
  return values.some((value) => /REG_DWORD\s+0x0\s*$/m.test(value))
}

/**
 * Reads whether GNOME has Blitz's notifications off. Its switch for every app
 * is Do Not Disturb, which is meant to be temporary, so it doesn't count.
 * @param {Run} run Runs `gsettings`.
 * @param {NodeJS.ProcessEnv} environment Names the desktop in use.
 */
async function blockedOnLinux(run, environment) {
  if (!isGnome(environment)) return false
  const path = `/org/gnome/desktop/notifications/application/${GNOME_APP_ID}/`
  const enabled = await run("gsettings", [
    "get",
    `org.gnome.desktop.notifications.application:${path}`,
    "enable",
  ])
  return enabled.trim() === "false"
}

/** Whether the desktop is GNOME or built on it, such as Ubuntu's (`ubuntu:GNOME`). */
function isGnome(environment) {
  return (environment.XDG_CURRENT_DESKTOP ?? "").split(":").includes("GNOME")
}

/**
 * Returns whether the system is known to block Blitz's notifications.
 * @param {{
 *   cacheDirectory: string,
 *   platform?: NodeJS.Platform,
 *   environment?: NodeJS.ProcessEnv,
 *   run?: Run,
 * }} options `cacheDirectory` keeps the compiled macOS addon.
 * @returns {Promise<boolean>} False when they are allowed or it can't be told.
 */
export async function notificationsBlocked({
  cacheDirectory,
  platform = process.platform,
  environment = process.env,
  run = runProgram,
}) {
  try {
    if (platform === "darwin") return await blockedOnMac(cacheDirectory)
    if (platform === "win32") return await blockedOnWindows(run)
    return await blockedOnLinux(run, environment)
  } catch {
    return false
  }
}

/**
 * Opens the system's notification settings, on macOS at Blitz's own page.
 * @param {{
 *   bundleId: string,
 *   openLink: (link: string) => Promise<void>,
 *   platform?: NodeJS.Platform,
 *   open?: (command: string, args: string[]) => void,
 * }} options `bundleId` is this app's on macOS, `openLink` is Electron's
 *   `shell.openExternal`, and `open` starts a program and leaves it running.
 */
export async function openNotificationSettings({
  bundleId,
  openLink,
  platform = process.platform,
  open = openProgram,
}) {
  if (platform === "darwin")
    await openLink(`x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=${bundleId}`)
  else if (platform === "win32") await openLink("ms-settings:notifications")
  // Only offered on GNOME, the one Linux desktop whose switch is read.
  else open("gnome-control-center", ["notifications"])
}

/** Starts a program that outlives Blitz, ignoring one that isn't installed. */
function openProgram(command, args) {
  const child = spawn(command, args, { detached: true, stdio: "ignore" })
  child.on("error", () => undefined)
  child.unref()
}
