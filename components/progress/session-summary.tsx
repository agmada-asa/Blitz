"use client"

/**
 * What a lesson session added up to: XP, sections, questions and time, how
 * each topic went and how strong it is now, and where today's goal and streak
 * stand. Shown when the learner ends a session.
 */

import { useQuery } from "convex/react"

import { strengthStyle } from "@/components/practice/strength-style"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useLastResult } from "@/hooks/use-last-result"
import { useMinuteClock } from "@/hooks/use-minute-clock"
import { streakMessage } from "@/lib/progress"
import { cn } from "@/lib/utils"

/**
 * Formats a duration in minutes.
 * @param ms Elapsed milliseconds.
 * @returns For example "14 min", or "<1 min".
 */
function minutes(ms: number): string {
  const value = Math.round(ms / 60_000)
  return value < 1 ? "<1 min" : `${value} min`
}

/**
 * Longest span shown as time spent. A session left open for longer than this
 * was not all study time.
 */
const MAX_TIMED_SPAN_MS = 12 * 60 * 60 * 1000

/**
 * Renders the summary of one unit's session. Reactive, so an answer recorded
 * while it is open is counted straight away.
 * @param since When the session started, in milliseconds since the epoch.
 */
export function SessionSummary({
  projectId,
  unitId,
  since,
}: {
  projectId: string
  unitId: string
  since: number
}) {
  const now = useMinuteClock()
  const latest = useQuery(api.progress.sessionSummary, {
    projectId: projectId as Id<"projects">,
    unitId: unitId as Id<"units">,
    since,
    tzOffsetMinutes: new Date().getTimezoneOffset(),
    now,
  })
  // It loads again every minute, so the last summary stays up meanwhile.
  const summary = useLastResult(latest, `${projectId}:${unitId}:${since}`)

  if (summary === undefined)
    return (
      <div className="space-y-4" role="status" aria-label="Loading your session">
        <Skeleton className="h-14" />
        <Skeleton className="h-10" />
      </div>
    )

  const spent = (summary.lastActivityAt ?? now) - since
  const stats = [
    { label: "XP", value: String(summary.xp) },
    ...(summary.sections
      ? [{ label: summary.sections === 1 ? "Section" : "Sections", value: String(summary.sections) }]
      : []),
    ...(summary.answered
      ? [{ label: "Correct", value: `${summary.correct} of ${summary.answered}` }]
      : []),
    ...(spent <= MAX_TIMED_SPAN_MS ? [{ label: "Time", value: minutes(Math.max(0, spent)) }] : []),
  ]
  const { today } = summary

  return (
    <div className="space-y-6">
      <dl className="flex flex-wrap gap-x-9 gap-y-4">
        {stats.map((stat) => (
          <div key={stat.label} className="flex flex-col-reverse">
            <dt className="text-[15px] text-muted-foreground">{stat.label}</dt>
            <dd className="font-heading text-2xl font-semibold tabular-nums">{stat.value}</dd>
          </div>
        ))}
      </dl>

      <div>
        <div className="flex items-baseline justify-between gap-3">
          <p className="font-medium">Today</p>
          <p className="text-muted-foreground tabular-nums">
            {today.xp} of {today.goal} XP
          </p>
        </div>
        <Progress
          value={Math.min(100, (today.xp / Math.max(1, today.goal)) * 100)}
          aria-label={`${today.xp} of ${today.goal} XP today`}
          className="mt-2 h-1.5 [&_[data-slot=progress-indicator]]:bg-brand"
        />
        <p className="mt-2 text-muted-foreground">{streakMessage(today.streak, today.xp, today.goal)}</p>
      </div>

      {summary.concepts.length ? (
        <div>
          <h3 className="font-medium">Topics</h3>
          <ul className="mt-1 divide-y divide-border">
            {summary.concepts.map((concept) => (
              <li key={concept.conceptId} className="flex items-center justify-between gap-4 py-2.5">
                <span className="min-w-0 break-words">{concept.title}</span>
                <span className="flex shrink-0 items-center gap-3 text-muted-foreground">
                  <span className="tabular-nums">
                    {concept.correct} of {concept.answered}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className={cn("size-2 rounded-full", strengthStyle[concept.strength].dot)}
                    />
                    {strengthStyle[concept.strength].label}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}
