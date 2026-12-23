"use client"

/**
 * The clock of a timed test or exam paper: `useCountdown` counts down to a
 * deadline and reports when it passes, and `Countdown` shows the time left in
 * the page's header. Both are based on the deadline rather than on ticks, so a
 * sleeping computer or a background tab never gains time.
 */

import { useEffect, useRef, useState } from "react"

import { cn } from "@/lib/utils"

/** Time left at which the clock turns red. */
const LAST_MINUTES_MS = 60_000

/** Formats remaining time as m:ss, or h:mm:ss for an hour or more. */
function formatClock(milliseconds: number): string {
  const total = Math.ceil(milliseconds / 1_000)
  const hours = Math.floor(total / 3_600)
  const minutes = Math.floor((total % 3_600) / 60)
  const seconds = String(total % 60).padStart(2, "0")
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`
}

/** Returns the time warning to announce once, or an empty string. */
function timeWarning(milliseconds: number | null): string {
  if (milliseconds === null || milliseconds <= 0) return ""
  if (milliseconds <= 60_000) return "1 minute left."
  if (milliseconds <= 5 * 60_000) return "5 minutes left."
  if (milliseconds <= 10 * 60_000) return "10 minutes left."
  return ""
}

/**
 * Counts down to a deadline.
 * @param deadlineAt When time runs out, or undefined while no clock is running.
 * @param onEnd Called once per deadline when it passes, including straight
 *   away when it already has, as on returning to an old paper.
 * @returns Milliseconds left, or null until the first tick.
 */
export function useCountdown(deadlineAt: number | undefined, onEnd: () => void): number | null {
  const [now, setNow] = useState<number | null>(null)
  const latestEnd = useRef(onEnd)
  useEffect(() => {
    latestEnd.current = onEnd
  })

  useEffect(() => {
    if (deadlineAt === undefined) return
    let interval = 0
    /** Updates the clock, and stops it at the deadline. */
    const tick = (): void => {
      setNow(Date.now())
      if (Date.now() < deadlineAt) return
      window.clearInterval(interval)
      latestEnd.current()
    }
    const first = window.setTimeout(tick, 0)
    interval = window.setInterval(tick, 1_000)
    return () => {
      window.clearTimeout(first)
      window.clearInterval(interval)
    }
  }, [deadlineAt])

  return now === null || deadlineAt === undefined ? null : Math.max(0, deadlineAt - now)
}

/**
 * Shows the time left in a header, and announces the last ten, five and one
 * minutes to screen readers.
 * @param remaining Milliseconds left, from `useCountdown`.
 */
export function Countdown({ remaining }: { remaining: number | null }) {
  return (
    <>
      <p
        role="timer"
        aria-live="off"
        className={cn(
          "px-2 font-heading text-xl font-semibold tabular-nums",
          remaining !== null && remaining <= LAST_MINUTES_MS && "text-destructive"
        )}
      >
        <span className="sr-only">Time left: </span>
        {remaining === null ? (
          <span aria-hidden="true" className="opacity-0">
            0:00
          </span>
        ) : (
          formatClock(remaining)
        )}
      </p>
      <p className="sr-only" aria-live="polite">
        {timeWarning(remaining)}
      </p>
    </>
  )
}
