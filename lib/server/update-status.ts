/**
 * Reads what the updater is doing, for Settings › Updates and the notice shown
 * after an update, and passes on the learner's request to check.
 *
 * The updater runs in another process, the background server or the desktop
 * app, and writes `run/state.json` (`electron/auto-update.mjs`). Only a Blitz
 * installed from GitHub has one: the downloaded Mac app updates itself through
 * Electron, and a checkout or test host doesn't update.
 */

import {
  isUpdaterProcess,
  readServerState,
  releaseName,
  requestUpdate,
  shortCommit,
} from "../../electron/auto-update.mjs"
import { blitzHome, readRelease, readServerConfig } from "../../electron/release-manager.mjs"
import type { UpdateOutcome, UpdatePhase, UpdateStatus } from "../update-status.ts"

/** The updater's own names for its phases, in `run/state.json`. */
const PHASES: Record<string, UpdatePhase> = {
  checking: "checking",
  building: "building",
  "trying the new version": "trying",
  "waiting for replies to finish": "waiting",
  switching: "restarting",
}

/** Where the running server and its state are; tests pass their own. */
type UpdateStatusOptions = {
  /** The folder Next runs from, which is a release when Blitz was installed. */
  directory?: string
  /** The Blitz home that holds `run/state.json`. */
  home?: string
  /** The operating system; Windows can't signal the updater. */
  platform?: NodeJS.Platform
}

/**
 * Returns the updater's state without paths, process IDs or error output.
 * @returns Nothing when this Blitz doesn't update itself.
 */
export async function readUpdateStatus({
  directory = process.cwd(),
  home = blitzHome(),
  platform = process.platform,
}: UpdateStatusOptions = {}): Promise<UpdateStatus | undefined> {
  const [served, config, state] = await Promise.all([
    readRelease(directory),
    readServerConfig(home),
    readServerState(home),
  ])
  if (!served || !config || !state?.release) return undefined
  // An updater that was killed leaves its last phase behind.
  const running = isUpdaterProcess(state)
  const step = running && state.phase ? PHASES[state.phase.name] : undefined
  const { lastCheck } = state
  return {
    now: new Date().toISOString(),
    servedId: served.id,
    release: { id: state.release.id, name: releaseName(state.release) },
    canCheck: running && platform !== "win32",
    phase: step && { step, targetName: state.phase?.targetName },
    lastCheck: lastCheck && {
      status: lastCheck.status as UpdateOutcome,
      at: lastCheck.at,
      // Checks recorded before names were kept only have the commit.
      targetName: lastCheck.targetName ?? (lastCheck.target && shortCommit(lastCheck.target)),
      message: lastCheck.status === "skipped" ? lastCheck.message : undefined,
      hasLog: Boolean(lastCheck.logPath),
    },
  }
}

/**
 * Asks the updater to check now.
 * @param retry Tries again a version that failed, which a check leaves alone for a day. Only checks when the last one didn't fail.
 * @returns When it was asked, to tell its answer from an earlier check's, or
 *   nothing when this Blitz can't be asked.
 * @throws When the updater stopped before it could be asked.
 */
export async function askForUpdate(
  retry: boolean,
  options: UpdateStatusOptions = {}
): Promise<string | undefined> {
  const status = await readUpdateStatus(options)
  if (!status?.canCheck) return undefined
  const requestedAt = new Date().toISOString()
  // A page can be out of date: once Blitz has recovered, a rebuild would only restart it for nothing.
  const failed = status.lastCheck?.status === "failed"
  await requestUpdate(options.home ?? blitzHome(), retry && failed ? "rebuild" : "check")
  return requestedAt
}
