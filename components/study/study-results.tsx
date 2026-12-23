"use client"

/**
 * The end of a drill, Review round, test or set of questions: the score, the
 * topics answered incorrectly with a way back to each lesson, and the XP
 * earned. Restart and Retry incorrect sit in the same bar the questions used.
 */

import { useQuery } from "convex/react"
import Link from "next/link"
import type { ReactNode } from "react"

import { unitHref } from "@/components/projects/project-page"
import { StudyScreen } from "@/components/study/study-screen"
import { ArrowRightIcon } from "@/components/ui/icon"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useLastResult } from "@/hooks/use-last-result"
import { useMinuteClock } from "@/hooks/use-minute-clock"
import type { StudyQuestion } from "@/lib/study-question"

/** A topic to go back to, once however many of its questions were wrong. */
type ReviewTopic = Pick<StudyQuestion, "concept" | "unitId" | "unitTitle" | "projectId">

/** Where a question's topic is taught, or undefined when no unit teaches it. */
export function lessonHref(question: ReviewTopic): string | undefined {
  if (!question.unitId) return undefined
  return `${unitHref(question.projectId, question.unitId)}?find=${encodeURIComponent(question.concept)}`
}

/** Lists each topic once, in the order it first came up. */
function distinctTopics(questions: readonly ReviewTopic[]): ReviewTopic[] {
  const topics = new Map<string, ReviewTopic>()
  for (const question of questions) {
    const key = `${question.unitId ?? ""}:${question.concept.trim().toLowerCase()}`
    if (!topics.has(key)) topics.set(key, question)
  }
  return [...topics.values()]
}

/**
 * Renders the results.
 * @param correct Questions answered correctly.
 * @param total Questions asked.
 * @param incorrect Questions to list as topics to review.
 * @param since When the round began; XP is counted from then.
 * @param projectId Counts XP in one project; omit for Review, which mixes them.
 * @param actions The bar's buttons.
 * @param children More detail, such as every question of a timed test.
 */
export function StudyResults({
  correct,
  total,
  incorrect,
  since,
  projectId,
  actions,
  children,
}: {
  correct: number
  total: number
  incorrect: readonly ReviewTopic[]
  since: number
  projectId?: string
  actions: ReactNode
  children?: ReactNode
}) {
  const now = useMinuteClock()
  const latest = useQuery(api.progress.sessionSummary, {
    ...(projectId ? { projectId: projectId as Id<"projects"> } : {}),
    since,
    tzOffsetMinutes: new Date().getTimezoneOffset(),
    now,
  })
  // It loads again every minute, so the last figure stays up meanwhile.
  const xp = useLastResult(latest, `${projectId ?? ""}:${since}`)?.xp
  const topics = distinctTopics(incorrect)
  return (
    <StudyScreen label="Results" actions={actions}>
      <h1 className="font-heading text-[40px] leading-[1.06] font-semibold tracking-[-0.032em] tabular-nums md:text-[52px]">
        {correct} of {total}
      </h1>
      <p className="mt-3 text-[17px] text-muted-foreground md:mt-3.5 md:text-[19px]">
        {topics.length
          ? topics.length === 1
            ? "Topic to review"
            : "Topics to review"
          : total && correct === total
            ? "All correct."
            : "Nothing to review."}
      </p>
      {topics.length ? (
        <ul className="mt-3.5 divide-y divide-border">
          {topics.map((topic) => {
            const href = lessonHref(topic)
            const text = (
              <span className="min-w-0 flex-1">
                <span className="block text-[17px] leading-snug font-semibold break-words transition-colors group-hover:text-brand md:text-lg">
                  {topic.concept}
                </span>
                {topic.unitTitle ? (
                  <span className="mt-0.5 block text-[15px] break-words text-muted-foreground">{topic.unitTitle}</span>
                ) : null}
              </span>
            )
            return (
              <li key={`${topic.unitId ?? ""}:${topic.concept}`}>
                {href ? (
                  <Link
                    href={href}
                    className="group flex min-h-15 items-center gap-3 rounded-lg py-3.5 outline-none focus-visible:ring-2 focus-visible:ring-ring md:py-5"
                  >
                    {text}
                    <ArrowRightIcon size={20} aria-hidden="true" className="shrink-0 text-muted-foreground" />
                  </Link>
                ) : (
                  <div className="flex min-h-15 items-center py-3.5 md:py-5">{text}</div>
                )}
              </li>
            )
          })}
        </ul>
      ) : null}
      {xp ? <p className="mt-9 text-[17px] text-muted-foreground tabular-nums">+{xp} XP</p> : null}
      {children}
    </StudyScreen>
  )
}
