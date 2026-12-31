"use client"

/**
 * Results of a submitted exam attempt: the score, the state of written answer
 * marking (with a retry when it failed), each topic with the weakest first,
 * and every question with the learner's answer, the right one and feedback.
 * Topics, questions and the exam as a whole can be asked about in a chat
 * beside the results.
 */

import Link from "next/link"
import type { FunctionReturnType } from "convex/server"
import { useRef, useState, type ReactNode } from "react"
import { flushSync } from "react-dom"

import { BlitzLogo } from "@/components/blitz-logo"
import { PageContainer, PageList, PageRow, PageTitle, SectionHeading } from "@/components/page-container"
import { AskBlitzButton, PageHeader } from "@/components/page-header"
import { useReadingProgress } from "@/components/progress/use-reading-progress"
import { AskBlitzLayout, useAskBlitz } from "@/components/projects/ask-blitz-pane"
import { QuestionResult, type ResultTone } from "@/components/study/question-result"
import { Button } from "@/components/ui/button"
import { LoadingIcon } from "@/components/ui/icon"
import { AnswerOptions } from "@/components/ui/interactive-blocks/answer-options"
import { RedrawnNote } from "@/components/practice/exam-paper"
import { examMarkdownRenderer, plainMarkdownRenderer } from "@/components/ui/markdown"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import {
  examQuestionContext,
  examQuestionPrompt,
  lostMarks,
  roundPrompt,
  topicContext,
  topicPrompt,
} from "@/lib/ask-blitz"
import { prefersStill } from "@/lib/client/motion"
import { sameConcept } from "@/lib/exam-scoring"
import { cn } from "@/lib/utils"

/** The full review of a submitted attempt. */
type Review = NonNullable<NonNullable<FunctionReturnType<typeof api.exam.paperSession>>["review"]>

/** One reviewed question. */
type ReviewItem = Review["items"][number]

/** One topic in the breakdown. */
type TopicRow = Review["breakdown"][number]

/** What comes before a question's own id in its row's `id`. */
const QUESTION_ID = "exam-question-"

/** Formats marks, showing a half mark as .5. */
function formatMarks(marks: number): string {
  return Number.isInteger(marks) ? String(marks) : marks.toFixed(1)
}

/** Formats "n of m marks". */
function marksOf(awarded: number, available: number): string {
  return `${formatMarks(awarded)} of ${formatMarks(available)} mark${available === 1 ? "" : "s"}`
}

/** What a question's row says it scored. */
function questionMark(item: ReviewItem): { mark: string; tone: ResultTone } {
  if (item.outcome === "pending") return { mark: "Marking", tone: "neutral" }
  if (item.outcome === "unanswered") return { mark: "Not answered", tone: "neutral" }
  const awarded = item.awardedMarks ?? 0
  return {
    mark: `${formatMarks(awarded)} of ${formatMarks(item.marks)}`,
    tone: awarded >= item.marks ? "good" : awarded === 0 ? "bad" : "partial",
  }
}

/**
 * Renders the results of one submitted attempt, with Ask Blitz beside them.
 * @param onRetake Starts a new attempt at the same paper.
 * @param startError Why a new attempt could not start; empty when nothing failed.
 */
export function ExamResults({
  projectId,
  title,
  redrawn,
  review,
  practiceHref,
  onRetake,
  starting,
  startError,
}: {
  projectId: Id<"projects">
  title: string
  /** Whether its figures were redrawn from a past paper. */
  redrawn: boolean
  review: Review
  practiceHref: string
  onRetake: () => void
  starting: boolean
  startError: string
}) {
  const ask = useAskBlitz()
  const [retrying, setRetrying] = useState(false)
  const [retryError, setRetryError] = useState("")
  /** The questions whose rows are open. */
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const { totals } = review
  const questionsRef = useRef<HTMLOListElement>(null)
  const reading = useReadingProgress(
    questionsRef,
    review.items.map(({ id }) => id),
    QUESTION_ID
  )

  /** Opens or closes one question's row. */
  function setOpen(questionId: string, open: boolean): void {
    setOpened((current) => {
      const next = new Set(current)
      if (open) next.add(questionId)
      else next.delete(questionId)
      return next
    })
  }

  /** Opens a question and brings it to the top of the page. */
  function goToQuestion(questionId: string): void {
    // Opened first, so the page is already long enough to scroll that far.
    flushSync(() => setOpen(questionId, true))
    document
      .getElementById(QUESTION_ID + questionId)
      ?.scrollIntoView({ block: "start", behavior: prefersStill() ? "auto" : "smooth" })
  }

  /** Asks the server to mark the written answers again. */
  async function retryMarking() {
    setRetrying(true)
    setRetryError("")
    const response = await fetch("/api/practice/exam/grade", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ attemptId: review.id }),
    }).catch(() => null)
    setRetrying(false)
    if (!response?.ok) setRetryError("Marking couldn't be restarted. Try again.")
  }

  /** Opens or closes a chat about the exam as a whole, naming the topics that lost marks. */
  function toggleAsk(trigger: HTMLElement): void {
    const weak = review.breakdown.filter((row) => row.percentage < 100)
    ask.toggle(
      {
        key: "exam",
        passage: {
          id: `exam:${review.id}`,
          projectId,
          projectTitle: review.projectTitle,
          title,
          text: [
            `Exam: ${title}`,
            `Project: ${review.projectTitle}`,
            `Result: ${marksOf(totals.awarded, totals.available)}`,
            ...review.breakdown.map((row) => `Topic: ${row.concept}, ${marksOf(row.awarded, row.available)}`),
          ].join("\n"),
          prompt: roundPrompt(weak.map((row) => row.concept)),
        },
      },
      trigger
    )
  }

  /** Opens a chat about a topic, with every question on it that lost marks attached. */
  function askAboutTopic(row: TopicRow, trigger: HTMLElement): void {
    const questions = review.items.filter((item) => sameConcept(item.concept, row.concept))
    const topic = {
      title: row.concept,
      projectTitle: review.projectTitle,
      unitTitles: [...new Set(questions.flatMap((item) => item.unitTitle ?? []))],
      score: marksOf(row.awarded, row.available),
      examTitle: title,
      questions: questions.filter(lostMarks),
    }
    const key = `topic:${row.concept.toLowerCase()}`
    ask.ask(
      {
        key,
        passage: {
          id: key,
          projectId,
          projectTitle: review.projectTitle,
          title: `Topic: ${row.concept}`,
          text: topicContext(topic),
          prompt: topicPrompt(topic),
        },
      },
      trigger
    )
  }

  /**
   * Opens a chat about one question. A choice question is attached as its
   * learning item; a written one has none, so it is attached as text with the
   * learner's answer and how it was marked.
   */
  function askAboutQuestion(item: ReviewItem, trigger: HTMLElement): void {
    const key = `question:${item.id}`
    const prompt = examQuestionPrompt(item)
    ask.ask(
      item.itemId
        ? {
            key,
            card: {
              id: item.itemId,
              projectId,
              title: item.concept,
              sourceLabel: title,
              prompt,
            },
          }
        : {
            key,
            passage: {
              id: key,
              projectId,
              projectTitle: review.projectTitle,
              title: `Question ${item.number}: ${item.concept}`,
              text: examQuestionContext(item),
              prompt,
            },
          },
      trigger
    )
  }

  return (
    <AskBlitzLayout
      ask={ask}
      header={
        <PageHeader
          back={{ href: practiceHref, label: "Practice" }}
          title={title}
          actions={<AskBlitzButton open={ask.open !== null} onClick={toggleAsk} />}
          progress={review.items.map((item) => ({
            key: item.id,
            fill: 0,
            // There is nothing to read about an answer until it has been marked.
            there: item.outcome === "pending" ? 0 : 1,
            ...(lostMarks(item) ? { tone: "bg-warning" } : {}),
            title: `Question ${item.number}`,
          }))}
          reading={reading}
          onSegment={goToQuestion}
        />
      }
    >
      <PageContainer width="narrow">
        <PageTitle className="flex flex-wrap items-baseline gap-x-3 tabular-nums">
          <span>
            {formatMarks(totals.awarded)} of {formatMarks(totals.available)}
            <span className="sr-only"> marks</span>
          </span>
          {totals.percentage !== null ? (
            <span className="text-xl font-medium tracking-normal text-muted-foreground md:text-2xl">
              {totals.percentage}%
            </span>
          ) : null}
        </PageTitle>

        <div className="mt-2.5 space-y-1.5 text-base text-muted-foreground empty:hidden md:text-lg">
          {review.autoSubmitted ? <p>Submitted when the time ran out.</p> : null}
          {review.gradingStatus === "running" ? (
            <p role="status" className="flex items-center gap-2.5">
              <LoadingIcon aria-hidden="true" className="size-5 shrink-0 motion-safe:animate-spin" />
              Marking written answers, worth {formatMarks(totals.pending)} mark
              {totals.pending === 1 ? "" : "s"}
            </p>
          ) : null}
        </div>
        {review.gradingStatus === "failed" ? (
          <div role="alert" className="mt-4">
            <p className="text-base text-destructive">
              {review.gradingError ?? "Written answers couldn't be marked."}
            </p>
            <Button
              variant="secondary"
              size="pill-sm"
              className="mt-3"
              disabled={retrying}
              onClick={() => void retryMarking()}
            >
              {retrying ? "Starting…" : "Try marking again"}
            </Button>
            {retryError ? <p className="mt-2 text-base text-destructive">{retryError}</p> : null}
          </div>
        ) : null}

        <div className="mt-6 flex flex-wrap gap-2.5 max-sm:*:flex-1">
          <Button variant="brand" size="pill" disabled={starting} onClick={onRetake}>
            {starting ? "Starting…" : "Retake exam"}
          </Button>
          <Button asChild variant="secondary" size="pill">
            <Link href={practiceHref}>Back to Practice</Link>
          </Button>
        </div>
        {startError ? (
          <p role="alert" className="mt-3 text-base text-destructive">
            {startError}
          </p>
        ) : null}

        {review.breakdown.length ? (
          <section aria-labelledby="topics-heading">
            <SectionHeading id="topics-heading">Topics</SectionHeading>
            <PageList>
              {review.breakdown.map((row) => (
                <PageRow
                  key={row.concept}
                  title={row.concept}
                  detail={<span className="tabular-nums">{marksOf(row.awarded, row.available)}</span>}
                  actions={
                    <>
                      <TopicBar percentage={row.percentage} />
                      {row.percentage < 100 ? (
                        <Button
                          variant="ghost"
                          size="icon-pill"
                          aria-label={`Ask Blitz about ${row.concept}`}
                          title="Ask Blitz"
                          onClick={(event) => askAboutTopic(row, event.currentTarget)}
                        >
                          <BlitzLogo mono size={18} className="size-4.5 text-brand" />
                        </Button>
                      ) : (
                        // Keeps every bar in line.
                        <span aria-hidden="true" className="size-11" />
                      )}
                    </>
                  }
                />
              ))}
            </PageList>
          </section>
        ) : null}

        <section aria-labelledby="questions-heading">
          <SectionHeading id="questions-heading">Questions</SectionHeading>
          <ol ref={questionsRef} className="divide-y divide-border border-y border-border">
            {review.items.map((item) => (
              <QuestionResult
                key={item.id}
                id={QUESTION_ID + item.id}
                number={item.number}
                topic={item.concept}
                {...questionMark(item)}
                open={opened.has(item.id)}
                onOpenChange={(open) => setOpen(item.id, open)}
                onAsk={
                  lostMarks(item) ? (trigger) => askAboutQuestion(item, trigger) : undefined
                }
              >
                <ReviewedQuestion item={item} redrawn={redrawn} />
              </QuestionResult>
            ))}
          </ol>
        </section>
      </PageContainer>
    </AskBlitzLayout>
  )
}

/** How much of a topic's marks were won. The row's text says the same, so it is decorative. */
function TopicBar({ percentage }: { percentage: number }) {
  return (
    <span aria-hidden="true" className="flex h-1 w-20 overflow-hidden rounded-full bg-muted md:w-37">
      <span
        className={cn("rounded-full", percentage < 100 ? "bg-warning" : "bg-brand")}
        style={{ width: `${percentage}%` }}
      />
    </span>
  )
}

/**
 * How each part of a review is coloured, so it is clear at a glance where the
 * learner's own words end and what was made of them begins: feedback has the
 * accent colour, and the model answer the green of a correct option.
 */
const PART_TONES = {
  answer: { panel: "bg-muted", title: "text-muted-foreground" },
  feedback: { panel: "bg-brand/10", title: "text-brand" },
  model: { panel: "bg-success/10", title: "text-success" },
  scheme: { panel: "bg-muted/50", title: "text-muted-foreground" },
} as const

/**
 * A labelled part of a question's review, on a panel of its own.
 * @param tone Which part it is, which sets its colour.
 */
function ReviewPart({
  title,
  tone,
  children,
}: {
  title: string
  tone: keyof typeof PART_TONES
  children: ReactNode
}) {
  const { panel, title: titleColour } = PART_TONES[tone]
  return (
    <div className={cn("mt-2.5 rounded-2xl px-4 py-3.5", panel)}>
      <h4 className={cn("mb-1 text-[15px] font-semibold", titleColour)}>{title}</h4>
      <div className="min-w-0 text-[17px] leading-relaxed">{children}</div>
    </div>
  )
}

/** One question with the learner's answer, the correct or model answer, and feedback. */
function ReviewedQuestion({ item, redrawn }: { item: ReviewItem; redrawn: boolean }) {
  return (
    <>
      <div className="min-w-0 text-[17px]">{examMarkdownRenderer(item.prompt)}</div>
      {redrawn ? <RedrawnNote prompt={item.prompt} /> : null}
      {item.type === "written" ? (
        <>
          <ReviewPart title="Your answer" tone="answer">
            {item.text.trim() ? (
              // Keeps the spaces typed, since code is often written without a fence. A figure's source
              // shows too, as it is what the learner wrote.
              <div className="[&_p]:whitespace-pre-wrap">{plainMarkdownRenderer(item.text)}</div>
            ) : (
              <p>Not answered</p>
            )}
          </ReviewPart>
          {item.feedback ? (
            <ReviewPart title="Feedback" tone="feedback">
              <p className="break-words">{item.feedback}</p>
            </ReviewPart>
          ) : null}
          {item.modelAnswer ? (
            <ReviewPart title="Model answer" tone="model">
              {examMarkdownRenderer(item.modelAnswer)}
            </ReviewPart>
          ) : null}
          {item.markScheme.length ? (
            <ReviewPart title="Mark scheme" tone="scheme">
              <MarkScheme points={item.markScheme} />
            </ReviewPart>
          ) : null}
        </>
      ) : (
        <>
          <div className="mt-3">
            <AnswerOptions
              type={item.type}
              options={item.options}
              selected={item.selectedOptionIds}
              correctIds={item.correctOptionIds}
              locked
              showLabels
              label={`Answers to question ${item.number}`}
              renderMarkdown={examMarkdownRenderer}
            />
          </div>
          {item.explanation ? (
            <ReviewPart title="Explanation" tone="feedback">
              {examMarkdownRenderer(item.explanation)}
            </ReviewPart>
          ) : null}
        </>
      )}
      {item.answerSource === "inferred" ? (
        <p className="mt-4 text-[15px] text-muted-foreground">
          The mark scheme didn&apos;t cover this question, so Blitz worked out the answer.
        </p>
      ) : null}
    </>
  )
}

/** A mark scheme: what earns marks, and how many. */
export function MarkScheme({ points }: { points: ReadonlyArray<{ point: string; marks: number }> }) {
  return (
    <ul className="divide-y divide-border">
      {points.map((point, index) => (
        <li key={index} className="flex items-baseline gap-4 py-2 first:pt-0 last:pb-0">
          <span className="min-w-0 flex-1 break-words">{point.point}</span>
          <span className="shrink-0 text-[15px] text-muted-foreground tabular-nums">
            {formatMarks(point.marks)} mark{point.marks === 1 ? "" : "s"}
          </span>
        </li>
      ))}
    </ul>
  )
}
