"use client"

/**
 * Renders one-question-at-a-time deliberate study and test sessions.
 *
 * The component loads question-only data through the shared HTTP contract.
 * Practice sends each answer immediately. Test keeps selections local until
 * Finish, then submits each answer with a stable idempotency key so a failed
 * request can be retried without changing the recorded attempt.
 */

import Link from "next/link"
import { useEffect, useMemo, useState } from "react"

import { Button } from "@/components/ui/button"
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CancelIcon,
  CheckIcon,
} from "@/components/ui/icon"
import { Progress } from "@/components/ui/progress"
import { cn } from "@/lib/utils"
import {
  collectSessionDeck,
  getSessionProgress,
  makeAnswerSubmission,
  summarizeSessionResults,
  type SessionAnswer,
  type SessionAnswerResult,
  type SessionQuestion,
  type SessionQuestionPage,
  type SessionResultSummary,
} from "@/lib/learning/session-contracts"

/** Questions in one session; the session route serves at most this many per page. */
const DECK_SIZE = 20

/**
 * Route requests one load may make while a deck is short. Each request scans
 * up to ten stored pages, so a load reads at most a few hundred items before
 * offering Keep looking.
 */
const MAX_DECK_REQUESTS = 3

/** The two deliberate session modes supported by the routes. */
export type StudySessionMode = "practice" | "test"

/** Props shared by the project practice and test routes. */
export interface StudySessionProps {
  /** Project whose prepared questions should be shown. */
  readonly projectId: string
  /** Whether to score each answer immediately or at Finish. */
  readonly mode: StudySessionMode
  /** Optional project-owned topic filter. */
  readonly topicId?: string
}

/** Renders the deliberate session shell and its current question. */
export function StudySession({ projectId, mode, topicId }: StudySessionProps) {
  const [sessionId] = useState(createLocalSessionId)
  const [startedAt, setStartedAt] = useState(() => Date.now())
  const [deck, setDeck] = useState<SessionQuestionPage>()
  const [loadedKey, setLoadedKey] = useState<string>()
  const [loadError, setLoadError] = useState<string>()
  const [currentIndex, setCurrentIndex] = useState(0)
  const [draftAnswer, setDraftAnswer] = useState<SessionAnswer>()
  const [testAnswers, setTestAnswers] = useState<
    Record<string, SessionAnswer | undefined>
  >({})
  const [practiceResults, setPracticeResults] = useState<
    Record<string, SessionAnswerResult | undefined>
  >({})
  const [testResults, setTestResults] = useState<
    Record<string, SessionAnswerResult | undefined>
  >({})
  const [submitting, setSubmitting] = useState(false)
  const [finishing, setFinishing] = useState(false)
  const [finished, setFinished] = useState(false)
  const [testStarted, setTestStarted] = useState(false)
  const [testLocked, setTestLocked] = useState(false)
  const [complete, setComplete] = useState(false)
  const [requestError, setRequestError] = useState<string>()
  const requestKey = `${projectId}:${topicId ?? ""}`
  const [loadAttempt, setLoadAttempt] = useState(0)
  // Where an unfinished scan stopped, so Keep looking carries on from there
  // instead of scanning the same items again. On a short test's setup it
  // also carries the questions already loaded, which the next load keeps.
  const [resume, setResume] = useState<{
    key: string
    cursor: string
    existing?: readonly SessionQuestion[]
  }>()
  const resumeFrom = resume?.key === requestKey ? resume : undefined

  useEffect(() => {
    const controller = new AbortController()
    /** Requests one deck page from the session route. */
    const fetchPage = async (
      cursor: string | null,
      count: number
    ): Promise<SessionQuestionPage> => {
      const params = new URLSearchParams({ projectId, limit: String(count) })
      if (topicId) params.set("topicId", topicId)
      if (cursor) params.set("cursor", cursor)
      const response = await fetch(
        `/api/learning/session?${params.toString()}`,
        { signal: controller.signal }
      )
      const body = (await response.json()) as unknown
      if (!response.ok) throw new Error(readError(body))
      return body as SessionQuestionPage
    }
    void collectSessionDeck(fetchPage, {
      limit: DECK_SIZE,
      maxRequests: MAX_DECK_REQUESTS,
      cursor: resumeFrom?.cursor,
      existing: resumeFrom?.existing,
    })
      .then((page) => {
        setDeck(page)
        setLoadError(undefined)
        setLoadedKey(requestKey)
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return
        setLoadError(
          error instanceof Error
            ? error.message
            : "Questions could not be loaded"
        )
        setLoadedKey(requestKey)
      })
    return () => controller.abort()
  }, [loadAttempt, projectId, requestKey, resumeFrom, topicId])

  const questions = useMemo(() => deck?.items ?? [], [deck])
  const question = questions[currentIndex]
  const selectedAnswer =
    mode === "test"
      ? question
        ? testAnswers[question.itemId]
        : undefined
      : draftAnswer
  const practiceResult = question ? practiceResults[question.itemId] : undefined
  const progress = useMemo(
    () => getSessionProgress(questions, testAnswers),
    [questions, testAnswers]
  )

  /** Changes the current question while clearing practice-only draft state. */
  function moveTo(index: number): void {
    setCurrentIndex(index)
    setDraftAnswer(undefined)
    setRequestError(undefined)
  }

  /** Advances after an answered practice question or an intentional skip. */
  function advance(): void {
    if (currentIndex >= questions.length - 1) {
      setComplete(true)
      return
    }
    moveTo(currentIndex + 1)
  }

  /** Stores a test answer or submits a practice answer to the server. */
  function chooseAnswer(answer: SessionAnswer): void {
    if (
      !question ||
      submitting ||
      practiceResult ||
      (mode === "test" && testLocked)
    )
      return
    if (mode === "test") {
      setTestAnswers((previous) => ({
        ...previous,
        [question.itemId]: answer,
      }))
      return
    }
    setDraftAnswer(answer)
    if (question.type !== "multiple-answer") void submitPractice(answer)
  }

  /** Toggles one option in a multiple-answer selection. */
  function toggleMultipleOption(optionId: string): void {
    const current = Array.isArray(selectedAnswer) ? selectedAnswer : []
    const next = current.includes(optionId)
      ? current.filter((id) => id !== optionId)
      : [...current, optionId]
    chooseAnswer(next)
  }

  /** Posts one practice answer and stores the server's feedback. */
  async function submitPractice(answer: SessionAnswer): Promise<void> {
    if (!question || submitting) return
    setSubmitting(true)
    setRequestError(undefined)
    try {
      const result = await postAnswer(
        makeAnswerSubmission(sessionId, question, answer, startedAt),
        projectId
      )
      if (result.status === "invalid") {
        setRequestError("That answer could not be checked. Try again.")
      } else {
        setPracticeResults((previous) => ({
          ...previous,
          [question.itemId]: result,
        }))
      }
    } catch (error) {
      setRequestError(
        error instanceof Error ? error.message : "Answer could not be saved"
      )
    } finally {
      setSubmitting(false)
    }
  }

  /** Submits answered test questions once, retaining partial results on failure. */
  async function finishTest(): Promise<void> {
    if (finishing) return
    setTestLocked(true)
    setFinishing(true)
    setRequestError(undefined)
    const nextResults = { ...testResults }
    try {
      for (const candidate of questions) {
        const answer = testAnswers[candidate.itemId]
        if (answer === undefined || nextResults[candidate.itemId]) continue
        const result = await postAnswer(
          makeAnswerSubmission(sessionId, candidate, answer, startedAt),
          projectId
        )
        if (result.status === "invalid")
          throw new Error("One answer could not be checked")
        nextResults[candidate.itemId] = result
        setTestResults({ ...nextResults })
      }
      setFinished(true)
    } catch (error) {
      setRequestError(
        error instanceof Error
          ? `${error.message}. Finish again to retry the remaining answers.`
          : "Some answers could not be saved. Finish again to retry."
      )
    } finally {
      setFinishing(false)
    }
  }

  /** Starts the test timer only after the learner chooses to begin. */
  function startTest(): void {
    setStartedAt(Date.now())
    setTestStarted(true)
  }

  if (loadedKey !== requestKey)
    return <SessionStatus message="Loading questions…" />
  if (deck === undefined)
    return (
      <SessionStatus
        message={loadError ?? "Questions could not be loaded"}
        projectId={projectId}
        onRetry={() => {
          setLoadError(undefined)
          setLoadedKey(undefined)
          setLoadAttempt((attempt) => attempt + 1)
        }}
      />
    )
  if (loadError)
    return (
      <SessionStatus
        message={loadError}
        projectId={projectId}
        onRetry={() => {
          setLoadError(undefined)
          setLoadedKey(undefined)
          setLoadAttempt((attempt) => attempt + 1)
        }}
      />
    )
  if (!questions.length)
    return deck.isDone || !deck.continueCursor ? (
      <SessionStatus
        message="There are no questions in this selection yet."
        projectId={projectId}
      />
    ) : (
      <SessionStatus
        message="No questions turned up in the first part of this project. Keep looking through the rest?"
        projectId={projectId}
        retryLabel="Keep looking"
        onRetry={() => {
          setLoadedKey(undefined)
          setResume({ key: requestKey, cursor: deck.continueCursor })
          // Loads again even if the cursor matches the last one.
          setLoadAttempt((attempt) => attempt + 1)
        }}
      />
    )
  if (mode === "test" && finished)
    return (
      <TestResults
        questions={questions}
        results={testResults}
        answers={testAnswers}
        progress={progress}
        projectId={projectId}
      />
    )
  if (mode === "test" && !testStarted)
    return (
      <TestSetup
        projectId={projectId}
        questionCount={questions.length}
        onStart={startTest}
        onKeepLooking={
          // A short deck whose scan stopped early can look further before
          // the test starts; once started, its deck stays as it is.
          !deck.isDone && deck.continueCursor && questions.length < DECK_SIZE
            ? () => {
                setLoadedKey(undefined)
                setResume({
                  key: requestKey,
                  cursor: deck.continueCursor,
                  existing: questions,
                })
              }
            : undefined
        }
      />
    )
  if (mode === "practice" && complete)
    return !deck.isDone && deck.continueCursor ? (
      <SessionStatus
        message="Questions complete. This project has more further on."
        projectId={projectId}
        retryLabel="Keep going"
        onRetry={() => {
          // Carry on from where this deck's scan stopped, as a fresh round.
          setComplete(false)
          moveTo(0)
          setPracticeResults({})
          setLoadedKey(undefined)
          setResume({ key: requestKey, cursor: deck.continueCursor })
          setLoadAttempt((attempt) => attempt + 1)
        }}
      />
    ) : (
      <SessionStatus
        message="Questions complete."
        projectId={projectId}
      />
    )
  if (!question)
    return (
      <SessionStatus message="This session has ended." projectId={projectId} />
    )

  const answeredTest = mode === "test" && selectedAnswer !== undefined
  const canCheckMultiple =
    question.type === "multiple-answer" &&
    Array.isArray(selectedAnswer) &&
    selectedAnswer.length > 0
  const isLast = currentIndex === questions.length - 1

  return (
    <main className="mx-auto flex min-h-svh w-full max-w-2xl flex-col px-4 py-6 font-sans text-foreground selection:bg-brand selection:text-brand-foreground sm:px-6 sm:py-10">
      <header>
        <div className="flex items-center justify-between gap-3">
          <ExitButton projectId={projectId} />
          <p className="text-sm text-muted-foreground tabular-nums">
            {currentIndex + 1} of {questions.length}
          </p>
        </div>
        <Progress
          value={((currentIndex + 1) / questions.length) * 100}
          aria-label={`Question ${currentIndex + 1} of ${questions.length}`}
          className="mt-3 h-1 [&_[data-slot=progress-indicator]]:bg-brand"
        />
      </header>

      <section
        className="mt-8"
        aria-label={`Question ${currentIndex + 1}`}
      >
        <p className="mb-3 text-xs text-muted-foreground">
          {mode === "test" ? "Test · Results at the end" : "Questions"}
        </p>
        <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
          <h1 className="text-base leading-relaxed font-medium break-words sm:text-lg">
            {question.prompt}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {questionHint(question)}
          </p>

          <div
            className="mt-4 grid gap-2"
            role={question.type === "multiple-answer" ? "group" : "radiogroup"}
            aria-label={
              question.type === "multiple-answer"
                ? "Select all that apply"
                : "Answer options"
            }
            aria-busy={submitting || finishing}
          >
            {sessionOptions(question).map((option, index) => {
              const selected = isOptionSelected(
                question,
                selectedAnswer,
                option.id
              )
              const correct = optionIsCorrect(
                question,
                practiceResult,
                option.id
              )
              return (
                <Button
                  key={option.id}
                  type="button"
                  role={
                    question.type === "multiple-answer" ? "checkbox" : "radio"
                  }
                  disabled={
                    submitting ||
                    Boolean(practiceResult) ||
                    (mode === "test" && testLocked)
                  }
                  aria-pressed={selected}
                  aria-checked={selected}
                  aria-label={sessionOptionLabel(
                    option.text,
                    selected,
                    practiceResult,
                    correct
                  )}
                  onClick={() =>
                    question.type === "multiple-answer"
                      ? toggleMultipleOption(option.id)
                      : chooseAnswer(
                          question.type === "true-false"
                            ? option.id === "true"
                            : option.id
                        )
                  }
                  variant="ghost"
                  className={sessionOptionClass(
                    practiceResult,
                    selected,
                    correct
                  )}
                >
                  <OptionMarker
                    question={question}
                    index={index}
                    result={practiceResult}
                    selected={selected}
                    correct={correct}
                  />
                  <span className="min-w-0 flex-1 break-words">
                    {option.text}
                  </span>
                </Button>
              )
            })}
          </div>
        </div>

        {requestError ? (
          <p className="mt-4 text-sm text-destructive" role="alert">
            {requestError}
          </p>
        ) : null}
        {practiceResult ? <AnswerFeedback result={practiceResult} /> : null}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          {mode === "test" && currentIndex > 0 ? (
            <Button
              variant="outline"
              className={secondaryActionClass}
              onClick={() => moveTo(currentIndex - 1)}
              disabled={testLocked}
            >
              <ArrowLeftIcon aria-hidden="true" /> Back
            </Button>
          ) : null}
          <div className="ml-auto flex gap-2">
            {mode === "test" && !isLast ? (
              <Button
                variant={answeredTest ? "default" : "outline"}
                className={
                  answeredTest ? primaryActionClass : secondaryActionClass
                }
                onClick={() => moveTo(currentIndex + 1)}
                disabled={testLocked}
              >
                {answeredTest ? "Next" : "Skip"}
                <ArrowRightIcon aria-hidden="true" />
              </Button>
            ) : mode === "test" ? (
              <Button
                className={primaryActionClass}
                onClick={() => void finishTest()}
                disabled={finishing}
              >
                {finishing
                  ? "Saving…"
                  : testLocked
                    ? "Retry remaining"
                    : "Finish test"}
              </Button>
            ) : question.type === "multiple-answer" && !practiceResult ? (
              <Button
                className={primaryActionClass}
                onClick={() => void submitPractice(selectedAnswer ?? [])}
                disabled={!canCheckMultiple}
              >
                Check answer
              </Button>
            ) : practiceResult ? (
              <Button
                className={primaryActionClass}
                onClick={advance}
                disabled={submitting}
              >
                {isLast ? "Finish" : "Next"}
                <ArrowRightIcon aria-hidden="true" />
              </Button>
            ) : null}
            {mode === "practice" && !practiceResult ? (
              <Button
                variant="outline"
                className={secondaryActionClass}
                onClick={advance}
                disabled={submitting}
              >
                Skip
              </Button>
            ) : null}
          </div>
        </div>
      </section>
    </main>
  )
}

/** Pill styling for the forward action, matching the drill's Next button. */
const primaryActionClass =
  "min-h-11 rounded-full bg-brand px-6 text-brand-foreground hover:bg-brand/85"

/** Pill styling for Back and Skip, kept subordinate to the forward action. */
const secondaryActionClass = "min-h-11 rounded-full px-5"

/** Leaves the session for the project page. */
function ExitButton({ projectId }: { projectId: string }) {
  return (
    <Button asChild variant="ghost" size="sm" className="-ml-2 min-h-9">
      <Link href={`/projects/${encodeURIComponent(projectId)}`}>
        <ArrowLeftIcon aria-hidden="true" /> Exit
      </Link>
    </Button>
  )
}

/**
 * Shows an option's letter, or once scored a tick or cross for the correct and
 * wrongly chosen options. Multiple-answer markers are square, like checkboxes.
 * True-false options have no letter, so they show nothing until scored.
 * Decorative: the option's accessible name already carries its state.
 */
function OptionMarker({
  question,
  index,
  result,
  selected,
  correct,
}: {
  question: SessionQuestion
  index: number
  result: SessionAnswerResult | undefined
  selected: boolean
  correct: boolean
}) {
  const showFeedback = Boolean(result?.feedback)
  const scoredIcon =
    showFeedback && correct ? (
      <CheckIcon className="size-4" />
    ) : showFeedback && selected ? (
      <CancelIcon className="size-4" />
    ) : null
  if (question.type === "true-false" && !scoredIcon) return null
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-7 shrink-0 items-center justify-center border border-border text-xs text-muted-foreground",
        question.type === "multiple-answer" ? "rounded-md" : "rounded-full",
        selected && !showFeedback && "border-brand bg-brand text-brand-foreground",
        showFeedback &&
          correct &&
          "border-emerald-500/60 text-emerald-700 dark:text-emerald-300",
        showFeedback &&
          selected &&
          !correct &&
          "border-destructive/60 text-destructive"
      )}
    >
      {scoredIcon ?? String.fromCharCode(65 + index)}
    </span>
  )
}

/** Shows the number of loaded test questions before starting the timed session. */
function TestSetup({
  projectId,
  questionCount,
  onStart,
  onKeepLooking,
}: {
  projectId: string
  questionCount: number
  onStart: () => void
  /** Looks further for questions; set only while the deck may have more. */
  onKeepLooking?: () => void
}) {
  return (
    <main className="mx-auto flex min-h-svh w-full max-w-2xl flex-col px-4 py-6 font-sans text-foreground sm:px-6 sm:py-10">
      <header>
        <ExitButton projectId={projectId} />
      </header>
      <section className="mt-8 rounded-xl border border-border bg-card p-5 sm:p-6">
        <h1 className="font-heading text-xl font-semibold">Timed test</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {questionCount} {questionCount === 1 ? "question" : "questions"}
          {onKeepLooking ? " so far" : ""} · Results at the end
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          <Button onClick={onStart} className={primaryActionClass}>
            Start test
          </Button>
          {onKeepLooking ? (
            <Button
              variant="outline"
              onClick={onKeepLooking}
              className={secondaryActionClass}
            >
              Keep looking
            </Button>
          ) : null}
        </div>
      </section>
    </main>
  )
}

/** Renders a status or empty state without inventing progress data. */
function SessionStatus({
  message,
  projectId,
  onRetry,
  retryLabel = "Try again",
}: {
  message: string
  projectId?: string
  onRetry?: () => void
  /** Label of the retry button, when `onRetry` is set. */
  retryLabel?: string
}) {
  return (
    <main className="flex min-h-svh items-center justify-center bg-background px-5 text-center font-sans text-foreground">
      <div className="max-w-md space-y-5">
      <p className="text-sm text-muted-foreground">{message}</p>
        <div className="flex justify-center gap-2">
          {onRetry ? (
            <Button variant="outline" onClick={onRetry}>
              {retryLabel}
            </Button>
          ) : null}
          {projectId ? (
            <Button asChild variant="ghost">
              <Link href={`/projects/${encodeURIComponent(projectId)}`}>
                Back to project
              </Link>
            </Button>
          ) : null}
        </div>
      </div>
    </main>
  )
}

/** Renders server feedback after a practice answer. */
function AnswerFeedback({ result }: { result: SessionAnswerResult }) {
  return (
    <div className="mt-6 space-y-1.5" role="status">
      <p
        className={
          result.status === "correct"
          ? "text-sm font-medium text-emerald-600 dark:text-emerald-300"
          : "text-sm font-medium text-destructive"
        }
      >
        {result.status === "correct"
          ? "Correct"
          : result.status === "incorrect"
            ? "Incorrect"
            : "Answer could not be scored"}
      </p>
      {result.feedback?.body ? (
        <p className="text-sm leading-relaxed text-muted-foreground">
          {result.feedback.body}
        </p>
      ) : null}
    </div>
  )
}

/** Renders real test results and the explanations returned by the server. */
function TestResults({
  questions,
  results,
  answers,
  progress,
  projectId,
}: {
  questions: readonly SessionQuestion[]
  results: Readonly<Record<string, SessionAnswerResult | undefined>>
  answers: Readonly<Record<string, SessionAnswer | undefined>>
  progress: { total: number; answered: number; unanswered: number }
  projectId: string
}) {
  const summary: SessionResultSummary = summarizeSessionResults(
    progress.total,
    Object.values(results).filter(
      (result): result is SessionAnswerResult => result !== undefined
    ),
    progress.unanswered
  )
  return (
    <main className="min-h-svh px-4 py-6 font-sans text-foreground sm:px-6 sm:py-10">
      <div className="mx-auto max-w-2xl">
        <ExitButton projectId={projectId} />
        <h1 className="mt-8 font-heading text-2xl font-semibold">
          Test results
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {summary.correct} correct · {summary.incorrect} incorrect ·{" "}
          {summary.unanswered} unanswered
        </p>
        <div className="mt-10 space-y-7">
          {questions.map((question) => {
            const result = results[question.itemId]
            return (
              <article
                key={question.itemId}
                className="border-t border-border py-4"
              >
                <h2 className="font-medium">{question.prompt}</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {result
                    ? result.status === "correct"
                      ? "Correct"
                      : result.status === "incorrect"
                        ? "Incorrect"
                        : "Could not score this answer"
                    : "Unanswered"}
                </p>
                {result ? (
                  <div
                    className="mt-4 space-y-2"
                    role={
                      question.type === "multiple-answer"
                        ? "group"
                        : "radiogroup"
                    }
                    aria-label="Answer options"
                  >
                    {sessionOptions(question).map((option, index) => {
                      const selected = isOptionSelected(
                        question,
                        answers[question.itemId],
                        option.id
                      )
                      const correct = optionIsCorrect(
                        question,
                        result,
                        option.id
                      )
                      return (
                        <div
                          key={option.id}
                          role={
                            question.type === "multiple-answer"
                              ? "checkbox"
                              : "radio"
                          }
                          aria-checked={selected}
                          aria-disabled="true"
                          aria-label={sessionOptionLabel(
                            option.text,
                            selected,
                            result,
                            correct
                          )}
                          className={sessionOptionClass(
                            result,
                            selected,
                            correct
                          )}
                        >
                          <OptionMarker
                            question={question}
                            index={index}
                            result={result}
                            selected={selected}
                            correct={correct}
                          />
                          <span className="min-w-0 flex-1 break-words">
                            {option.text}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                ) : null}
                {result?.feedback?.body ? (
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                    {result.feedback.body}
                  </p>
                ) : null}
              </article>
            )
          })}
        </div>
        <Button asChild className={cn("mt-7", primaryActionClass)}>
          <Link href={`/projects/${encodeURIComponent(projectId)}/practice`}>
            Back to Practice
          </Link>
        </Button>
      </div>
    </main>
  )
}

/** Converts a question into display options, including true-false labels. */
function sessionOptions(
  question: SessionQuestion
): readonly { id: string; text: string }[] {
  if (question.type === "true-false")
    return [
      { id: "true", text: "True" },
      { id: "false", text: "False" },
    ]
  return question.options ?? []
}

/** The instruction under a question, worded like the drill's quiz hints. */
function questionHint(question: SessionQuestion): string {
  if (question.type === "multiple-answer") return "Choose all that apply"
  if (question.type === "true-false") return "True or false"
  return "Choose one"
}

/** Reports whether one option is currently selected in the session. */
function isOptionSelected(
  question: SessionQuestion,
  answer: SessionAnswer | undefined,
  optionId: string
): boolean {
  if (question.type === "multiple-answer")
    return Array.isArray(answer) && answer.includes(optionId)
  if (question.type === "true-false") return answer === (optionId === "true")
  return answer === optionId
}

/** Highlights the server-confirmed correct option after practice feedback. */
function optionIsCorrect(
  question: SessionQuestion,
  result: SessionAnswerResult | undefined,
  optionId: string
): boolean {
  if (!result?.feedback) return false
  if (question.type === "true-false")
    return result.feedback.correctAnswer === (optionId === "true")
  if (question.type === "single-choice")
    return result.feedback.correctOptionId === optionId
  return result.feedback.correctOptionIds?.includes(optionId) ?? false
}

/** Applies neutral, selected, and post-score option states consistently. */
function sessionOptionClass(
  result: SessionAnswerResult | undefined,
  selected: boolean,
  correct: boolean
): string {
  const showFeedback = Boolean(result?.feedback)
  return cn(
    "flex h-auto min-h-11 w-full cursor-pointer items-center justify-start gap-3 rounded-xl border border-border bg-background px-3 py-2.5 text-left text-sm leading-5 font-normal whitespace-normal text-foreground transition-colors hover:border-brand/50 hover:bg-brand/10 disabled:cursor-default disabled:opacity-100",
    selected &&
      !showFeedback &&
      "border-brand/70 bg-brand/15 text-foreground hover:border-brand/80 hover:bg-brand/25",
    showFeedback &&
      correct &&
      "border-emerald-500/60 bg-emerald-500/10 text-foreground",
    showFeedback &&
      selected &&
      !correct &&
      "border-destructive/60 bg-destructive/10 text-foreground"
  )
}

/** Gives assistive technology the same answer state shown by the color and icon. */
function sessionOptionLabel(
  text: string,
  selected: boolean,
  result: SessionAnswerResult | undefined,
  correct: boolean
): string {
  if (!result?.feedback) return text
  if (correct) return `${text}, correct answer`
  if (selected) return `${text}, your answer was incorrect`
  return text
}

/** Posts one answer through the route shared by browser and native clients. */
async function postAnswer(
  submission: ReturnType<typeof makeAnswerSubmission>,
  projectId: string
): Promise<SessionAnswerResult> {
  const response = await fetch("/api/learning/answer", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      projectId,
      itemId: submission.itemId,
      clientEventId: submission.attemptId,
      occurredAt: submission.occurredAt,
      answer: submission.answer,
    }),
  })
  const body = (await response.json()) as unknown
  if (!response.ok) throw new Error(readError(body))
  if (!body || typeof body !== "object")
    throw new Error("Answer response is invalid")
  const result = body as Omit<SessionAnswerResult, "attemptId" | "itemId">
  return {
    ...result,
    attemptId: submission.attemptId,
    itemId: submission.itemId,
  }
}

/** Extracts a safe API error message from an unknown JSON response. */
function readError(body: unknown): string {
  if (
    body &&
    typeof body === "object" &&
    "error" in body &&
    typeof body.error === "string"
  )
    return body.error
  return "Learning service is unavailable"
}

/** Creates a stable-enough per-mount session identifier without a dependency. */
function createLocalSessionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function")
    return crypto.randomUUID()
  return `session_${Date.now()}_${Math.random().toString(36).slice(2)}`
}
