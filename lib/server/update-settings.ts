/**
 * Reads and saves whether this Blitz takes Beta updates: every change on
 * `main` instead of only tagged versions (`electron/release-manager.mjs`).
 *
 * The choice is `beta` in the Blitz home's `config.json`, which the updater
 * rereads on every check. It only exists for a Blitz installed from GitHub that
 * follows `main`. The downloaded Mac app updates from published releases, a
 * checkout or test host doesn't update itself, and a home set up to follow
 * another branch takes every change there already.
 */

import { requestUpdate } from "../../electron/auto-update.mjs"
import {
  blitzHome,
  followsVersions,
  readRelease,
  readServerConfig,
  writeServerConfig,
} from "../../electron/release-manager.mjs"

/** Where the running server and its settings are; tests pass their own. */
type UpdateSettingsOptions = {
  /** The folder Next runs from, which is a release when Blitz was installed. */
  directory?: string
  /** The Blitz home that holds `config.json`. */
  home?: string
  /** Asks the updater to check now. */
  checkNow?: (home: string) => Promise<unknown>
}

/** Returns the home's configuration when Beta updates applies to this server. */
async function betaConfig(directory: string, home: string) {
  if (!(await readRelease(directory))) return undefined
  const config = await readServerConfig(home)
  // With Beta updates off, only a home on the release branch follows versions.
  return config && followsVersions({ ...config, beta: false }) ? config : undefined
}

/**
 * Returns whether Beta updates is on.
 * @returns Nothing when this Blitz doesn't have the choice.
 */
export async function readBetaUpdates({
  directory = process.cwd(),
  home = blitzHome(),
}: UpdateSettingsOptions = {}): Promise<boolean | undefined> {
  const config = await betaConfig(directory, home)
  return config && config.beta === true
}

/**
 * Turns Beta updates on or off. Turning it on asks the updater to check
 * straight away. Turning it off changes nothing that is installed: Blitz stays
 * as it is until a version newer than it comes out.
 * @returns False when this Blitz doesn't have the choice, so nothing was saved.
 * @throws When the setting can't be written.
 */
export async function saveBetaUpdates(
  beta: boolean,
  {
    directory = process.cwd(),
    home = blitzHome(),
    checkNow = askUpdater,
  }: UpdateSettingsOptions = {}
): Promise<boolean> {
  const config = await betaConfig(directory, home)
  if (!config) return false
  await writeServerConfig(home, { ...config, beta })
  // If the updater can't be asked, its next check picks the change up.
  if (beta) await checkNow(home).catch(() => undefined)
  return true
}

/** Asks the updater to check now. Windows has no signal for it, so there the check every 15 minutes does it. */
async function askUpdater(home: string): Promise<void> {
  if (process.platform !== "win32") await requestUpdate(home, "settings-changed")
}
