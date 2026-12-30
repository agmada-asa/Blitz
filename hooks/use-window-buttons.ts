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
    const send = window.blitzDesktop?.placeWindowButtons
    if (!send) return
    let scale = window.devicePixelRatio
    /** Asks for the place. It only fails while the window is closing, when it no longer matters. */
    const ask = () => void send(place).catch(() => undefined)
    /** Asks again once the page is zoomed, which moves everything on it but the buttons. */
    const onResize = () => {
      if (window.devicePixelRatio === scale) return
      scale = window.devicePixelRatio
      ask()
    }
    ask()
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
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
