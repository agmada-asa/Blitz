"use client"

/**
 * Closes a page part's side pane as its tab is left on a phone. There the pane
 * is a sheet that makes the page around it unreachable, so one left open in a
 * hidden tab would block the tab that took its place. On a computer the pane
 * sits beside its own tab and stays open for when the learner comes back.
 */

import { useEffect } from "react"

/**
 * Runs `close` when `active` turns false on a screen too narrow for the pane.
 * @param active Whether the tab holding the pane is showing.
 * @param close Closes the pane; must keep its identity between renders.
 */
export function useCloseWhenHidden(active: boolean, close: () => void): void {
  useEffect(() => {
    if (!active && !window.matchMedia("(min-width: 1024px)").matches) close()
  }, [active, close])
}
