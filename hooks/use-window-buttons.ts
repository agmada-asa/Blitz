"use client"

/**
 * Puts the window's own close, minimise and zoom buttons where the page keeps
 * room for them. Only the Mac app draws them over the page; everywhere else
 * this does nothing, and the Blitz logo has their place.
 */

import { useEffect } from "react"

/** Where the first button goes, in the page's pixels. */
export type WindowButtonsPlace = { x: number; y: number }

/**
 * @param place Where they go, or null to hide them. Keep each place in a
 *   constant, so the buttons only move when it changes.
 */
export function useWindowButtons(place: WindowButtonsPlace | null): void {
  useEffect(() => {
    // Moving them only fails while the window is closing, when it no longer matters.
    window.blitzDesktop?.placeWindowButtons?.(place)?.catch(() => undefined)
  }, [place])

  // macOS takes the buttons away in full screen, so the page stops keeping room for them.
  useEffect(
    () =>
      window.blitzDesktop?.onFullScreen?.((fullScreen) =>
        document.documentElement.toggleAttribute("data-window-buttons", !fullScreen)
      ),
    []
  )
}
