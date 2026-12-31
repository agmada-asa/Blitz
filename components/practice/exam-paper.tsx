"use client"

/**
 * A timed exam paper being sat: every question on one page, the clock and
 * Submit in the header, and a segment per question that fills once it is
 * answered and goes to it when pressed. Answers save as they change, so a
 * reload resumes where the learner left off, and the paper is submitted when
 * time runs out. Marking happens on the server; this page never sees the
 * answers.
 */

import { useMutation } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { useEffect, useRef, useState } from "react"

import { COMPOSER_BOX, COMPOSER_TEXT } from "@/components/chat/composer-attachments"
import { MarkdownField } from "@/components/chat/markdown-field"
import { PageContainer } from "@/components/page-container"
import { PageHeader } from "@/components/page-header"
import { Countdown, useCountdown } from "@/components/study/countdown"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { AnswerOptions } from "@/components/ui/interactive-blocks/answer-options"
import { examMarkdownRenderer } from "@/components/ui/markdown"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { prefersStill } from "@/lib/client/motion"
import { hasFigure } from "@/lib/exam-figures"
import { MAX_WRITTEN_ANSWER_CHARS, type ExamAnswer } from "@/lib/exam-scoring"
import { splitQuestion } from "@/lib/study-question"
import { cn } from "@/lib/utils"

/** The exam page's data for one paper. */
type Session = NonNullable<FunctionReturnType<typeof api.exam.paperSession>>

/** A question as shown while the paper is sat, without its answer. */
type PaperQuestion = Session["questions"][number]

/** The attempt in progress. */
type ActiveAttempt = NonNullable<Session["active"]>

/** The learner's current answer to one question. */
type AnswerValue = { selected: string[]; text: string }

/** Answers keyed by question id. */
type AnswerState = Record<string, AnswerValue>

/** Delay after the last change before answers are saved. */
const AUTOSAVE_DELAY_MS = 800

/** Room left between the header and a question jumped to, in pixels. */
const QUESTION_GAP = 24

/**
 * A notice under the header: the header's own width and rounded while the
 * header floats, else a full-width strip.
 */
const NOTICE = "bg-muted px-5 text-[15px] nav-sidebar:mx-(--page-gap) nav-sidebar:rounded-2xl"

/** Joins a count and a noun, adding "s" for anything but one. */
function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`
}

/** Restores saved answers into editable state. */
function initialAnswers(attempt: ActiveAttempt): AnswerState {
  const state: AnswerState = {}
  for (const answer of attempt.answers)
    state[answer.questionId] = {
      selected: answer.selectedOptionIds ?? [],
      text: answer.text ?? "",
    }
  return state
}

/** Converts editable answers into the saved shape, one entry per touched question. */
function toPayload(questions: PaperQuestion[], answers: AnswerState): ExamAnswer[] {
  return questions.flatMap((question): ExamAnswer[] => {
    const value = answers[question.id]
    if (!value) return []
    return question.type === "written"
      ? [{ questionId: question.id, text: value.text }]
      : [{ questionId: question.id, selectedOptionIds: value.selected }]
  })
}

/** Returns whether a question has an answer. */
function hasAnswer(question: PaperQuestion, value: AnswerValue | undefined): boolean {
  if (!value) return false
  return question.type === "written" ? Boolean(value.text.trim()) : value.selected.length > 0
}

/**
 * Renders the paper and handles saving, the clock and submission.
 * @param onSubmitted Called with the attempt's ID once the server accepted the submission.
 */
export function ExamPaper({
  title,
  practiceHref,
  redrawn,
  questions,
  attempt,
  onSubmitted,
}: {
  title: string
  practiceHref: string
  /** Whether its figures were redrawn from a past paper. */
  redrawn: boolean
  questions: PaperQuestion[]
  attempt: ActiveAttempt
  onSubmitted: (attemptId: Id<"examAttempts">) => void
}) {
  const saveAnswers = useMutation(api.exam.saveAnswers)
  const [answers, setAnswers] = useState<AnswerState>(() => initialAnswers(attempt))
  // Counts the learner's changes; each one schedules a save.
  const [revision, setRevision] = useState(0)
  const [saveFailed, setSaveFailed] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState("")
  /** Stops the clock and the button from both submitting the paper. */
  const sending = useRef(false)
  /** The header and any notice under it, which cover the top of the page. */
  const headerRef = useRef<HTMLDivElement>(null)
  const remaining = useCountdown(attempt.deadlineAt, () => void submit(true))
  const timeUp = remaining === 0
  const locked = submitting || timeUp
  const unanswered = questions.filter((question) => !hasAnswer(question, answers[question.id])).length

  // Keeps the latest answers for the save timer. The paper's question list is
  // a fresh array after every save, so it must not cause another one itself.
  const latest = useRef({ answers, questions })
  useEffect(() => {
    latest.current = { answers, questions }
  })

  /** Whether an answer has changed since the last save began. */
  const unsaved = useRef(false)

  // Saves shortly after the learner stops changing answers.
  useEffect(() => {
    if (!revision) return
    const timer = window.setTimeout(() => {
      unsaved.current = false
      saveAnswers({
        attemptId: attempt.id,
        answers: toPayload(latest.current.questions, latest.current.answers),
      })
        .then(() => setSaveFailed(false))
        .catch(() => {
          unsaved.current = true
          setSaveFailed(true)
        })
    }, AUTOSAVE_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [attempt.id, revision, saveAnswers])

  // Leaving the paper before the pause still keeps the last change. A paper
  // being submitted already carries it.
  useEffect(
    () => () => {
      if (!unsaved.current || sending.current) return
      saveAnswers({
        attemptId: attempt.id,
        answers: toPayload(latest.current.questions, latest.current.answers),
      }).catch(() => {})
    },
    [attempt.id, saveAnswers]
  )

  /** Sends the final answers; the server marks them and records what was learned. */
  async function submit(auto: boolean): Promise<void> {
    if (sending.current) return
    sending.current = true
    setConfirming(false)
    setSubmitting(true)
    setSubmitError("")
    const response = await fetch("/api/practice/exam/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ attemptId: attempt.id, answers: toPayload(questions, answers), auto }),
    }).catch(() => null)
    if (response?.ok) return onSubmitted(attempt.id)
    const payload = (await response?.json().catch(() => null)) as { error?: unknown } | null
    setSubmitError(
      typeof payload?.error === "string"
        ? payload.error
        : "Your paper couldn't be submitted. Your answers are still here."
    )
    setSubmitting(false)
    sending.current = false
  }

  /** Updates one question's answer and schedules a save. */
  function change(questionId: string, value: Partial<AnswerValue>): void {
    if (locked) return
    setAnswers((current) => ({
      ...current,
      [questionId]: { ...(current[questionId] ?? { selected: [], text: "" }), ...value },
    }))
    unsaved.current = true
    setRevision((count) => count + 1)
  }

  /** Brings a question to just below the header, and below any notice under it. */
  function goToQuestion(questionId: string): void {
    const heading = document.getElementById(`question-${questionId}`)
    if (!heading || !headerRef.current) return
    const below = headerRef.current.getBoundingClientRect().bottom + QUESTION_GAP
    window.scrollBy({
      top: heading.getBoundingClientRect().top - below,
      behavior: prefersStill() ? "auto" : "smooth",
    })
  }

  return (
    <>
      <div ref={headerRef} className="sticky top-(--window-strip) z-30">
        <PageHeader
          back={{ href: practiceHref, label: "Practice" }}
          title={title}
          titleAsHeading
          center={<Countdown remaining={remaining} />}
          centerInline
          actions={
            <Button
              variant="brand"
              size="pill-sm"
              className="md:px-5"
              disabled={locked}
              onClick={() => setConfirming(true)}
            >
              {submitting ? "Submitting…" : "Submit"}
            </Button>
          }
          progress={questions.map((question) => ({
            key: question.id,
            // Follows the answers and not the scrolling, so a gap stands out before submitting.
            fill: hasAnswer(question, answers[question.id]) ? 1 : 0,
            there: 1,
            title: `Question ${question.number}`,
          }))}
          onSegment={goToQuestion}
        />
        {submitError ? (
          <div
            role="alert"
            className={cn(NOTICE, "flex flex-wrap items-center justify-center gap-x-4 gap-y-2 py-2.5")}
          >
            <p>{submitError}</p>
            <Button variant="brand" size="pill-sm" onClick={() => void submit(timeUp)}>
              Try again
            </Button>
          </div>
        ) : timeUp ? (
          <p role="status" className={cn(NOTICE, "py-3 text-center")}>
            Time is up. Submitting your paper.
          </p>
        ) : saveFailed ? (
          <p role="alert" className={cn(NOTICE, "py-3 text-center")}>
            Your answers aren&apos;t saving. Keep this page open; they are sent when you submit.
          </p>
        ) : null}
      </div>

      <PageContainer width="narrow" className="md:pt-10">
        <ol aria-label="Questions" className="divide-y divide-border">
          {questions.map((question) => (
            <li key={question.id} className="py-9 first:pt-0 last:pb-0 md:py-11">
              <PaperQuestionField
                question={question}
                redrawn={redrawn}
                value={answers[question.id]}
                locked={locked}
                onChange={(value) => change(question.id, value)}
              />
            </li>
          ))}
        </ol>
      </PageContainer>

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Submit paper</DialogTitle>
            <DialogDescription>
              {unanswered ? `${plural(unanswered, "question")} unanswered. ` : ""}
              You can&apos;t change your answers after you submit.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button variant="brand" onClick={() => void submit(false)}>
              Submit paper
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

/**
 * The number, marks and text of a question on a paper, which its editor page
 * shows the same way.
 * @param id Set on the heading and, with `-text`, on the question.
 * @param redrawn Whether its figures were redrawn from a past paper.
 */
export function PaperQuestionHeading({
  id,
  question,
  redrawn,
}: {
  id: string
  redrawn: boolean
  question: Pick<PaperQuestion, "number" | "marks" | "prompt">
}) {
  const { setup, ask, after } = splitQuestion(question.prompt)
  return (
    <>
      <h2 id={id} className="flex min-h-6.5 flex-wrap items-center gap-x-3 text-[15px] text-muted-foreground">
        <span>Question {question.number}</span>
        <span>{plural(question.marks, "mark")}</span>
      </h2>
      <div id={`${id}-text`} className="mt-1 min-w-0 text-[17px] break-words">
        {setup ? <div className={cn(ask && "mb-4")}>{examMarkdownRenderer(setup)}</div> : null}
        {ask ? (
          <p className="text-lg leading-snug font-semibold tracking-[-0.01em] text-pretty md:text-xl md:leading-snug">
            {examMarkdownRenderer(ask, { inline: true })}
          </p>
        ) : null}
        {after ? <div className="mt-3">{examMarkdownRenderer(after)}</div> : null}
      </div>
      {redrawn ? <RedrawnNote prompt={question.prompt} /> : null}
    </>
  )
}

/** Says that a past paper question's figure is a copy, which can have a mistake in it. */
export function RedrawnNote({ prompt }: { prompt: string }) {
  if (!hasFigure(prompt)) return null
  return (
    <p className="mt-3 text-[15px] text-muted-foreground">
      Redrawn from the paper. Check it against the original.
    </p>
  )
}

/** One question with the answer rows or box that fit its type. */
function PaperQuestionField({
  question,
  redrawn,
  value,
  locked,
  onChange,
}: {
  question: PaperQuestion
  redrawn: boolean
  value: AnswerValue | undefined
  locked: boolean
  onChange: (value: Partial<AnswerValue>) => void
}) {
  const id = `question-${question.id}`
  const selected = value?.selected ?? []
  const typed = value?.text.length ?? 0

  /** Picks an option. Picking a chosen one again clears it, so a question can be left blank. */
  function pick(optionId: string): void {
    onChange({
      selected:
        question.type === "multiple-answer"
          ? question.options
              .map((option) => option.id)
              .filter((entry) => (entry === optionId ? !selected.includes(entry) : selected.includes(entry)))
          : selected.includes(optionId)
            ? []
            : [optionId],
    })
  }

  return (
    <section aria-labelledby={`${id} ${id}-text`}>
      <PaperQuestionHeading id={id} question={question} redrawn={redrawn} />
      {question.type === "written" ? (
        <>
          {/* The same box as a chat's, so formatting shows as it is typed and Enter carries a list on. */}
          <div
            className={cn(
              COMPOSER_BOX,
              "mt-5 transition-shadow focus-within:ring-3 focus-within:ring-ring/50"
            )}
          >
            <MarkdownField
              aria-labelledby={`${id} ${id}-text`}
              value={value?.text ?? ""}
              maxLength={MAX_WRITTEN_ANSWER_CHARS}
              readOnly={locked}
              onChange={(event) => onChange({ text: event.target.value })}
              placeholder="Write your answer"
              className={cn(COMPOSER_TEXT, "min-h-36 text-[17px] leading-relaxed md:text-[17px]")}
            />
          </div>
          {typed > MAX_WRITTEN_ANSWER_CHARS * 0.8 ? (
            <p className="mt-2 text-[15px] text-muted-foreground tabular-nums">
              {typed} of {MAX_WRITTEN_ANSWER_CHARS} characters
            </p>
          ) : null}
        </>
      ) : (
        <>
          {question.type === "multiple-answer" ? (
            <p className="mt-2 text-[17px] text-muted-foreground">Choose all that apply.</p>
          ) : null}
          <div className="mt-5">
            <AnswerOptions
              type={question.type}
              options={question.options}
              selected={selected}
              locked={locked}
              label={`Answer to question ${question.number}`}
              size="large"
              renderMarkdown={examMarkdownRenderer}
              onPick={pick}
            />
          </div>
        </>
      )}
    </section>
  )
}
