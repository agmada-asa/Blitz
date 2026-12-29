"use client"

/**
 * Glides a page to its new middle when a pane opens or closes beside it. The
 * page takes its new width at once, so its words wrap only one time, and then
 * travels from where its middle used to be.
 */

import { useLayoutEffect, useRef, type RefObject } from "react"

import { play } from "@/lib/client/motion"

/**
 * @param ref The page beside the pane.
 * @param open Whether the pane is open. Only a change in it moves the page.
 */
export function useCentreGlide(ref: RefObject<HTMLElement | null>, open: boolean): void {
  const last = useRef<{ open: boolean; width: number } | undefined>(undefined)
  // Runs after every render, so the width before a change is always a recent one.
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const width = element.clientWidth
    const before = last.current
    last.current = { open, width }
    if (!before || before.open === open || !before.width || !width || before.width === width) return
    play(element, [{ transform: `translateX(${(before.width - width) / 2}px)` }, { transform: "none" }], {
      duration: 350,
    })
  })
}
