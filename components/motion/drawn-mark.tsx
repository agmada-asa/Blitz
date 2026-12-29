/** A tick or a cross that draws itself, for something that has just been settled. */

import { cn } from "@/lib/utils"

/** The strokes of each mark, in a 12 by 12 box. */
const STROKES = {
  tick: ["M2.2 6.4 4.8 9 9.8 3.2"],
  cross: ["M3 3 9 9", "M9 3 3 9"],
}

/**
 * Renders the mark in the colour around it. Say what it means in words nearby.
 * @param still Shows it finished, for something settled before this was drawn.
 * @param delay Waits this long before it starts, in milliseconds.
 */
export function DrawnMark({
  kind,
  still = false,
  delay = 0,
  className,
}: {
  kind: keyof typeof STROKES
  still?: boolean
  delay?: number
  className?: string
}) {
  return (
    <svg viewBox="0 0 12 12" fill="none" aria-hidden="true" className={cn("size-3 shrink-0", className)}>
      {STROKES[kind].map((path, index) => (
        <path
          key={path}
          d={path}
          pathLength={1}
          stroke="currentColor"
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={still ? undefined : "draw-mark"}
          style={index || delay ? { animationDelay: `${delay + index * 120}ms` } : undefined}
        />
      ))}
    </svg>
  )
}
