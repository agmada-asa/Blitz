"use client"

/** Uses a `lazyModule` from a component: fetches it when wanted, or ahead of time when the page is quiet. */

import { useEffect, useState, useSyncExternalStore } from "react"

import { lazyAttempt, type LazyModule, type LazyStatus } from "@/lib/client/lazy-module"

/**
 * Fetches a module once it is wanted.
 * @param lazy The module to fetch.
 * @param wanted Whether something on screen needs it now.
 * @returns The module once it has arrived, whether the last try failed, and a way to try again.
 */
export function useLazyModule<Module>(lazy: LazyModule<Module>, wanted: boolean) {
  const [attempt] = useState(() => lazyAttempt(lazy))
  const status = useSyncExternalStore(attempt.subscribe, attempt.status, (): LazyStatus => "idle")
  const loaded = lazy.loaded()

  // The outcome isn't a dependency: only closing and opening again starts over.
  useEffect(() => {
    if (!wanted) return
    attempt.start()
    return attempt.stop
  }, [attempt, wanted])

  return { loaded, failed: status === "failed" && !loaded, retry: attempt.retry }
}

/**
 * Fetches a module once the page has nothing better to do, so it opens at once
 * later, even if the connection has dropped by then. A failure here is left for
 * the real opening to report.
 */
export function usePreloadWhenIdle<Module>(lazy: LazyModule<Module>): void {
  useEffect(() => {
    /** Starts the download, ignoring a failure. */
    const preload = () => void lazy.load().catch(() => undefined)
    // Safari has no idle callback.
    if (!window.requestIdleCallback) {
      const timer = window.setTimeout(preload, 2_000)
      return () => window.clearTimeout(timer)
    }
    const request = window.requestIdleCallback(preload, { timeout: 5_000 })
    return () => window.cancelIdleCallback(request)
  }, [lazy])
}
