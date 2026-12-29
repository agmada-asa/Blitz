"use client"

/**
 * One question of a run of them. As it takes over from the one before, that one
 * leaves to the left and this one's parts follow in from the right. The first of
 * a run just appears, as the page around it is already arriving.
 */

import { useLayoutEffect, useRef, type ReactNode } from "react"

import { play } from "@/lib/client/motion"

/** How soon one has to take over from another to be the next, in milliseconds. */
const SAME_CHANGE_MS = 60

/** The one that has just gone: a copy, where it was, and when. */
let gone: { copy: HTMLElement; left: number; top: number; width: number; at: number } | undefined

/** Renders the step. Give it a new `key`, or its parent one, for each. */
export function NextStep({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const step = ref.current
    if (!step) return
    /** Whether it has been on screen. In development React also takes each one away and puts it back at once. */
    let arrived = false
    const arriving = window.requestAnimationFrame(() => {
      arrived = true
    })
    const before = gone
    gone = undefined
    if (before && performance.now() - before.at < SAME_CHANGE_MS) {
      const { copy } = before
      const { left, top } = step.getBoundingClientRect()
      copy.setAttribute("aria-hidden", "true")
      copy.inert = true
      copy.classList.add("leaving-copy")
      // Keys look for the options of the question on screen, which this no longer is.
      copy.querySelectorAll("[data-quiz-option], [data-quiz-check]").forEach((part) => {
        part.removeAttribute("data-quiz-option")
        part.removeAttribute("data-quiz-check")
      })
      copy.style.cssText = `position:absolute;pointer-events:none;left:${before.left - left}px;top:${before.top - top}px;width:${before.width}px`
      const parts = [...step.children]
      step.append(copy)
      const leaving = play(
        copy,
        [
          { opacity: 1, transform: "none" },
          { opacity: 0, transform: "translateX(-44px)" },
        ],
        { duration: 160, easing: "ease-in" }
      )
      if (leaving) leaving.onfinish = leaving.oncancel = () => copy.remove()
      else copy.remove()
      parts.forEach((part, index) =>
        play(
          part,
          [
            { opacity: 0, transform: "translateX(60px)" },
            { opacity: 1, transform: "none" },
          ],
          { duration: 500, delay: 130 + index * 40 }
        )
      )
    }
    return () => {
      window.cancelAnimationFrame(arriving)
      if (!arrived) return
      // React runs this while the step is still on the page.
      const { left, top, width } = step.getBoundingClientRect()
      if (width) gone = { copy: step.cloneNode(true) as HTMLElement, left, top, width, at: performance.now() }
    }
  }, [])

  return (
    <div ref={ref} className="relative">
      {children}
    </div>
  )
}
