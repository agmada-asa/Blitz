/**
 * Verifies how Blitz tells that the system blocks its notifications. The last
 * tests use the real registry, GNOME settings and macOS compiler, each on its
 * own system, and put back what they change.
 */

import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import {
  buildMacAddon,
  GNOME_APP_ID,
  notificationsBlocked,
  openNotificationSettings,
  WINDOWS_APP_ID,
} from "../electron/notification-status.mjs"

const cacheDirectory = join(tmpdir(), "blitz-unused")
const GNOME = { XDG_CURRENT_DESKTOP: "ubuntu:GNOME" }

/** Answers `reg query` for the values given, and fails for the rest as `reg` does. */
function registry(values: Record<string, string>) {
  return async (_command: string, args: string[]) => {
    const found = Object.entries(values).find(([end]) => `${args[1]}\\${args[3]}`.endsWith(end))
    if (!found) throw new Error("The system was unable to find the specified registry key or value.")
    return `\r\n${args[1]}\r\n    ${args[3]}    REG_DWORD    ${found[1]}\r\n\r\n`
  }
}

test("Windows counts Blitz's own switch and the one for every app", async () => {
  /** Asks with these registry values. */
  const blocked = (values: Record<string, string>) =>
    notificationsBlocked({ cacheDirectory, platform: "win32", run: registry(values) })
  assert.equal(await blocked({}), false)
  assert.equal(await blocked({ "electron.app.Blitz\\Enabled": "0x1", ToastEnabled: "0x1" }), false)
  assert.equal(await blocked({ "electron.app.Blitz\\Enabled": "0x0" }), true)
  assert.equal(await blocked({ ToastEnabled: "0x0" }), true)
})

test("Linux reads GNOME's switch for Blitz and guesses nothing elsewhere", async () => {
  /** Asks on a desktop whose `gsettings` prints this. */
  const blocked = (output: string, environment: Record<string, string>) =>
    notificationsBlocked({
      cacheDirectory,
      platform: "linux",
      environment: environment as unknown as NodeJS.ProcessEnv,
      run: async () => output,
    })
  assert.equal(await blocked("false\n", GNOME), true)
  assert.equal(await blocked("true\n", GNOME), false)
  assert.equal(await blocked("false\n", { XDG_CURRENT_DESKTOP: "KDE" }), false)
  assert.equal(await blocked("false\n", {}), false)
})

test("a system that can't be asked counts as not blocked", async () => {
  /** Fails like a missing program. */
  const run = async () => {
    throw new Error("ENOENT")
  }
  for (const platform of ["win32", "linux"] as const)
    assert.equal(
      await notificationsBlocked({
        cacheDirectory,
        platform,
        environment: GNOME as unknown as NodeJS.ProcessEnv,
        run,
      }),
      false
    )
})

test("the button opens each system's notification settings", async () => {
  const opened: string[] = []
  for (const platform of ["darwin", "win32", "linux"] as const)
    await openNotificationSettings({
      bundleId: "dev.blitz.app",
      platform,
      openLink: async (link: string) => void opened.push(link),
      open: (command: string, args: string[]) => void opened.push([command, ...args].join(" ")),
    })
  assert.deepEqual(opened, [
    "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=dev.blitz.app",
    "ms-settings:notifications",
    "gnome-control-center notifications",
  ])
})

test("the real Windows registry", { skip: process.platform !== "win32" }, async (t) => {
  const key = `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings\\${WINDOWS_APP_ID}`
  if (spawnSync("reg", ["query", key, "/v", "Enabled"]).status === 0)
    return t.skip("This computer already has a choice for Blitz.")
  const before = await notificationsBlocked({ cacheDirectory })
  try {
    execFileSync("reg", ["add", key, "/v", "Enabled", "/t", "REG_DWORD", "/d", "0", "/f"])
    assert.equal(await notificationsBlocked({ cacheDirectory }), true)
  } finally {
    spawnSync("reg", ["delete", key, "/v", "Enabled", "/f"])
  }
  assert.equal(await notificationsBlocked({ cacheDirectory }), before)
})

test("the real GNOME settings", { skip: process.platform !== "linux" }, async (t) => {
  const schema = `org.gnome.desktop.notifications.application:/org/gnome/desktop/notifications/application/${GNOME_APP_ID}/`
  const current = spawnSync("gsettings", ["get", schema, "enable"], { encoding: "utf8" })
  if (current.status !== 0) return t.skip("GNOME's settings aren't installed.")
  if (current.stdout.trim() !== "true") return t.skip("Blitz is already off here.")
  const environment = { ...process.env, ...GNOME }
  assert.equal(await notificationsBlocked({ cacheDirectory, environment }), false)
  try {
    execFileSync("gsettings", ["set", schema, "enable", "false"])
    assert.equal(await notificationsBlocked({ cacheDirectory, environment }), true)
  } finally {
    spawnSync("gsettings", ["reset", schema, "enable"])
  }
})

test("the macOS addon builds for both processors and loads", { skip: process.platform !== "darwin" }, async (t) => {
  if (spawnSync("/usr/bin/xcode-select", ["-p"]).status !== 0)
    return t.skip("Apple's command line tools aren't installed.")
  const directory = await mkdtemp(join(tmpdir(), "blitz-addon-"))
  try {
    await Promise.all(["arm64", "x64"].map((arch) => buildMacAddon(join(directory, `${arch}.node`), arch)))
    const addon = createRequire(import.meta.url)(join(directory, `${process.arch}.node`))
    // Plain Node.js isn't an app, so macOS has no answer for it.
    assert.equal(await addon.status(), -1)
    assert.equal(await notificationsBlocked({ cacheDirectory: directory }), false)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
