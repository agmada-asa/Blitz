"use client"

/**
 * Home's summary of the learner's day for the app's screens. It subscribes to
 * the finished days and to today apart (see `convex/progress.ts`), so an answer
 * or a new minute reads only today, and joins them here.
 */

import { useQuery, type ConvexReactClient } from "convex/react"
import { useMemo, useState } from "react"

import { api } from "@/convex/_generated/api"
import { useMinuteClock } from "@/hooks/use-minute-clock"
import { localDayStart, summarizeToday } from "@/lib/progress"

/**
 * Returns today's summary in the shape of `api.progress.today`, or undefined
 * while it loads. `dueConcepts` is counted only up to one review session, so
 * `review.waiting` is always 0; a screen that shows the whole backlog needs
 * `api.progress.today`.
 */
export function useToday() {
  // Days follow the learner's local midnight.
  const [tzOffsetMinutes] = useState(() => new Date().getTimezoneOffset())
  const now = useMinuteClock()
  const dayStart = localDayStart(now, tzOffsetMinutes)
  const history = useQuery(api.progress.todayHistory, { dayStart, tzOffsetMinutes })
  const live = useQuery(api.progress.todayLive, { dayStart, now })
  return useMemo(
    () => (history && live ? summarizeToday(history, live, tzOffsetMinutes, now) : undefined),
    [history, live, tzOffsetMinutes, now]
  )
}

/** Reads the same summary once, outside a subscription. */
export async function loadToday(convex: ConvexReactClient) {
  const tzOffsetMinutes = new Date().getTimezoneOffset()
  const now = Date.now()
  const dayStart = localDayStart(now, tzOffsetMinutes)
  const [history, live] = await Promise.all([
    convex.query(api.progress.todayHistory, { dayStart, tzOffsetMinutes }),
    convex.query(api.progress.todayLive, { dayStart, now }),
  ])
  return summarizeToday(history, live, tzOffsetMinutes, now)
}
