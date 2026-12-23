"use client"

/**
 * Follows the updater from a page (`GET /api/updates`), and reloads the page
 * into a new build. Settings and the update notice share it, so both agree on
 * which build this page runs.
 */

import { useCallback, useEffect, useState } from "react"

import type { UpdateStatus } from "@/lib/update-status"

/** The build a page runs, and what to call it. */
export type LoadedBuild = { id: string; name: string }

/** How often to look whether Blitz is back from its restart. */
const RESTART_POLL_MS = 1_000

/** How long to wait for Blitz to come back from its restart before reloading anyway. */
const RELOAD_WAIT_MS = 60_000

/** The build that served this page, from the first status it saw. A reload starts over. */
let loadedBuild: LoadedBuild | undefined

/** Returns the build that answered a status request; its name is unknown during a restart. */
function servedBuild(status: UpdateStatus): LoadedBuild {
  const { servedId, release } = status
  return { id: servedId, name: release.id === servedId ? release.name : "" }
}

/**
 * Asks the server what the updater is doing.
 * @returns Null for a Blitz that doesn't update itself.
 * @throws When Blitz doesn't answer, as during an update's restart.
 */
async function fetchStatus(): Promise<UpdateStatus | null> {
  const response = await fetch("/api/updates", {
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) throw new Error("Blitz didn't answer")
  return ((await response.json()) as { status: UpdateStatus | null }).status
}

/**
 * Keeps the updater's status current: every `busyMs` during a check or
 * update, every `idleMs` otherwise, and as soon as the page is looked at again.
 * While Blitz doesn't answer, the last status stays. Stops on a Blitz that
 * doesn't update itself.
 * @param initial The status the page was rendered with, if it was.
 * @returns The status, the build this page runs, and a function that looks now.
 */
export function useUpdateStatus(
  { idleMs, busyMs }: { idleMs: number; busyMs: number },
  initial?: UpdateStatus
) {
  const [status, setStatus] = useState<UpdateStatus | null | undefined>(initial)
  const [loaded, setLoaded] = useState(() => loadedBuild ?? (initial && servedBuild(initial)))

  /** Looks once. A failed look changes nothing; the next one follows soon. */
  const refresh = useCallback(async () => {
    try {
      const next = await fetchStatus()
      if (next) {
        loadedBuild ??= servedBuild(next)
        setLoaded(loadedBuild)
      }
      setStatus(next)
    } catch {
      // Blitz is restarting, or the connection dropped.
    }
  }, [])

  useEffect(() => {
    // Before the first request, which an update could finish ahead of.
    if (initial) loadedBuild ??= servedBuild(initial)
  }, [initial])

  const stopped = status === null
  const wait = status?.phase ? busyMs : idleMs
  useEffect(() => {
    if (stopped) return
    let active = true
    let timer: number | undefined
    /** Looks, then plans the next look, so slow answers never overlap. */
    const look = async () => {
      await refresh()
      if (active) timer = window.setTimeout(look, wait)
    }
    /** Catches up when the learner comes back to a page whose timers were slowed. */
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh()
    }
    timer = window.setTimeout(look, initial ? wait : 0)
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      active = false
      window.clearTimeout(timer)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [initial, refresh, stopped, wait])

  return { status: status ?? undefined, loaded, refresh }
}

/**
 * Asks the updater to check now.
 * @param retry Tries again a version that failed.
 * @returns The server's time when it asked, for `PendingCheck`.
 * @throws When the updater can't be asked.
 */
export async function requestCheck(retry: boolean): Promise<string> {
  const response = await fetch("/api/updates/check", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ retry }),
  })
  if (!response.ok) throw new Error("Couldn't check for updates")
  return ((await response.json()) as { requestedAt: string }).requestedAt
}

/**
 * Reloads the page once Blitz answers. An update that changes the background
 * server restarts it a second time, and a reload then would show the
 * browser's error page.
 */
export async function reloadIntoUpdate(): Promise<void> {
  const deadline = Date.now() + RELOAD_WAIT_MS
  while (Date.now() < deadline) {
    try {
      await fetchStatus()
      break
    } catch {
      await new Promise((resolve) => window.setTimeout(resolve, RESTART_POLL_MS))
    }
  }
  window.location.reload()
}
