"use client"

/**
 * A short label that rolls on to the next one when it changes, such as Copy to
 * Copied or Flip to Next, while the width around it eases to fit. The words
 * themselves change at once, so screen readers and tests see only the new ones.
 */

import { useLayoutEffect, useRef, type ReactNode } from "react"

import { play, prefersStill } from "@/lib/client/motion"
import { cn } from "@/lib/utils"

/**
 * Renders the label.
 * @param text What it says now. It rolls whenever this changes.
 * @param children What to draw instead, when there is more to it than words.
 * @param direction `down` brings the next label from above, for going back or counting down.
 */
export function RollingLabel({
  text,
  children,
  direction = "up",
  className,
}: {
  text: string
  children?: ReactNode
  direction?: "up" | "down"
  className?: string
}) {
  const boxRef = useRef<HTMLSpanElement>(null)
  const nowRef = useRef<HTMLSpanElement>(null)
  /** The label as it was last drawn, with a copy to send away. */
  const last = useRef<{ text: string; width: number; copy: HTMLElement } | undefined>(undefined)

  useLayoutEffect(() => {
    const box = boxRef.current
    const now = nowRef.current
    if (!box || !now) return
    const before = last.current
    // A roll still going would measure as its width part way.
    if (before && before.text !== text)
      for (const animation of [...box.getAnimations(), ...now.getAnimations()]) animation.cancel()
    // To the fraction of a pixel: held at a whole one, words a little wider would be cut to "Fl…".
    const width = Number.parseFloat(getComputedStyle(now).width) || 0
    last.current = { text, width, copy: now.cloneNode(true) as HTMLElement }
    // Nothing to roll from the first time, and nothing to see while hidden.
    if (!before || before.text === text || !before.width || !width || prefersStill()) return

    box.querySelectorAll("[data-leaving]").forEach((old) => old.remove())
    const step = direction === "up" ? 1 : -1
    // The old words leave on a copy, which React knows nothing about and which never outlives the box.
    const { copy } = before
    copy.dataset.leaving = ""
    copy.setAttribute("aria-hidden", "true")
    copy.classList.add("leaving-copy", "pointer-events-none", "absolute", "top-0", "left-0")
    // At the width it had, so a box already smaller doesn't cut the old words short.
    copy.style.cssText = `width:${before.width}px;max-width:none`
    box.append(copy)
    const leaving = play(
      copy,
      [{ opacity: 1, transform: "none" }, { opacity: 0, transform: `translateY(${-9 * step}px)` }],
      { duration: 160, easing: "ease-out" }
    )
    if (leaving) leaving.onfinish = leaving.oncancel = () => copy.remove()
    else copy.remove()
    play(now, [{ opacity: 0, transform: `translateY(${11 * step}px)` }, { opacity: 1, transform: "none" }], {
      duration: 320,
      delay: 40,
    })
    if (Math.abs(width - before.width) > 1) {
      play(box, [{ width: `${before.width}px` }, { width: `${width}px` }], { duration: 320 })
      // The words keep their own width meanwhile, so a box still growing doesn't cut them to "Ne…".
      const held = { width: `${width}px`, maxWidth: "none" }
      play(now, [held, held], { duration: 320 })
    }
  }, [text, direction])

  return (
    <span
      ref={boxRef}
      className={cn(
        "relative inline-block max-w-full min-w-0 overflow-x-clip align-bottom whitespace-nowrap",
        className
      )}
    >
      <span ref={nowRef} className="inline-block max-w-full truncate align-bottom">
        {children ?? text}
      </span>
    </span>
  )
}
