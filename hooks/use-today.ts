"use client"

/**
 * Home's summary of the learner's day for the app's screens. It subscribes to
 * the finished days and to today apart (see `convex/progress.ts`), so an answer
 * or a new minute reads only today, and joins them here. The last answers are
 * remembered in this browser, for the Library to open with.
 */

import { useQuery, type ConvexReactClient } from "convex/react"
import { useEffect, useMemo, useState, useSyncExternalStore } from "react"

import { api } from "@/convex/_generated/api"
import { useLastResult } from "@/hooks/use-last-result"
import { useMinuteClock } from "@/hooks/use-minute-clock"
import { lastTodaySummary, readLastToday, saveLastToday } from "@/lib/client/last-today"
import { localDayStart, summarizeToday } from "@/lib/progress"

/**
 * Returns today's summary in the shape of `api.progress.today`, or undefined
 * until it first loads; each new minute keeps the last summary until its own
 * arrives. `dueConcepts` is counted only up to one review session, so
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
  const summary = useMemo(
    () => (history && live ? summarizeToday(history, live, tzOffsetMinutes, now) : undefined),
    [history, live, tzOffsetMinutes, now]
  )
  useEffect(() => {
    if (history && live) saveLastToday({ history, live, tzOffsetMinutes })
  }, [history, live, tzOffsetMinutes])
  // The finished summary is kept, not its two halves: at midnight they can
  // arrive apart, and joining different days would count some XP on the wrong one.
  return useLastResult(summary, "today")
}

/** Follows nothing: the remembered answers only matter until the live ones arrive. */
const neverChanges = () => () => undefined

/**
 * Returns today's summary as `useToday` does, but starts with the one this
 * browser last had, brought up to the current day, while the live one loads.
 * What was studied on another device since is missing for that moment, so use it
 * only to show the figures, never to decide something from the first of them.
 */
export function useTodayAtOnce(): ReturnType<typeof useToday> {
  const today = useToday()
  const now = useMinuteClock()
  // The server has no storage, so the page is first drawn without it and then again with it.
  const saved = useSyncExternalStore(neverChanges, readLastToday, () => null)
  const waiting = today === undefined
  const last = useMemo(
    () =>
      waiting
        ? lastTodaySummary<NonNullable<ReturnType<typeof useToday>>["resume"]>(saved, new Date().getTimezoneOffset(), now)
        : undefined,
    [waiting, saved, now]
  )
  return today ?? last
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
