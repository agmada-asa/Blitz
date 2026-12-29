"use client"

/**
 * Opens and closes something by its height, so what sits below glides instead
 * of jumping. What is inside stays mounted until it has finished closing.
 */

import { useEffect, useState, type ReactNode } from "react"

import { cn } from "@/lib/utils"

/** A little over the close itself, so what is inside goes even if the browser never reports the end. */
const CLOSED_AFTER_MS = 420

/**
 * Renders the fold.
 * @param open Whether it is open. One that is open from the start doesn't animate.
 * @param appear Opens it as it is first shown, for something that has just been added.
 */
export function Fold({
  open,
  appear = false,
  className,
  children,
}: {
  open: boolean
  appear?: boolean
  className?: string
  children: ReactNode
}) {
  const [present, setPresent] = useState(open)
  // Whether this has been closed before: only then, or when asked, does opening start from nothing.
  const [folded, setFolded] = useState(appear || !open)
  if (open && !present) setPresent(true)
  if (!open && !folded) setFolded(true)

  useEffect(() => {
    if (open || !present) return
    const timer = window.setTimeout(() => setPresent(false), CLOSED_AFTER_MS)
    return () => window.clearTimeout(timer)
  }, [open, present])

  if (!present) return null
  return (
    <div
      inert={!open}
      className={cn(
        "grid transition-[grid-template-rows,opacity] duration-400 ease-out motion-reduce:transition-none",
        open ? "grid-rows-[1fr]" : "grid-rows-[0fr] opacity-0",
        open && folded && "starting:grid-rows-[0fr] starting:opacity-0",
        className
      )}
    >
      {/* Clipped with a little room around it, so focus rings still show. */}
      <div className="min-h-0 min-w-0 overflow-clip [overflow-clip-margin:4px]">{children}</div>
    </div>
  )
}
