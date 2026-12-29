"use client"

/**
 * Keeps something on the page for a moment after it has been closed, so it can
 * leave rather than vanish.
 */

import { useEffect, useState } from "react"

/**
 * @param value What is open, or null once it is closed.
 * @param ms How long it stays after closing, in milliseconds.
 * @returns What to draw, and whether it is only there to leave.
 */
export function useLingering<Value>(
  value: Value | null,
  ms: number
): { shown: Value | null; leaving: boolean } {
  const [last, setLast] = useState(value)
  if (value !== null && value !== last) setLast(value)

  useEffect(() => {
    if (value !== null || last === null) return
    const timer = window.setTimeout(() => setLast(null), ms)
    return () => window.clearTimeout(timer)
  }, [value, last, ms])

  return { shown: value ?? last, leaving: value === null && last !== null }
}
