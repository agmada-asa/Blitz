"use client"

/** Keeps something on for a moment after it has gone off, for what is still finishing. */

import { useEffect, useState } from "react"

/**
 * @param on Whether it is on.
 * @param ms How long it stays on afterwards, in milliseconds.
 */
export function useStaysOn(on: boolean, ms: number): boolean {
  const [lately, setLately] = useState(on)
  if (on && !lately) setLately(true)
  useEffect(() => {
    if (on || !lately) return
    const timer = window.setTimeout(() => setLately(false), ms)
    return () => window.clearTimeout(timer)
  }, [on, lately, ms])
  return on || lately
}
