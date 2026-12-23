/**
 * What Settings and the app's notice say about updates: the status the server
 * sends (`lib/server/update-status.ts`) and the plain rules that turn it into
 * one thing to show. The updater itself is `electron/auto-update.mjs`.
 */

/** The parts of installing an update, in order, as the learner reads them. */
export const UPDATE_STEPS = [
  { step: "building", label: "Building, about a minute" },
  { step: "trying", label: "Trying the new version" },
  { step: "waiting", label: "Waiting for replies to finish" },
  { step: "restarting", label: "Restarting, a few seconds" },
] as const

/** What the updater is doing now: looking for an update, or a step of installing one. */
export type UpdatePhase = "checking" | (typeof UPDATE_STEPS)[number]["step"]

/** How the last check ended, in the updater's words (`CheckStatus`). */
export type UpdateOutcome = "up-to-date" | "updated" | "failed" | "skipped" | "offline"

/** The updater's state, without the paths and process details in `state.json`. */
export type UpdateStatus = {
  /** The server's clock, so "4 minutes ago" is right on a phone whose clock isn't. */
  now: string
  /** The build that served this answer. */
  servedId: string
  /** The build the updater last finished installing. */
  release: { id: string; name: string }
  /** Whether a check can be asked for: the updater is running and takes requests. */
  canCheck: boolean
  phase?: { step: UpdatePhase; targetName?: string }
  lastCheck?: {
    status: UpdateOutcome
    at: string
    targetName?: string
    /** Why nothing was installed, for a skipped update only. */
    message?: string
    /** Whether a failed update left a build log, which the desktop app can show. */
    hasLog: boolean
  }
}

/** What the learner asked for from this page, until the updater's state shows it. */
export type PendingCheck = {
  /** The server's time when it passed the request on; unset while it is being sent. */
  requestedAt?: string
}

/** The one thing to say about updates now. */
export type UpdateView =
  | { kind: "checking" }
  | { kind: "updating"; step: Exclude<UpdatePhase, "checking">; targetName?: string; rebuilding: boolean }
  /** `unfinished` when the new build runs only because the old one wouldn't start again. */
  | { kind: "updated"; name: string; rebuilt: boolean; unfinished: boolean }
  | { kind: "unanswered" }
  | { kind: "failed"; targetName?: string }
  | { kind: "offline" }
  | { kind: "skipped"; message: string }
  | { kind: "current"; justChecked: boolean }

/** How long a check counts as "just now". */
const JUST_NOW_MS = 60_000

/** How long the updater has to take a request up, which it does at once unless Blitz is still starting. */
const REQUEST_LIMIT_MS = 60_000

/**
 * Returns whether the updater has taken a request up: it is working, or has
 * finished a check since.
 * @param requestedAt The server's time when it passed the request on.
 */
export function requestTaken(status: UpdateStatus, requestedAt: string): boolean {
  return Boolean(status.phase) || (status.lastCheck?.at ?? "") >= requestedAt
}

/**
 * Returns whether this page still runs an earlier build than the one
 * installed. Not during the restart, which can still be undone.
 * @param loadedId The build that served this page.
 */
export function needsReload(status: UpdateStatus, loadedId: string): boolean {
  return status.release.id !== loadedId && status.phase?.step !== "restarting"
}

/**
 * Returns whether the installed build is one whose update failed: it only runs
 * because the one before it wouldn't start again (`rollBack` in `electron/auto-update.mjs`).
 */
export function updateUnfinished({ lastCheck, release }: UpdateStatus): boolean {
  return lastCheck?.status === "failed" && lastCheck.targetName === release.name
}

/**
 * Picks what to show. Work under way comes first, then an installed update
 * this page hasn't loaded, then how the last check ended.
 * @param loaded The build that served this page.
 * @param pending A check asked for from this page that may not show in `status` yet.
 */
export function updateView(
  status: UpdateStatus,
  loaded: { id: string; name: string },
  pending?: PendingCheck
): UpdateView {
  const { phase, release, lastCheck } = status
  if (phase && phase.step !== "checking")
    return {
      kind: "updating",
      step: phase.step,
      targetName: phase.targetName,
      rebuilding: phase.targetName === release.name,
    }
  if (phase || (pending && !pending.requestedAt)) return { kind: "checking" }
  if (pending?.requestedAt && !requestTaken(status, pending.requestedAt)) {
    // An updater that stopped, or never answers, must not leave this waiting.
    const waited = Date.parse(status.now) - Date.parse(pending.requestedAt)
    return { kind: status.canCheck && waited < REQUEST_LIMIT_MS ? "checking" : "unanswered" }
  }
  if (needsReload(status, loaded.id))
    return {
      kind: "updated",
      name: release.name,
      rebuilt: release.name === loaded.name,
      unfinished: updateUnfinished(status),
    }
  if (lastCheck?.status === "failed") return { kind: "failed", targetName: lastCheck.targetName }
  if (lastCheck?.status === "offline") return { kind: "offline" }
  if (lastCheck?.status === "skipped" && lastCheck.message)
    return { kind: "skipped", message: lastCheck.message }
  return {
    kind: "current",
    justChecked:
      lastCheck?.status === "up-to-date" &&
      Date.parse(status.now) - Date.parse(lastCheck.at) < JUST_NOW_MS,
  }
}

/**
 * Says how long ago something happened, such as `4 minutes ago`.
 * @param at When it happened.
 * @param now The time to count from, from the same clock.
 */
export function timeAgo(at: string, now: string): string {
  const minutes = Math.floor((Date.parse(now) - Date.parse(at)) / 60_000)
  if (!(minutes >= 1)) return "just now"
  const [count, unit] =
    minutes < 60
      ? [minutes, "minute"]
      : minutes < 24 * 60
        ? [Math.floor(minutes / 60), "hour"]
        : [Math.floor(minutes / (24 * 60)), "day"]
  return `${count} ${unit}${count === 1 ? "" : "s"} ago`
}
