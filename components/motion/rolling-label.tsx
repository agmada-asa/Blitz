"use client"

/**
 * A short label that rolls on to the next one when it changes, such as Copy to
 * Copied or Flip to Next, while the width around it eases to fit. The words
 * themselves change at once, so screen readers and tests see only the new ones.
 */

import { useLayoutEffect, useRef } from "react"

import { play, prefersStill } from "@/lib/client/motion"
import { cn } from "@/lib/utils"

/**
 * Renders the label.
 * @param text What it says now.
 * @param direction `down` brings the next label from above, for going back or counting down.
 */
export function RollingLabel({
  text,
  direction = "up",
  className,
}: {
  text: string
  direction?: "up" | "down"
  className?: string
}) {
  const boxRef = useRef<HTMLSpanElement>(null)
  const nowRef = useRef<HTMLSpanElement>(null)
  const last = useRef<{ text: string; width: number } | undefined>(undefined)

  useLayoutEffect(() => {
    const box = boxRef.current
    const now = nowRef.current
    if (!box || !now) return
    const before = last.current
    const width = now.offsetWidth
    last.current = { text, width }
    // Nothing to roll from the first time, and nothing to see while hidden.
    if (!before || before.text === text || !before.width || !width || prefersStill()) return

    for (const animation of box.getAnimations()) animation.cancel()
    box.querySelectorAll("[data-leaving]").forEach((ghost) => ghost.remove())
    const step = direction === "up" ? 1 : -1
    // The old words leave on a copy, which React knows nothing about and which never outlives the box.
    const ghost = document.createElement("span")
    ghost.textContent = before.text
    ghost.dataset.leaving = ""
    ghost.setAttribute("aria-hidden", "true")
    ghost.className = "pointer-events-none absolute inset-y-0 left-0 whitespace-nowrap"
    box.append(ghost)
    const leaving = play(
      ghost,
      [{ opacity: 1, transform: "none" }, { opacity: 0, transform: `translateY(${-9 * step}px)` }],
      { duration: 160, easing: "ease-out" }
    )
    if (leaving) leaving.onfinish = leaving.oncancel = () => ghost.remove()
    else ghost.remove()
    play(now, [{ opacity: 0, transform: `translateY(${11 * step}px)` }, { opacity: 1, transform: "none" }], {
      duration: 320,
      delay: 40,
    })
    if (Math.abs(width - before.width) > 1)
      play(box, [{ width: `${Math.min(before.width, box.parentElement?.clientWidth ?? before.width)}px` }, { width: `${box.offsetWidth}px` }], { duration: 320 })
  }, [text, direction])

  return (
    <span ref={boxRef} className={cn("relative inline-block max-w-full min-w-0 overflow-x-clip align-bottom whitespace-nowrap", className)}>
      <span ref={nowRef} className="inline-block max-w-full truncate align-bottom">
        {text}
      </span>
    </span>
  )
}
