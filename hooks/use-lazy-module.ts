"use client"

/** Uses a `lazyModule` from a component, fetching it as soon as the component is on screen. */

import { useEffect, useSyncExternalStore } from "react"

import { keepLoading, type LazyModule } from "@/lib/client/lazy-module"

/**
 * Fetches a module when the component mounts, and keeps trying until it arrives.
 * @param lazy The module to fetch.
 * @returns The module once it has arrived, and whether downloading it is failing.
 */
export function useLazyModule<Module>(lazy: LazyModule<Module>) {
  const loaded = useSyncExternalStore(lazy.subscribe, lazy.loaded, () => undefined)
  const failed = useSyncExternalStore(lazy.subscribe, lazy.failed, () => false)
  useEffect(() => keepLoading(lazy, window), [lazy])
  return { loaded, failed }
}
