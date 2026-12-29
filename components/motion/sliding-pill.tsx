"use client"

/**
 * The background behind the chosen one of a row of choices. Put it first inside
 * whichever choice is on, and it slides over from the one that was on before.
 * The choice needs `relative` and `isolate`, so the pill sits behind its words.
 */

import { useCarried } from "@/hooks/use-carried"
import { cn } from "@/lib/utils"

/**
 * Renders the background.
 * @param group Names the row, so its pill only ever comes from the same row.
 */
export function SlidingPill({ group, className }: { group: string; className?: string }) {
  const ref = useCarried<HTMLSpanElement>(`pill:${group}`, "stretch")
  return (
    <span
      ref={ref}
      aria-hidden="true"
      className={cn("pointer-events-none absolute inset-0 -z-10 rounded-full bg-background", className)}
    />
  )
}
