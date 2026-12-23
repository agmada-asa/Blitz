"use client"

/**
 * The first row of Settings › Updates: the version this Blitz runs, what the
 * updater is doing, and the button that goes with it. The Blitz menu's Check
 * for updates opens Settings here, so a check always shows straight away.
 */

import { useState, useSyncExternalStore } from "react"

import { SettingRow } from "@/components/settings/setting-row"
import { Button } from "@/components/ui/button"
import { CheckIcon, LoadingIcon } from "@/components/ui/icon"
import { reloadIntoUpdate, requestCheck, useUpdateStatus } from "@/lib/client/update-status"
import { cn } from "@/lib/utils"
import {
  timeAgo,
  UPDATE_STEPS,
  type PendingCheck,
  type UpdateStatus,
  type UpdateView,
  updateView,
} from "@/lib/update-status"

/** How often to look: each step as it starts, and otherwise soon enough to catch a check started from the menu. */
const POLL = { idleMs: 1_500, busyMs: 1_000 }

/** Whether this page is in the desktop app, which can show a build log in the file manager. */
const appCanShowLog = () => Boolean(window.blitzDesktop?.showBuildLog)

/** The app a page is in never changes, so there is nothing to listen to. */
const noChanges = () => () => undefined

/**
 * Says what `view` means, in one or two short sentences.
 * @param status The status the view came from, for its version and times.
 */
function describeView(view: UpdateView, status: UpdateStatus): string {
  const { release, lastCheck, now } = status
  switch (view.kind) {
    case "checking":
      return "Checking for updates…"
    case "updating":
      if (view.rebuilding) return `Rebuilding ${release.name}`
      return view.targetName ? `Updating to ${view.targetName}` : "Updating"
    case "unanswered":
      return "Blitz didn’t answer the check. Try again in a minute."
    case "updated":
      if (view.unfinished)
        return `Blitz is running ${view.name}, but the update didn’t finish. Reload to use it for now.`
      return view.rebuilt
        ? "Blitz was rebuilt. Reload to use the new build."
        : `Blitz updated to ${view.name}. Reload to see it.`
    case "failed":
      return view.targetName && view.targetName !== release.name
        ? `Blitz couldn’t update to ${view.targetName}, so it’s still on ${release.name}. It tries again within a day.`
        : "Blitz couldn’t finish updating. It tries again on its own."
    case "offline":
      return "Couldn’t check for updates. Check your internet connection."
    case "skipped":
      return view.message
    case "current":
      if (view.justChecked) return "You have the newest version. Checked just now."
      return `${lastCheck ? `Checked ${timeAgo(lastCheck.at, now)}. ` : ""}Blitz also checks every 15 minutes.`
  }
}

/** Returns the colour of the dot beside an outcome, or nothing when there is no news. */
function outcomeColour(view: UpdateView): string | undefined {
  if (view.kind === "failed") return "bg-destructive"
  if (view.kind === "offline" || view.kind === "unanswered") return "bg-warning"
  if (view.kind === "updated" && view.unfinished) return "bg-warning"
  if (view.kind === "updated" || (view.kind === "current" && view.justChecked)) return "bg-success"
  return undefined
}

/** Lists an update's steps: ticks for the finished ones, and the current one in bold. */
function UpdateSteps({ current }: { current: string }) {
  const position = UPDATE_STEPS.findIndex(({ step }) => step === current)
  return (
    <div className="pb-4 text-[15px] leading-snug text-muted-foreground">
      <ol className="space-y-1.5">
        {UPDATE_STEPS.map(({ step, label }, index) => (
          <li
            key={step}
            aria-current={index === position ? "step" : undefined}
            className={cn(
              "flex items-center gap-2",
              index === position && "font-medium text-foreground"
            )}
          >
            <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center">
              {index < position ? (
                <CheckIcon className="size-4" />
              ) : index === position ? (
                <LoadingIcon className="size-4 animate-spin motion-reduce:animate-none" />
              ) : (
                <span className="size-1 rounded-full bg-current opacity-60" />
              )}
            </span>
            {label}
            {index < position ? <span className="sr-only">(done)</span> : null}
          </li>
        ))}
      </ol>
      <p className="mt-2.5">You can keep studying while it updates.</p>
    </div>
  )
}

/**
 * Renders the row and follows the updater while it is on screen.
 * @param initial The status the page was rendered with.
 */
export function UpdateStatusRow({ initial }: { initial: UpdateStatus }) {
  const { status = initial, loaded, refresh } = useUpdateStatus(POLL, initial)
  const [pending, setPending] = useState<PendingCheck>()
  const [error, setError] = useState("")
  const [reloading, setReloading] = useState(false)

  const appShowsLogs = useSyncExternalStore(noChanges, appCanShowLog, () => false)

  const view = updateView(status, loaded ?? { id: status.servedId, name: status.release.name }, pending)
  const working = view.kind === "checking" || view.kind === "updating"

  /**
   * Asks for a check, showing it from the click on.
   * @param retry Tries again a version that failed.
   */
  async function check(retry: boolean) {
    if (working) return
    setError("")
    setPending({})
    try {
      setPending({ requestedAt: await requestCheck(retry) })
      await refresh()
    } catch {
      setPending(undefined)
      setError("Couldn’t check for updates. Try again in a minute.")
    }
  }

  return (
    <div className="border-b border-border">
      <SettingRow
        stack
        title={`Blitz ${status.release.name}`}
        detail={
          <span role="status" className="flex items-start gap-2">
            {view.kind === "checking" ? (
              <LoadingIcon
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 animate-spin motion-reduce:animate-none"
              />
            ) : outcomeColour(view) ? (
              <span
                aria-hidden="true"
                className={cn("mt-1.5 size-2 shrink-0 rounded-full", outcomeColour(view))}
              />
            ) : null}
            <span className="min-w-0">{describeView(view, status)}</span>
          </span>
        }
      >
        <div className="flex shrink-0 flex-wrap gap-2">
          {view.kind === "updated" ? (
            <Button
              variant="brand"
              size="pill-sm"
              disabled={reloading}
              onClick={() => {
                setReloading(true)
                void reloadIntoUpdate()
              }}
            >
              {reloading ? "Reloading…" : "Reload now"}
            </Button>
          ) : status.canCheck && view.kind !== "updating" ? (
            // Stays focusable during a check, so keyboard focus isn't lost.
            <Button
              variant="secondary"
              size="pill-sm"
              aria-disabled={working}
              className="aria-disabled:cursor-default aria-disabled:opacity-50"
              onClick={() => void check(view.kind === "failed")}
            >
              {["failed", "offline", "unanswered"].includes(view.kind) ? "Try again" : "Check for updates"}
            </Button>
          ) : null}
          {view.kind === "failed" && status.lastCheck?.hasLog && appShowsLogs ? (
            <Button
              variant="secondary"
              size="pill-sm"
              onClick={() => void window.blitzDesktop?.showBuildLog?.()}
            >
              Show build log
            </Button>
          ) : null}
        </div>
      </SettingRow>
      {view.kind === "updating" ? <UpdateSteps current={view.step} /> : null}
      {error ? (
        <p role="alert" className="pb-4 text-[15px] text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}
