"use client"

/**
 * A project's Practice tab, on one page: exam readiness with the drill, the
 * timed test and written answers beside it, then weak topics (concepts that
 * aren't sticking, merged across units), exams, and each unit's questions. Ask
 * Blitz on a weak topic opens a chat about it beside the page, leaving the
 * unit's lesson alone.
 */

import Link from "next/link"
import { useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { useState } from "react"

import { BlitzLogo } from "@/components/blitz-logo"
import {
  EmptyNote,
  PageContainer,
  PageList,
  PageRow,
  SectionHeading,
} from "@/components/page-container"
import { ExamPrep } from "@/components/practice/exam-prep"
import { useAskBlitz } from "@/components/projects/ask-blitz-pane"
import { ProjectPage, projectHref, unitHref } from "@/components/projects/project-page"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ElapsedTime } from "@/components/ui/elapsed-time"
import { LoadingIcon } from "@/components/ui/icon"
import { Skeleton } from "@/components/ui/skeleton"
import { api } from "@/convex/_generated/api"
import { useLastResult } from "@/hooks/use-last-result"
import { useMinuteClock } from "@/hooks/use-minute-clock"
import type { Id } from "@/convex/_generated/dataModel"
import { topicContext, topicPrompt } from "@/lib/ask-blitz"
import { mergeWeakTopics, type ConceptStrength, type WeakTopic as WeakTopicOf } from "@/lib/drill"
import { DEFAULT_BANK_BATCH } from "@/lib/practice"
import { cn } from "@/lib/utils"

/** Practice data for one project. */
type PracticeOverview = FunctionReturnType<typeof api.practice.overview>

/** Practice summary for one unit. */
type UnitPractice = PracticeOverview["units"][number]

/**
 * Words and colours for each concept strength. Strong and learning are one hue
 * at two strengths; needs work is amber, so the topics to act on stand out.
 */
export const strengthStyle: Record<ConceptStrength, { label: string; dot: string }> = {
  weak: { label: "Needs work", dot: "bg-warning" },
  learning: { label: "Learning", dot: "bg-brand/55" },
  strong: { label: "Strong", dot: "bg-brand" },
  new: { label: "Not practised", dot: "bg-muted-foreground/35" },
}

/** Strengths from strongest to newest, the order bars and keys are drawn in. */
const STRENGTH_ORDER: ConceptStrength[] = ["strong", "learning", "weak", "new"]

/** Concepts per strength. */
type StrengthCounts = Record<ConceptStrength, number>

/** Counts concepts per strength. */
function countStrengths(concepts: Array<{ strength: ConceptStrength }>): StrengthCounts {
  const counts: StrengthCounts = { strong: 0, learning: 0, weak: 0, new: 0 }
  for (const concept of concepts) counts[concept.strength] += 1
  return counts
}

/** Joins a count and a noun, adding "s" for anything but one. */
function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`
}

/** A weak topic in this project, merged across units by `mergeWeakTopics`. */
type WeakTopic = WeakTopicOf<Id<"units">>

/** Renders the Practice tab for one project. */
export function PracticeHub({ projectId }: { projectId: string }) {
  const convexProjectId = projectId as Id<"projects">
  const project = useQuery(api.projects.getProject, { projectId: convexProjectId })
  const now = useMinuteClock()
  // Both load again every minute, so the last results stay up and the page keeps its place.
  const data = useLastResult(useQuery(api.practice.overview, { projectId: convexProjectId, now }), projectId)
  const readiness = useLastResult(useQuery(api.progress.readiness, { projectId: convexProjectId, now }), projectId)
  const ask = useAskBlitz()
  const base = projectHref(projectId)

  /** Opens a chat about a weak topic beside the page, from the button that was pressed. */
  function askAbout(topic: WeakTopic, trigger: HTMLElement): void {
    const about = {
      title: topic.title,
      projectTitle: project?.title ?? "",
      unitTitles: topic.units.map((unit) => unit.title),
      score: topic.answers ? `${topic.right} of ${plural(topic.answers, "answer")} correct` : "not answered yet",
    }
    const key = `topic:${topic.title.trim().toLowerCase()}`
    ask.ask(
      {
        key,
        passage: {
          id: key,
          projectId: convexProjectId,
          projectTitle: about.projectTitle,
          title: `Topic: ${topic.title}`,
          text: topicContext(about),
          prompt: topicPrompt(about),
        },
      },
      trigger
    )
  }

  const weakTopics = data ? mergeWeakTopics(data.weakConcepts) : []
  const drillable = weakTopics.some((topic) => topic.drillable)

  return (
    <ProjectPage projectId={projectId} tab="practice" ask={ask}>
      <PageContainer>
        <h1 className="sr-only">Practice</h1>
        {data === undefined ? (
          <div aria-busy="true" aria-label="Loading practice">
            <Skeleton className="h-48 w-full rounded-2xl" />
            <Skeleton className="mt-13 h-40 w-full rounded-2xl" />
          </div>
        ) : (
          <>
            <Summary data={data} readiness={readiness} base={base} />

            <SectionHeading
              id="weak-heading"
              actions={
                // Topics only exam papers cover have no questions, so they can't be drilled.
                drillable ? (
                  <Button asChild variant="secondary" size="pill-sm">
                    <Link href={`${base}/practice/drill?focus=weak`}>Drill these</Link>
                  </Button>
                ) : null
              }
            >
              Weak topics
            </SectionHeading>
            {weakTopics.length ? (
              <PageList aria-labelledby="weak-heading">
                {weakTopics.map((topic) => (
                  <PageRow
                    key={topic.title}
                    title={topic.title}
                    detail={
                      <span className="flex flex-wrap gap-x-3.5">
                        <span>{topic.units.map((unit) => unit.title).join(", ")}</span>
                        {topic.answers ? (
                          <span className="tabular-nums">
                            {topic.right} of {topic.answers} correct
                          </span>
                        ) : null}
                      </span>
                    }
                    actions={
                      <Button
                        type="button"
                        variant="secondary"
                        size="pill-sm"
                        aria-label={`Ask Blitz about ${topic.title}`}
                        onClick={(event) => askAbout(topic, event.currentTarget)}
                      >
                        <BlitzLogo mono size={16} className="size-4 text-brand" /> Ask Blitz
                      </Button>
                    }
                  />
                ))}
              </PageList>
            ) : (
              <EmptyNote>No weak topics. Topics you answer incorrectly appear here.</EmptyNote>
            )}

            <ExamPrep projectId={projectId} />

            <SectionHeading id="questions-heading">Questions by unit</SectionHeading>
            {data.units.length ? (
              <PageList aria-labelledby="questions-heading">
                {data.units.map((unit) => (
                  <UnitQuestions key={unit.id} projectId={projectId} unit={unit} />
                ))}
              </PageList>
            ) : (
              <EmptyNote>Add material to this project first. Each unit gets its own questions.</EmptyNote>
            )}
          </>
        )}
      </PageContainer>
    </ProjectPage>
  )
}

/**
 * Draws strength counts as one continuous bar, strongest first, so the share
 * of each strength reads at a glance.
 * @param size `md` for the project summary, `sm` inside unit rows.
 */
function StrengthBar({
  counts,
  size = "md",
  className,
}: {
  counts: StrengthCounts
  size?: "sm" | "md"
  className?: string
}) {
  const total = STRENGTH_ORDER.reduce((sum, strength) => sum + counts[strength], 0)
  if (!total) return null
  return (
    <div aria-hidden="true" className={cn("flex w-full gap-0.5", size === "sm" ? "h-1.5" : "h-2", className)}>
      {STRENGTH_ORDER.filter((strength) => counts[strength]).map((strength) => (
        <span
          key={strength}
          className={cn(
            "h-full min-w-1.5 rounded-full transition-[width] duration-400 ease-out motion-reduce:transition-none",
            strengthStyle[strength].dot
          )}
          style={{ width: `${(counts[strength] / total) * 100}%` }}
        />
      ))}
    </div>
  )
}

/**
 * The summary: readiness as the headline number with the strength bar and key
 * under it, the drill as the one main action, and the other two kinds of
 * practice under it. It splits into two columns by its own width, not the
 * window's, because Ask Blitz can take part of the window.
 */
function Summary({
  data,
  readiness,
  base,
}: {
  data: PracticeOverview
  readiness: FunctionReturnType<typeof api.progress.readiness> | undefined
  base: string
}) {
  const allConcepts = data.units.flatMap((unit) => unit.concepts)
  const counts = countStrengths(allConcepts)
  const totalQuestions = data.units.reduce((sum, unit) => sum + unit.questionCount, 0)

  return (
    <div className="@container">
      <section
        aria-label="Readiness and practice"
        className="flex flex-col gap-6 rounded-2xl bg-card p-5 ring-1 ring-border @2xl:flex-row @2xl:items-center @2xl:gap-12 @2xl:p-8"
      >
        <div className="min-w-0 flex-1">
          {readiness?.practised ? (
            <>
              <p className="flex flex-wrap items-baseline gap-x-3">
                <span className="font-heading text-5xl font-semibold tracking-[-0.04em] tabular-nums md:text-[56px] md:leading-none">
                  {Math.round(readiness.readiness * 100)}%
                </span>
                <span className="text-base text-muted-foreground">exam readiness</span>
              </p>
              <p className="mt-2 text-[15px] text-muted-foreground">
                {readiness.practised} of {plural(readiness.concepts, "topic")} practised
              </p>
            </>
          ) : (
            <p className="text-base text-muted-foreground">
              {allConcepts.length
                ? "Do a drill to see how ready you are for an exam on this project."
                : "Create questions for a unit to start practising."}
            </p>
          )}
          {allConcepts.length ? (
            <>
              <StrengthBar counts={counts} className="mt-5 mb-3" />
              <ul aria-label="Topics by strength" className="flex flex-wrap gap-x-5 gap-y-1 text-[15px] text-muted-foreground">
                {STRENGTH_ORDER.filter((strength) => counts[strength]).map((strength) => (
                  <li key={strength} className="flex items-center gap-2">
                    <span aria-hidden="true" className={cn("size-2 rounded-full", strengthStyle[strength].dot)} />
                    {strengthStyle[strength].label}
                    <span className="font-medium text-foreground tabular-nums">{counts[strength]}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>

        <div className="flex flex-col gap-2 @2xl:w-80">
          {totalQuestions ? (
            <Button asChild variant="brand" size="pill-lg">
              <Link href={`${base}/practice/drill`}>Start drill</Link>
            </Button>
          ) : (
            <Button type="button" variant="brand" size="pill-lg" disabled>
              Start drill
            </Button>
          )}
          <div className="grid grid-cols-2 gap-2">
            <Button asChild variant="secondary" size="pill" className="px-3">
              <Link href={`${base}/test`}>Timed test</Link>
            </Button>
            <Button asChild variant="secondary" size="pill" className="px-3">
              <Link href={`${base}/write`}>Written answers</Link>
            </Button>
          </div>
        </div>
      </section>
    </div>
  )
}

/**
 * Asks the tutor for another batch of questions for a unit.
 * @returns An error message, or an empty string when the run started.
 */
async function generateQuestions(unitId: string): Promise<string> {
  const response = await fetch("/api/practice/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ unitId, count: DEFAULT_BANK_BATCH }),
  }).catch(() => null)
  if (response?.ok) return ""
  const payload = (await response?.json().catch(() => null)) as { error?: string } | null
  return payload?.error ?? "Questions could not be created. Try again."
}

/**
 * One unit's questions: how many there are, how many were answered correctly
 * and how its topics stand. A unit with questions opens its Test tab and has a
 * menu to create more; one without offers to create some, and a failed run
 * offers to try again. While a run writes, the row counts the questions saved
 * so far, which can already be drilled.
 */
function UnitQuestions({ projectId, unit }: { projectId: string; unit: UnitPractice }) {
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState("")
  const running = unit.generation?.status === "running"
  const failed = unit.generation?.status === "failed"
  const accuracy = unit.answeredCount ? Math.round((unit.correctCount / unit.answeredCount) * 100) : null
  const busy = running || starting

  /** Starts another batch of questions for this unit. */
  async function generate() {
    setStarting(true)
    setError(await generateQuestions(unit.id))
    setStarting(false)
  }

  return (
    <PageRow
      className={unit.questionCount ? "relative transition-colors hover:bg-muted/40" : undefined}
      title={
        unit.questionCount ? (
          <Link
            href={unitHref(projectId, unit.id, "test")}
            className="after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring"
          >
            {unit.title}
          </Link>
        ) : (
          unit.title
        )
      }
      detail={
        running && unit.generation ? (
          <span role="status">
            Creating questions…{" "}
            {unit.generation.createdCount ? `${unit.generation.createdCount} so far · ` : null}
            <ElapsedTime since={unit.generation.startedAt} />
          </span>
        ) : unit.questionCount ? (
          <span className="flex flex-wrap gap-x-3.5">
            <span>{plural(unit.questionCount, "question")}</span>
            {accuracy !== null ? <span className="tabular-nums">{accuracy}% correct</span> : null}
          </span>
        ) : (
          "No questions yet"
        )
      }
      actions={
        <>
          <StrengthBar counts={countStrengths(unit.concepts)} size="sm" className="mr-2 hidden w-30 md:flex" />
          {unit.questionCount && !failed ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="relative z-10 size-11 shrink-0 rounded-full text-muted-foreground"
                  aria-label={`Actions for ${unit.title}`}
                >
                  <span aria-hidden="true" className="text-xl leading-none">
                    ⋯
                  </span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem disabled={busy} onSelect={() => void generate()} className="min-h-11">
                  Create {DEFAULT_BANK_BATCH} more questions
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <Button
              type="button"
              variant="secondary"
              size="pill-sm"
              className="relative z-10"
              disabled={busy}
              aria-label={`${failed ? "Try again" : "Create"}: questions for ${unit.title}`}
              onClick={() => void generate()}
            >
              {busy ? <LoadingIcon aria-hidden="true" className="motion-safe:animate-spin" /> : null}
              {busy ? "Creating" : failed ? "Try again" : "Create"}
            </Button>
          )}
        </>
      }
    >
      {error || (failed && !busy) ? (
        <p role="alert" className="mt-1 text-[15px] text-destructive">
          {error ||
            (unit.generation?.createdCount
              ? `Writing stopped after ${plural(unit.generation.createdCount, "question")}.`
              : "New questions could not be created.")}
        </p>
      ) : null}
    </PageRow>
  )
}
