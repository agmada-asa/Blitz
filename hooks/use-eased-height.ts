"use client"

/**
 * Eases something from the height it had to the height it has once what is in it
 * has been swapped, so the dialog or page around it glides to its new size.
 */

import { useLayoutEffect, useRef, type RefObject } from "react"

import { play } from "@/lib/client/motion"

/**
 * @param showing What is in it now. Its height only eases when this changes, so
 *   something being typed in or dragged larger is never held back.
 * @returns The ref of the element, whose height must be left to its content.
 */
export function useEasedHeight<Element extends HTMLElement>(showing: unknown): RefObject<Element | null> {
  const ref = useRef<Element>(null)
  /** Its height as last drawn, part way through easing or not. */
  const height = useRef(0)
  const easing = useRef<Animation>(undefined)
  const shown = useRef(showing)

  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(() => {
      height.current = element.offsetHeight
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    if (shown.current === showing) return
    shown.current = showing
    // Once what was there has gone too, but still before anything is painted.
    queueMicrotask(() => {
      const element = ref.current
      if (!element) return
      const from = height.current
      easing.current?.cancel()
      const to = element.offsetHeight
      if (!from || !to || Math.abs(to - from) < 1) return
      // Clipped with a little room around it, so focus rings still show.
      const clipped = { overflow: "clip", overflowClipMargin: "4px" }
      easing.current = play(element, [
        { height: `${from}px`, ...clipped },
        { height: `${to}px`, ...clipped },
      ])
    })
  }, [showing])

  return ref
}
