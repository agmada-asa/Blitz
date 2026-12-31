"use client"

/**
 * Whether the window has room to keep a side pane open beside the page. Below
 * that, the source reader and the learning pane open over the page instead.
 */

import { useSyncExternalStore } from "react"

/** Matches a window with that room: Tailwind's `lg`. */
const ROOM = "(min-width: 1024px)"

/** Follows the window across that width. */
function subscribe(callback: () => void): () => void {
  const media = window.matchMedia(ROOM)
  media.addEventListener("change", callback)
  return () => media.removeEventListener("change", callback)
}

/** Reads whether the window has the room now. */
function hasRoom(): boolean {
  return window.matchMedia(ROOM).matches
}

/** Uses the narrow layout until the browser can say how wide its window is. */
function serverHasRoom(): boolean {
  return false
}

/** Returns whether a side pane fits beside the page, and redraws the caller when that changes. */
export function useSidePaneRoom(): boolean {
  return useSyncExternalStore(subscribe, hasRoom, serverHasRoom)
}
