"use client"

/**
 * Shows a scroller's bar only while it is being scrolled. The system decides how
 * a plain bar looks, and with a mouse connected macOS keeps it on screen in a
 * grey track. The `fading-scrollbar` class in `app/globals.css` draws it instead.
 */

import { useCallback, useEffect, useRef, type RefObject } from "react"

/** How long the bar stays after the last scroll, in milliseconds. */
const LINGER = 900

/**
 * Drives the bar of a scroller that has the `fading-scrollbar` class.
 *
 * @param scrollerRef - The scroller.
 * @returns Shows the bar and starts its wait to fade again. Call it for each scroll
 *   that should show it. It never changes, and draws nothing in React.
 */
export function useFadingScrollbar(scrollerRef: RefObject<HTMLElement | null>): () => void {
  const timerRef = useRef<number>(undefined)

  useEffect(() => () => window.clearTimeout(timerRef.current), [])

  return useCallback((): void => {
    const scroller = scrollerRef.current
    if (!scroller) return
    scroller.dataset.scrolling = ""
    window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => delete scroller.dataset.scrolling, LINGER)
  }, [scrollerRef])
}
