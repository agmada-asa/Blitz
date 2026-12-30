/**
 * Finds which released version of Blitz is running, for the What's new tour.
 *
 * A Blitz on Beta updates counts as the last version it was built after, so a
 * feature is only introduced once the version it belongs to is out. A checkout
 * or test host has no version, and `BLITZ_RELEASE_VERSION` gives it one to try
 * the tour with.
 */

import { readServerState } from "../../electron/auto-update.mjs"
import { readBundle } from "../../electron/bundle.mjs"
import { blitzHome, readRelease } from "../../electron/release-manager.mjs"

/** Where the running server and its state are; tests pass their own. */
type ReleaseVersionOptions = {
  /** The folder Next runs from: a release, or the build inside the downloaded Mac app. */
  directory?: string
  /** The Blitz home that holds `run/state.json`. */
  home?: string
  /** The version to use instead, whatever is running. */
  override?: string
}

/**
 * Returns the released version, such as `1.5.0`.
 * @returns Nothing for a checkout, and while an update is still switching over.
 */
export async function readReleaseVersion({
  directory = process.cwd(),
  home = blitzHome(),
  override = process.env.BLITZ_RELEASE_VERSION?.trim(),
}: ReleaseVersionOptions = {}): Promise<string | undefined> {
  if (override) return override
  const bundle = readBundle(directory)
  if (bundle) return bundle.version
  const [served, state] = await Promise.all([readRelease(directory), readServerState(home)])
  // The state names the version of the release it describes, which isn't this one during a switch-over.
  if (!served || state?.release?.id !== served.id) return undefined
  return state.release.version ?? state.release.baseVersion
}
