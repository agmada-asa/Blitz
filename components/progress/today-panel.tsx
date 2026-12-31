"use client"

/**
 * Today's study summary at the top of the Library: the streak, today's XP
 * against the daily goal, the last seven days, and the two ways to continue:
 * the lesson last open, and Review.
 */

import Link from "next/link"
import { useEffect, useState } from "react"

import { SegmentedBar, pathSegments } from "@/components/progress/progress-path"
import { useIconsShown } from "@/components/projects/icon-visibility"
import { ProjectIcon } from "@/components/projects/project-icon"
import { ArrowRightIcon, CheckIcon, SnowflakeIcon, ZapIcon } from "@/components/ui/icon"
import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useTodayAtOnce } from "@/hooks/use-today"
import { streakMessage } from "@/lib/progress"
import { cn } from "@/lib/utils"

/** Set once a Today panel has shown today's goal as met in this page session, so the streak bolt glows only the first time. */
let goalMetSeen = false

/** Formats a `YYYY-MM-DD` key as a short weekday label. */
function weekday(day: string, style: "narrow" | "long"): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, {
    weekday: style,
    timeZone: "UTC",
  })
}

/** Formats a `YYYY-MM-DD` key as a weekday with its date, such as "Wednesday 18 November". */
function longDate(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  })
}

/** Describes the next review session: how long it is, or that nothing has to be reviewed yet. */
function reviewDetail(due: boolean, count: number, minutes: number): string {
  if (!due) return "Questions from your projects"
  return `${count} ${count === 1 ? "question" : "questions"} from your projects, about ${minutes} ${minutes === 1 ? "minute" : "minutes"}`
}

/**
 * Renders the Today panel above the projects. Renders nothing for a learner
 * who has not studied yet, so the page opens on their projects. It opens on the
 * figures it last had; its placeholder shows only when there are none.
 */
export function TodayPanel() {
  const summary = useTodayAtOnce()
  // Decided once per mount. The glow class then stays on while the goal is met, so it plays once and never restarts.
  const [glowArmed] = useState(() => !goalMetSeen)
  const goalMet = summary?.streak.todayMet ?? false
  const showIcon = useIconsShown("projects")
  useEffect(() => {
    if (goalMet) goalMetSeen = true
  }, [goalMet])

  if (summary === undefined)
    return (
      <section aria-busy="true" aria-label="Today">
        <Skeleton className="h-10 w-56 max-w-full rounded-xl" />
        <Skeleton className="mt-3 h-5 w-40 rounded-lg" />
        <Skeleton className="mt-7 h-60 w-full rounded-[20px]" />
      </section>
    )

  const studied = summary.week.some((entry) => entry.xp > 0) || summary.streak.current > 0
  if (!summary.resume && !summary.dueConcepts && !studied) return null

  const resume = summary.resume
  const resumeTaught = new Set(resume?.taughtSectionIds ?? [])

  return (
    <section aria-label="Today">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-4 md:gap-x-6">
        <div className="min-w-0">
          <h2 className="flex items-center gap-1.5 font-heading text-[26px] leading-[1.1] font-semibold tracking-[-0.028em] md:gap-3 md:text-[40px]">
            <ZapIcon
              aria-hidden="true"
              className={cn(
                "-ml-1 size-[0.8em] shrink-0",
                summary.streak.current ? "text-brand" : "text-muted-foreground",
                glowArmed && goalMet && "goal-met-glow"
              )}
            />
            {summary.streak.current ? `${summary.streak.current}-day streak` : "No streak yet"}
          </h2>
          <p className="mt-1.5 text-base text-muted-foreground">{longDate(summary.today)}</p>
        </div>
        <DailyGoal
          xp={summary.todayXp}
          goal={summary.goal}
          freezes={summary.streak.freezes}
          message={streakMessage(summary.streak, summary.todayXp, summary.goal)}
        />
      </div>

      <div className="mt-5.5 grid grid-cols-1 gap-3 md:mt-7.5 md:grid-cols-[minmax(0,1fr)_272px]">
        <div className="flex min-w-0 flex-col gap-3">
          {resume ? (
            <Link
              href={`/projects/${encodeURIComponent(resume.projectId)}/learn/${encodeURIComponent(resume.unitId)}`}
              aria-label={`Continue ${resume.unitTitle}, ${resume.projectTitle}. ${resume.detail}`}
              className="group flex flex-1 items-center gap-3.5 rounded-[20px] bg-brand/11 p-4.5 transition-colors hover:bg-brand/16 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:gap-6 md:px-6 md:py-5.5"
            >
              {showIcon ? (
                <ProjectIcon
                  project={{
                    _id: resume.projectId,
                    title: resume.projectTitle,
                    colour: resume.projectColour,
                    icon: resume.projectIcon,
                  }}
                  size="xl"
                  className="self-start"
                />
              ) : null}
              <span className="min-w-0 flex-1">
                <span className="block text-[19px] leading-[1.3] font-semibold tracking-[-0.012em] text-balance break-words md:text-[21px]">
                  {resume.unitTitle}
                </span>
                <span className="mt-0.5 block truncate text-[15px] leading-normal text-muted-foreground">
                  {resume.projectTitle}
                </span>
                {/* Before its sections are planned there is no place to name. */}
                {resume.sectionCount ? (
                  <span className="line-clamp-2 text-[15px] leading-normal text-muted-foreground">{resume.detail}</span>
                ) : null}
                <SegmentedBar
                  className="mt-4 max-w-85 [&>span]:bg-brand/20"
                  segments={pathSegments(
                    resume.sectionIds.map((id, index) => ({
                      key: id,
                      state:
                        index === resume.sectionIndex ? "current" : resumeTaught.has(id) ? "done" : "ahead",
                    }))
                  )}
                />
              </span>
              <span
                aria-hidden="true"
                className="flex size-11.5 shrink-0 items-center justify-center rounded-full bg-brand text-brand-foreground"
              >
                <ArrowRightIcon className="size-5" />
              </span>
            </Link>
          ) : null}
          <Link
            href="/review"
            className="flex items-center gap-4 rounded-[20px] border border-border bg-card px-4.5 py-4 transition-colors hover:border-brand focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:px-6"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-lg font-semibold">Review</span>
              <span className="block text-[15px] text-pretty text-muted-foreground">
                {reviewDetail(summary.dueConcepts > 0, summary.review.count, summary.review.minutes)}
              </span>
            </span>
            <ArrowRightIcon aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
          </Link>
        </div>
        <WeekChart
          week={summary.week}
          goal={summary.goal}
          frozenDays={summary.streak.frozenDays}
        />
      </div>
    </section>
  )
}

/**
 * Seven bars showing XP per day; days that met the goal are filled, and a day
 * a streak freeze covered shows a snowflake. Hovering a day shows its XP.
 */
function WeekChart({
  week,
  goal,
  frozenDays,
}: {
  week: Array<{ day: string; xp: number }>
  goal: number
  frozenDays: string[]
}) {
  const ceiling = Math.max(goal, ...week.map((entry) => entry.xp))
  return (
    <div className="flex flex-col gap-3.5 rounded-[20px] border border-border bg-card px-5.5 pt-4.5 pb-4">
      <p className="text-[15px] text-muted-foreground">Last 7 days</p>
      <ol aria-label="XP over the last seven days" className="grid h-26 grid-cols-7 items-end gap-2.25 md:h-auto md:min-h-30 md:flex-1">
        {week.map((entry, index) => {
          const met = entry.xp >= goal
          const isToday = index === week.length - 1
          const frozen = frozenDays.includes(entry.day)
          return (
            // Hovering anywhere in the day's column shows its XP; screen readers
            // get the same figure, and more, from the hidden text below.
            <Tooltip key={entry.day}>
              <TooltipTrigger asChild>
                <li className="flex h-full flex-col items-center gap-2">
                  <span className="sr-only">
                    {weekday(entry.day, "long")}: {entry.xp} XP{met ? ", goal met" : ""}
                    {frozen ? ", covered by a streak freeze" : ""}
                  </span>
                  {/* Fills the column above the letter, so a bar's height is a share of the space it has. */}
                  <span aria-hidden="true" className="flex min-h-0 w-full flex-1 flex-col items-center justify-end gap-1.5">
                    {frozen ? <SnowflakeIcon className="size-3.5 shrink-0 text-muted-foreground" /> : null}
                    <span
                      className={cn(
                        "w-full shrink rounded-md",
                        // Today is the full accent; earlier days are quieter so today reads first.
                        !entry.xp ? "bg-muted" : isToday ? "bg-brand" : met ? "bg-brand/58" : "bg-brand/32"
                      )}
                      style={{ height: `${Math.max(5, (entry.xp / ceiling) * 100)}%` }}
                    />
                  </span>
                  <span
                    aria-hidden="true"
                    className={cn("text-[13px] leading-none text-muted-foreground", isToday && "font-semibold text-foreground")}
                  >
                    {weekday(entry.day, "narrow")}
                  </span>
                </li>
              </TooltipTrigger>
              <TooltipContent side="top" aria-hidden="true" className="tabular-nums">
                {entry.xp} XP
              </TooltipContent>
            </Tooltip>
          )
        })}
      </ol>
    </div>
  )
}

/**
 * Today's XP against the daily goal, beside the streak. A met goal shows a
 * tick; otherwise a ring fills toward it. Streak freezes in hand follow the
 * XP, and the streak message (such as how to keep the streak today) shows on
 * hover and is read out with the rest.
 */
function DailyGoal({
  xp,
  goal,
  freezes,
  message,
}: {
  /** XP earned today. */
  xp: number
  /** The daily goal in XP; always positive. */
  goal: number
  /** Streak freezes in hand; hidden when zero. */
  freezes: number
  /** The `streakMessage` sentence, read by screen readers and shown on hover. */
  message: string
}) {
  const met = xp >= goal
  const share = Math.min(1, xp / goal)
  // The ring's length: circumference of r=11.
  const circumference = 2 * Math.PI * 11
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div className="flex items-center gap-2.5 md:gap-3">
          <span
            aria-hidden="true"
            className="relative flex size-9 md:size-9.5 shrink-0 items-center justify-center rounded-full bg-brand/18 text-brand"
          >
            {met ? (
              <CheckIcon className="size-4.5" strokeWidth={2.4} />
            ) : (
              <svg viewBox="0 0 26 26" className="absolute inset-0 size-full -rotate-90">
                <circle cx="13" cy="13" r="11" fill="none" strokeWidth="2.5" className="stroke-muted" />
                <circle
                  cx="13"
                  cy="13"
                  r="11"
                  fill="none"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  className="stroke-brand"
                  strokeDasharray={`${share * circumference} ${circumference}`}
                />
              </svg>
            )}
          </span>
          <span className="min-w-0">
            <span className="block text-base leading-tight font-semibold">
              {met ? "Daily goal met" : `${goal - xp} XP to daily goal`}
            </span>
            <span className="mt-0.5 flex items-center gap-1.5 text-sm tabular-nums text-muted-foreground">
              {xp} of {goal} XP
              {freezes ? (
                <span className="flex items-center gap-1 pl-1.5">
                  <SnowflakeIcon aria-hidden="true" className="size-3.5" />
                  {freezes} {freezes === 1 ? "freeze" : "freezes"}
                </span>
              ) : null}
            </span>
          </span>
          <span className="sr-only">{message}</span>
        </div>
      </TooltipTrigger>
      <TooltipContent side="bottom" aria-hidden="true" className="max-w-64">
        {message}
        {freezes ? " A freeze covers a day you miss." : ""}
      </TooltipContent>
    </Tooltip>
  )
}
