"use client"

/**
 * A pane beside a page grows out of the window's right edge as it opens, and
 * goes back into it as it closes, with the page taking up the rest throughout.
 * This says when that is happening; `app/navigation.css` has how it looks.
 *
 * Widths only move then. Dragging the pane's edge or resizing the window
 * changes them too, and has to be followed at once.
 */

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react"

import { holdLine } from "@/lib/client/hold-line"

/** How long a pane takes to open and close, in milliseconds. Matches `--pane-in` and `--pane-out`. */
const PANE_MS = { in: 520, out: 360 }

/** How long a pane stays drawn once it has been closed, in milliseconds: until its last frame has shown. */
export const PANE_LEAVE_MS = PANE_MS.out + 40

/**
 * @param open Whether the pane is open. Each change in it is a move.
 * @param findPage Finds the page beside the pane. What is being read in it stays at the same height.
 *   Nothing is held there when it finds none, as while the page is scrolling by itself.
 * @returns Whether the pane is on its way in or out.
 */
export function usePaneMotion(open: boolean, findPage: () => Element | null | undefined): boolean {
  const [state, setState] = useState({ open, moving: false })
  // As it is drawn, so the move starts with the change.
  if (state.open !== open) setState({ open, moving: true })
  useEffect(() => {
    if (!state.moving) return
    const timer = window.setTimeout(
      () => setState((current) => ({ ...current, moving: false })),
      (state.open ? PANE_MS.in : PANE_MS.out) + 40
    )
    return () => window.clearTimeout(timer)
  }, [state])

  const wasOpen = useRef(open)
  const findPageNow = useEffectEvent(findPage)
  useLayoutEffect(() => {
    if (wasOpen.current === open) return
    wasOpen.current = open
    const page = findPageNow()
    if (page instanceof HTMLElement) return holdLine(page, (open ? PANE_MS.in : PANE_MS.out) + 60)
  }, [open])

  return state.moving
}
