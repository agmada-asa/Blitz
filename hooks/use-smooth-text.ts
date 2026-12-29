"use client"

/**
 * Shows a reply a phrase at a time while it is being written. Its text arrives
 * from the server in lumps; this evens them out, and catches up quickly when a
 * lot is waiting. A reply that was already there is shown whole.
 */

import { useEffect, useMemo, useRef, useState } from "react"

import { prefersStill } from "@/lib/client/motion"
import { nextStop, revealStops } from "@/lib/reveal-text"

/** The time between phrases, in milliseconds. */
const STEP_MS = 85

/** How long the server may say nothing before a phrase that hasn't ended is shown as it is, in milliseconds. */
const QUIET_MS = 700

/**
 * @param text What has been written so far.
 * @param streaming Whether more is coming.
 * @returns What to show of it, and whether there is more to come, which goes on
 *   for a moment after the writing has ended.
 */
export function useSmoothText(text: string, streaming: boolean): { shown: string; writing: boolean } {
  /** How much of which text is on screen. */
  const [place, setPlace] = useState({ text, length: text.length })
  /** The text the server has been quiet since. */
  const [quietAt, setQuietAt] = useState<string>()
  const steppedAt = useRef(0)

  // An answer that was replaced, or taken back to an earlier point, isn't being written on from here.
  const carriesOn = text === place.text || text.startsWith(place.text.slice(0, place.length))
  const length = carriesOn ? Math.min(place.length, text.length) : text.length
  if (text !== place.text) setPlace({ text, length })

  const isFinal = !streaming || quietAt === text
  const stops = useMemo(() => (length < text.length ? revealStops(text, isFinal) : []), [text, length, isFinal])

  useEffect(() => {
    if (length >= text.length) return
    // Nobody is watching a tab that is out of sight, and its timers run slowly.
    const next = prefersStill() || document.hidden ? text.length : nextStop(stops, length)
    if (next <= length) return
    const timer = window.setTimeout(
      () => {
        steppedAt.current = performance.now()
        setPlace((current) => (current.text === text ? { text, length: next } : current))
      },
      Math.max(0, steppedAt.current + STEP_MS - performance.now())
    )
    return () => window.clearTimeout(timer)
  }, [text, length, stops])

  useEffect(() => {
    if (!streaming) return
    const timer = window.setTimeout(() => setQuietAt(text), QUIET_MS)
    return () => window.clearTimeout(timer)
  }, [text, streaming])

  return { shown: text.slice(0, length), writing: streaming || length < text.length }
}
