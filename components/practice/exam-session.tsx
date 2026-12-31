"use client"

/**
 * The exam page for one paper. It shows, in order of precedence: the results
 * of the attempt named in `?attempt=`, the attempt in progress (so a reload
 * resumes the timed paper), or the start page: the paper's size and time, what
 * it covers and earlier attempts. Papers still being prepared, or that failed,
 * say so there. The question editor lives in `exam-editor.tsx` at `?edit=1`.
 */

import Link from "next/link"
import { useMutation, useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { useRouter } from "next/navigation"
import { useCallback, useState, type ReactNode } from "react"

import {
  EmptyPage,
  PageContainer,
  PageLead,
  PageList,
  PageRow,
  PageTitle,
  SectionHeading,
} from "@/components/page-container"
import { PageHeader } from "@/components/page-header"
import { LengthSelect } from "@/components/practice/exam-dialogs"
import { ExamPaperActions } from "@/components/practice/exam-paper-actions"
import { ExamPaper } from "@/components/practice/exam-paper"
import { ExamResults } from "@/components/practice/exam-results"
import { projectHref } from "@/components/projects/project-page"
import { Button } from "@/components/ui/button"
import { ArrowRightIcon, LoadingIcon } from "@/components/ui/icon"
import { Skeleton } from "@/components/ui/skeleton"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useMinuteClock } from "@/hooks/use-minute-clock"
import { dayAndTime } from "@/lib/day-groups"
import { DEFAULT_EXAM_MINUTES } from "@/lib/exam-scoring"

/** Lengths offered when a past paper does not state its time. */
const UNSTATED_LENGTHS = [30, 60, 90, 120] as const

/** The exam page's data for one paper. */
type Session = NonNullable<FunctionReturnType<typeof api.exam.paperSession>>

/** One submitted attempt in the list of earlier ones. */
type Attempt = Session["attempts"][number]

/** Joins a count and a noun, adding "s" for anything but one. */
function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`
}

/** The exam pages' header, for every page without a clock or Ask Blitz. */
function ExamHeader({ practiceHref, actions }: { practiceHref: string; actions?: ReactNode }) {
  return <PageHeader back={{ href: practiceHref, label: "Practice" }} title="Exam" actions={actions} />
}

/** Renders the exam page for one paper. */
export function ExamSession({
  projectId,
  paperId,
  attemptId,
}: {
  projectId: string
  paperId: string
  /** Submitted attempt to review, from `?attempt=`. */
  attemptId?: string
}) {
  const router = useRouter()
  const session = useQuery(api.exam.paperSession, {
    paperId: paperId as Id<"examPapers">,
    ...(attemptId ? { attemptId: attemptId as Id<"examAttempts"> } : {}),
  })
  const startAttempt = useMutation(api.exam.startAttempt)
  const [minutes, setMinutes] = useState(String(DEFAULT_EXAM_MINUTES))
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState("")
  const practiceHref = projectHref(projectId, "practice")
  const paperHref = `${practiceHref}/exam/${encodeURIComponent(paperId)}`

  /** Starts a new attempt (or resumes the open one) and shows the paper. */
  async function start() {
    if (!session || starting) return
    setStarting(true)
    setStartError("")
    try {
      await startAttempt({
        paperId: session.paper.id,
        ...(session.paper.durationMinutes ? {} : { minutes: Number(minutes) }),
      })
      if (attemptId) router.replace(paperHref)
    } catch {
      setStartError("The exam couldn't be started. Try again.")
    } finally {
      setStarting(false)
    }
  }

  /** Shows the results of an attempt once the server has accepted it. */
  const showResults = useCallback(
    (submittedId: Id<"examAttempts">) =>
      router.replace(`${paperHref}?attempt=${encodeURIComponent(submittedId)}`),
    [paperHref, router]
  )

  if (session === undefined)
    return (
      <>
        <ExamHeader practiceHref={practiceHref} />
        <PageContainer width="narrow">
          <div role="status" aria-label="Loading exam" className="space-y-3">
            <Skeleton className="h-10 w-2/3" />
            <Skeleton className="h-6 w-1/3" />
            <Skeleton className="mt-6 h-11 w-60 rounded-full" />
          </div>
        </PageContainer>
      </>
    )

  if (session === null)
    return (
      <>
        <ExamHeader practiceHref={practiceHref} />
        <EmptyPage title="Exam not found" detail="It may have been deleted.">
          <Button asChild variant="brand" size="pill">
            <Link href={practiceHref}>Back to Practice</Link>
          </Button>
        </EmptyPage>
      </>
    )

  const { paper } = session

  if (session.review)
    return (
      <ExamResults
        // Another attempt's questions are different subjects, so its chats start afresh.
        key={session.review.id}
        // The paper's own project, which chats about it search, whatever the address says.
        projectId={paper.projectId}
        title={paper.title}
        redrawn={paper.kind === "past"}
        review={session.review}
        practiceHref={practiceHref}
        onRetake={() => void start()}
        starting={starting}
        startError={startError}
      />
    )

  if (session.active && session.questions.length)
    return (
      <ExamPaper
        key={session.active.id}
        title={paper.title}
        practiceHref={practiceHref}
        redrawn={paper.kind === "past"}
        questions={session.questions}
        attempt={session.active}
        onSubmitted={showResults}
      />
    )

  const size = [
    paper.questionCount ? plural(paper.questionCount, "question") : "",
    paper.totalMarks ? plural(paper.totalMarks, "mark") : "",
    paper.durationMinutes ? plural(paper.durationMinutes, "minute") : "",
  ].filter(Boolean)

  return (
    <>
      <ExamHeader
        practiceHref={practiceHref}
        actions={
          <ExamPaperActions
            projectId={projectId}
            paper={{
              id: paper.id,
              title: paper.title,
              status: paper.status,
              changeLock: paper.changeLock,
              hasOpenAttempt: Boolean(session.active),
            }}
            editHref={`${paperHref}?edit=1`}
            onDeleted={() => router.replace(practiceHref)}
          />
        }
      />
      <PageContainer width="narrow">
        <PageTitle>{paper.title}</PageTitle>
        {paper.status === "processing" ? (
          <p role="status" className="mt-4 flex items-center gap-2.5 text-base text-muted-foreground md:text-lg">
            <LoadingIcon aria-hidden="true" className="size-5 shrink-0 motion-safe:animate-spin" />
            {paper.kind === "past" ? "Reading the questions" : "Writing the questions"}
          </p>
        ) : paper.status === "failed" ? (
          <div role="alert" className="mt-4">
            <p className="text-base text-destructive md:text-lg">
              {paper.error ?? "This exam couldn't be prepared."}
            </p>
            <Button asChild variant="secondary" size="pill" className="mt-5">
              <Link href={practiceHref}>Back to Practice</Link>
            </Button>
          </div>
        ) : (
          <>
            {size.length ? <PageLead>{size.join(", ")}</PageLead> : null}
            {!paper.durationMinutes ? (
              <LengthSelect
                id="paper-length"
                className="mt-6 max-w-60"
                options={UNSTATED_LENGTHS}
                value={minutes}
                onChange={setMinutes}
                disabled={starting}
              />
            ) : null}
            <div className="mt-6 flex gap-2.5 max-sm:*:flex-1">
              <Button variant="brand" size="pill" disabled={starting} onClick={() => void start()}>
                {starting ? "Starting…" : "Start exam"}
              </Button>
              <Button asChild variant="secondary" size="pill">
                <Link href={`${paperHref}?edit=1`}>Edit questions</Link>
              </Button>
            </div>
            {startError ? (
              <p role="alert" className="mt-3 text-base text-destructive">
                {startError}
              </p>
            ) : null}
            <p className="mt-4 max-w-140 text-[15px] leading-relaxed text-pretty text-muted-foreground">
              The timer starts straight away. Answers save as you go, and the paper is submitted when
              the time runs out.
              {paper.inferredAnswerCount
                ? paper.inferredAnswerCount === paper.questionCount
                  ? " This paper came without a mark scheme, so Blitz worked out the answers."
                  : ` Blitz worked out ${plural(paper.inferredAnswerCount, "answer")} the mark scheme didn't cover.`
                : ""}
            </p>
          </>
        )}

        {paper.units.length ? (
          <section aria-labelledby="covers-heading">
            <SectionHeading id="covers-heading">Covers</SectionHeading>
            <PageList>
              {paper.units.map((unit) => (
                <li key={unit.id} className="py-3.5 text-base leading-snug font-medium break-words md:text-[17px]">
                  {unit.title}
                </li>
              ))}
            </PageList>
          </section>
        ) : null}

        {session.attempts.length ? (
          <section aria-labelledby="attempts-heading">
            <SectionHeading id="attempts-heading">Earlier attempts</SectionHeading>
            <PageList>
              {session.attempts.map((attempt) => (
                <AttemptRow
                  key={attempt.id}
                  attempt={attempt}
                  href={`${paperHref}?attempt=${encodeURIComponent(attempt.id)}`}
                />
              ))}
            </PageList>
          </section>
        ) : null}
      </PageContainer>
    </>
  )
}

/** One earlier attempt, which opens its results. */
function AttemptRow({ attempt, href }: { attempt: Attempt; href: string }) {
  const now = useMinuteClock()
  return (
    <PageRow
      className="relative transition-colors hover:bg-muted/40"
      title={
        <Link
          href={href}
          className="tabular-nums after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring"
        >
          {attempt.percentage !== null
            ? `${attempt.awardedMarks} of ${plural(attempt.availableMarks, "mark")}`
            : attempt.gradingStatus === "running"
              ? "Marking written answers"
              : "Written answers not marked"}
        </Link>
      }
      detail={dayAndTime(attempt.submittedAt, now)}
      actions={<ArrowRightIcon aria-hidden="true" className="size-4.5 text-muted-foreground" />}
    />
  )
}
