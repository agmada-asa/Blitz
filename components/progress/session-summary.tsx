"use client"

/**
 * The end-of-session screen shared by drills and Teach: what the session
 * added up to (XP, questions, sections, time), how each concept went and how
 * strong it is now, and where today's goal and streak stand. Callers supply
 * the heading and the next actions, and set `celebrate` for a finished unit.
 */

import { useQuery } from "convex/react"
import { useId, type CSSProperties, type ReactNode } from "react"

import { strengthStyle } from "@/components/practice/practice-hub"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useLastResult } from "@/hooks/use-last-result"
import { useMinuteClock } from "@/hooks/use-minute-clock"
import { COMBO_START, streakMessage } from "@/lib/progress"
import { cn } from "@/lib/utils"

/** Props for a session summary. */
type SessionSummaryProps = {
  /** Module the session belongs to; omit for Review, which mixes modules. */
  projectId?: string
  /** Limits the summary to one unit. */
  unitId?: string
  /** When the session started, in milliseconds since the epoch. */
  since: number
  /** Small label above the heading, such as "Drill complete". */
  eyebrow: string
  /** Heading; defaults to the score, or the sections taught when nothing was answered. */
  title?: string
  /** Extra content after the concept list, such as missed questions to ask about. */
  children?: ReactNode
  /** Next actions, shown last. */
  actions?: ReactNode
  /** Heading level, so the summary nests correctly in its page. */
  headingLevel?: "h1" | "h2"
  /** Plays a one-off entrance for a finished unit: the heading scales in over a burst of dots. */
  celebrate?: boolean
}

/** Angle and distance of each dot in the completion burst. */
const BURST_DOTS = Array.from({ length: 10 }, (_, index) => ({
  angle: index * 36,
  distance: index % 2 ? 44 : 64,
}))

/**
 * Brand-coloured dots that fly out from behind a heading once, when it mounts.
 * Pure decoration, hidden from assistive technology; the motion is CSS only
 * and is removed under reduced motion.
 */
function CompletionBurst() {
  return (
    <span
      aria-hidden="true"
      className="summary-burst pointer-events-none absolute top-1/2 left-6 -z-10 size-0"
    >
      {BURST_DOTS.map((dot) => (
        <span
          key={dot.angle}
          className="summary-burst-dot absolute -m-0.75 size-1.5 rounded-full bg-brand"
          style={
            {
              "--burst-angle": `${dot.angle}deg`,
              "--burst-distance": `${dot.distance}px`,
            } as CSSProperties
          }
        />
      ))}
    </span>
  )
}

/**
 * Formats a duration as minutes for the stats row.
 * @param ms Elapsed milliseconds.
 * @returns For example "14 min", or "<1 min".
 */
function minutes(ms: number): string {
  const value = Math.round(ms / 60_000)
  return value < 1 ? "<1 min" : `${value} min`
}

/**
 * Longest span shown as time spent. A unit taught over several days started
 * long before its summary, so the gap since then is not study time.
 */
const MAX_TIMED_SPAN_MS = 12 * 60 * 60 * 1000

/**
 * Renders the summary for a session that started at `since`. Reactive, so an
 * answer recorded while it is open is counted straight away.
 */
export function SessionSummary({
  projectId,
  unitId,
  since,
  eyebrow,
  title,
  children,
  actions,
  headingLevel = "h2",
  celebrate = false,
}: SessionSummaryProps) {
  const now = useMinuteClock()
  const latest = useQuery(api.progress.sessionSummary, {
    ...(projectId ? { projectId: projectId as Id<"projects"> } : {}),
    ...(unitId ? { unitId: unitId as Id<"units"> } : {}),
    since,
    tzOffsetMinutes: new Date().getTimezoneOffset(),
    now,
  })
  // It loads again every minute, so the last summary stays up, with the buttons a chat was opened from.
  const summary = useLastResult(latest, `${projectId ?? ""}:${unitId ?? ""}:${since}`)
  const Heading = headingLevel
  // Sections inside the summary sit one level below its heading.
  const Subheading = headingLevel === "h1" ? "h2" : "h3"
  // Teach can show this summary in the page and in a dialog at once.
  const titleId = useId()

  if (summary === undefined)
    return (
      <div className="space-y-4" aria-label="Loading your session summary">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-9 w-2/3" />
        <div className="grid grid-cols-3 gap-2">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      </div>
    )

  const heading =
    title ??
    (summary.answered
      ? `${summary.correct} of ${summary.answered} correct`
      : summary.sections
        ? `${summary.sections} ${summary.sections === 1 ? "section" : "sections"} taught`
        : "No answers yet this session")
  const spent = (summary.lastActivityAt ?? now) - since
  const stats = [
    { label: "XP earned", value: `+${summary.xp}` },
    ...(summary.sections
      ? [
          {
            label: summary.sections === 1 ? "Section" : "Sections",
            value: String(summary.sections),
          },
        ]
      : []),
    ...(summary.answered
      ? [
          {
            label: "Correct",
            value: `${Math.round((summary.correct / summary.answered) * 100)}%`,
          },
        ]
      : []),
    ...(summary.bestRun >= COMBO_START
      ? [{ label: "Best run", value: `${summary.bestRun} in a row` }]
      : []),
    ...(spent <= MAX_TIMED_SPAN_MS
      ? [{ label: "Time", value: minutes(Math.max(0, spent)) }]
      : []),
  ]
  const { today } = summary
  const streakText = streakMessage(today.streak, today.xp, today.goal)
  // Concepts one to three right answers from strong are worth one more go.
  const nearlyStrong = summary.concepts
    .filter((concept) => concept.toStrong > 0 && concept.toStrong <= 3)
    .sort((a, b) => a.toStrong - b.toStrong)
    .slice(0, 2)

  return (
    <section aria-labelledby={titleId}>
      <p className="text-xs font-medium text-brand">{eyebrow}</p>
      {/* `isolate` keeps the burst behind the heading text but above the card. */}
      <div className="relative isolate">
        {celebrate ? <CompletionBurst /> : null}
        <Heading
          id={titleId}
          className={cn(
            "mt-1 font-heading text-3xl font-semibold tracking-tight text-balance",
            celebrate && "summary-title-in"
          )}
        >
          {heading}
        </Heading>
      </div>

      <dl
        className={cn(
          "mt-5 grid gap-2",
          stats.length > 3 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3"
        )}
      >
        {stats.map((stat) => (
          <div
            key={stat.label}
            className="rounded-xl border border-border bg-card px-3 py-2.5"
          >
            <dt className="text-xs text-muted-foreground">{stat.label}</dt>
            <dd className="mt-0.5 font-heading text-xl font-semibold tabular-nums">
              {stat.value}
            </dd>
          </div>
        ))}
      </dl>

      <div className="mt-5">
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <p className="font-medium">Today</p>
          <p className="text-muted-foreground tabular-nums">
            {today.xp} of {today.goal} XP
          </p>
        </div>
        <Progress
          value={Math.min(100, (today.xp / Math.max(1, today.goal)) * 100)}
          aria-label={`${today.xp} of ${today.goal} XP today`}
          className="mt-2 h-2 [&_[data-slot=progress-indicator]]:bg-brand"
        />
        <p className="mt-2 text-sm text-muted-foreground">{streakText}</p>
      </div>

      {summary.concepts.length ? (
        <div className="mt-6">
          <Subheading className="text-sm font-medium">Topics</Subheading>
          <ul className="mt-2 divide-y divide-border rounded-xl border border-border bg-card">
            {summary.concepts.map((concept) => (
              <li
                key={concept.conceptId}
                className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm"
              >
                <span className="min-w-0 break-words">{concept.title}</span>
                <span className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
                  <span className="tabular-nums">
                    {concept.correct} of {concept.answered}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className={cn(
                        "size-2 rounded-full",
                        strengthStyle[concept.strength].dot
                      )}
                    />
                    {strengthStyle[concept.strength].label}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {nearlyStrong.length ? (
        <ul className="mt-3 space-y-1 text-sm text-muted-foreground">
          {nearlyStrong.map((concept) => (
            <li key={concept.conceptId}>
              {concept.toStrong === 1
                ? "One more right answer"
                : `${concept.toStrong} more right answers in a row`}{" "}
              and <span className="font-medium text-foreground">{concept.title}</span> is
              strong.
            </li>
          ))}
        </ul>
      ) : null}

      {children}

      {actions ? (
        <div className="mt-6 flex flex-wrap gap-2">{actions}</div>
      ) : null}
    </section>
  )
}
