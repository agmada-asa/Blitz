"use client"

/** Whether the window is wide enough to keep a panel beside the page. */

import { useSyncExternalStore } from "react"

/** The width from which a side panel sits beside the page. */
const WIDE = "(min-width: 1024px)"

/** Subscribes to the window crossing that width. */
function subscribe(callback: () => void): () => void {
  const media = window.matchMedia(WIDE)
  media.addEventListener("change", callback)
  return () => media.removeEventListener("change", callback)
}

/** Reads whether the window is that wide now. */
function getSnapshot(): boolean {
  return window.matchMedia(WIDE).matches
}

/** Keeps the initial render in the narrow layout until the client loads. */
function getServerSnapshot(): boolean {
  return false
}

/** Returns true while the window can show a panel beside the page. */
export function useWideScreen(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}
