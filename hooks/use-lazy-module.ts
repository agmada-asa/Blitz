"use client"

/** Uses a `lazyModule` from a component: fetches it when wanted, or ahead of time when the page is quiet. */

import { useCallback, useEffect, useState } from "react"

import type { LazyModule } from "@/lib/client/lazy-module"

/**
 * Fetches a module once it is wanted.
 * @param lazy The module to fetch.
 * @param wanted Whether something on screen needs it now.
 * @returns The module once it has arrived, whether the last try failed, and a way to try again.
 */
export function useLazyModule<Module>(lazy: LazyModule<Module>, wanted: boolean) {
  const [, setArrivals] = useState(0)
  const [failed, setFailed] = useState(false)
  const loaded = lazy.loaded()

  useEffect(() => {
    if (!wanted || failed || lazy.loaded()) return
    let current = true
    lazy.load().then(
      () => current && setArrivals((count) => count + 1),
      () => current && setFailed(true)
    )
    return () => {
      current = false
      // Closing after a failure and opening again is another try.
      setFailed(false)
    }
  }, [lazy, wanted, failed])

  /** Tries the download again. */
  const retry = useCallback(() => setFailed(false), [])
  return { loaded, failed: failed && !loaded, retry }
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
