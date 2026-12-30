"use client"

/** A name on one line, cut short to fit, that can still be read in full. */

import { useState } from "react"

import { cn } from "@/lib/utils"

/**
 * Cuts a name to one line. Resting a pointer on it shows all of it, and on a
 * touch screen, which has no pointer to rest, a tap unfolds it and another folds
 * it again. Screen readers always read all of it.
 */
export function CutText({ text, className }: { text: string; className?: string }) {
  /** The name that was unfolded, so another in its place starts folded. */
  const [unfolded, setUnfolded] = useState<string>()
  const open = unfolded === text
  return (
    <span
      title={text}
      onClick={({ currentTarget: { scrollWidth, clientWidth } }) => {
        if (!window.matchMedia("(hover: none)").matches) return
        if (open) setUnfolded(undefined)
        else if (scrollWidth > clientWidth) setUnfolded(text)
      }}
      className={cn(
        "block min-w-0",
        // A computer's header has room for two lines at most.
        open ? "py-1.5 leading-snug break-words md:line-clamp-2 md:py-0" : "truncate",
        className
      )}
    >
      {text}
    </span>
  )
}
