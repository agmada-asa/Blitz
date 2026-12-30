"use client"

/**
 * Looks after the window's own close, minimise and zoom buttons, which the app
 * draws over the page. The Mac app puts them where the page keeps room for them.
 * On Windows and Linux they stay in the top right corner, level with the page's
 * header and in its theme. In a browser there are none, and this does nothing.
 */

import { useTheme } from "next-themes"
import { useEffect } from "react"

/** Where the first button goes, in the page's pixels. */
export type WindowButtonsPlace = { x: number; y: number }

/**
 * Asks the app for something now, and again whenever the page is zoomed, which
 * moves everything on it but the window's buttons.
 * @param ask Only fails while the window is closing, when it no longer matters.
 * @returns A function that stops asking.
 */
function askAtEveryZoom(ask: () => Promise<void>): () => void {
  let scale = window.devicePixelRatio
  const send = () => void ask().catch(() => undefined)
  const onResize = () => {
    if (window.devicePixelRatio === scale) return
    scale = window.devicePixelRatio
    send()
  }
  send()
  window.addEventListener("resize", onResize)
  return () => window.removeEventListener("resize", onResize)
}

/**
 * @param place Where a Mac's go, or null to hide them. Keep each place in a
 *   constant, so the buttons only move when it changes.
 * @param height How tall the top of the page is in its pixels, which the
 *   buttons are in the middle of on Windows and Linux.
 */
export function useWindowButtons(place: WindowButtonsPlace | null, height: number): void {
  useEffect(() => {
    const send = window.blitzDesktop?.placeWindowButtons
    return send && askAtEveryZoom(() => send(place))
  }, [place])

  const { resolvedTheme } = useTheme()
  useEffect(() => {
    const send = window.blitzDesktop?.setWindowControls
    // The theme isn't known until the page has loaded.
    return send && resolvedTheme ? askAtEveryZoom(() => send(resolvedTheme === "dark", height)) : undefined
  }, [resolvedTheme, height])

  // macOS takes the buttons away in full screen, so the page stops keeping room for them.
  // On Windows and Linux the browser tells the page's CSS itself.
  useEffect(
    () =>
      window.blitzDesktop?.onFullScreen?.((fullScreen) =>
        document.documentElement.toggleAttribute("data-window-buttons", !fullScreen)
      ),
    []
  )
}
