"use client"

/**
 * One question asked and checked straight away: drills, Review, practice
 * questions and a unit's Test tab. Choosing an option checks it; the other
 * types have a Check answer button. Afterwards the explanation shows below, and
 * the bar holds Ask Blitz beside Next, with a small link back to the lesson.
 *
 * Review can ask a question from memory first (`fromMemory`): the learner
 * thinks of the answer, sees the real one, and marks themselves Correct or
 * Incorrect. Showing the options instead turns it into an ordinary question.
 *
 * Give it a `key` per question, so each one starts afresh.
 */

import Link from "next/link"
import { useEffect, useRef, useState } from "react"

import { BlitzLogo } from "@/components/blitz-logo"
import { QuestionHeading, QuestionView } from "@/components/study/question-view"
import { StudyButton, StudyLink, StudyScreen } from "@/components/study/study-screen"
import { vibrateForAnswer } from "@/components/ui/interactive-blocks/answer-feedback"
import { plainMarkdownRenderer } from "@/components/ui/markdown"
import { useQuizShortcuts } from "@/hooks/use-quiz-shortcuts"
import { answeredQuestionPrompt, HINT_PROMPT, shownAnswerPrompt } from "@/lib/ask-blitz"
import { initialStructuredAnswer, isChoiceQuiz, structuredAnswerReady } from "@/lib/interactive-blocks"
import type { RecallReveal } from "@/lib/learning/client-contracts"
import type { CheckedAnswer, StudyQuestion } from "@/lib/study-question"

/** How long after the answer appears a mark is ignored, so a double tap can't give one. */
const REVEAL_GUARD_MS = 500

/** How a question asked from memory is answered. */
type FromMemory = {
  /** Fetches the answer without recording anything. */
  onReveal: () => Promise<RecallReveal>
  /** Records the learner's own mark. */
  onMark: (correct: boolean) => Promise<void>
}

/** Props for one question. */
type QuestionStepProps = {
  question: StudyQuestion
  /** Such as "1 of 7". */
  position?: string
  /** Where it comes from; the unit's title when left out. */
  source?: string
  /** Scores an answer. Throws with a message the learner can act on. */
  check: (answer: string[], confidence?: "guess") => Promise<CheckedAnswer>
  onNext: () => void
  /** Next, or Finish on the last question. */
  nextLabel?: string
  /** Moves past the question unanswered; leaves Skip out when not given. */
  onSkip?: () => void
  /** Opens Ask Blitz about this question, from the button that was pressed. */
  onAsk: (trigger: HTMLElement) => void
  /** Told what Ask Blitz should start with, at first and each time it changes. */
  onDraft: (prompt: string) => void
  /** Where the lesson covers this. */
  lessonHref?: string
  /** Asks the question from memory before showing its options. */
  fromMemory?: FromMemory
}

/** Renders the question with its bar. */
export function QuestionStep({
  question,
  position,
  source = question.unitTitle,
  check,
  onNext,
  nextLabel = "Next",
  onSkip,
  onAsk,
  onDraft,
  lessonHref,
  fromMemory,
}: QuestionStepProps) {
  const choice = isChoiceQuiz(question.type)
  // Single choices are checked as they are picked; everything else has a button.
  const needsCheck = !choice || question.type === "multiple-answer"
  const [answer, setAnswer] = useState<string[]>(() => (choice ? [] : initialStructuredAnswer(question)))
  const [checked, setChecked] = useState<CheckedAnswer>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const [guess, setGuess] = useState(false)
  const [remembering, setRemembering] = useState(Boolean(fromMemory))
  const [shown, setShown] = useState<RecallReveal>()
  const [marked, setMarked] = useState(false)
  /** When the answer to a question asked from memory appeared. */
  const shownAt = useRef(0)
  const scopeRef = useRef<HTMLDivElement>(null)
  const nextRef = useRef<HTMLButtonElement>(null)
  const ready = needsCheck && (choice ? answer.length > 0 : structuredAnswerReady(question.type, answer))

  useQuizShortcuts(scopeRef, {
    answerable: !remembering && !pending && !checked,
    lettered: question.type !== "true-false",
    onAdvance: checked ? onNext : undefined,
  })

  const draft = checked
    ? answeredQuestionPrompt(checked.answerKey, answer, checked.correct)
    : shown
      ? shownAnswerPrompt(shown.answer)
      : HINT_PROMPT
  useEffect(() => onDraft(draft), [draft, onDraft])

  // Moves on once the mark is saved. Done after the render that follows, so the
  // screen around it has counted the answer before it decides what comes next.
  const latestNext = useRef(onNext)
  useEffect(() => {
    latestNext.current = onNext
  })
  useEffect(() => {
    if (marked) latestNext.current()
  }, [marked])

  // Keyboard learners carry on with Enter, so focus follows to Next.
  useEffect(() => {
    if (checked) nextRef.current?.focus({ preventScroll: true })
  }, [checked])

  /** Runs one request, keeping the learner's answer when it fails. */
  async function run(work: () => Promise<void>, fallback: string): Promise<void> {
    if (pending) return
    setPending(true)
    setError("")
    try {
      await work()
    } catch (reason) {
      // A request that never got through throws a TypeError in the browser's own words.
      const readable = reason instanceof Error && !(reason instanceof TypeError) && reason.message
      setError(readable || fallback)
    } finally {
      setPending(false)
    }
  }

  /** Scores an answer and shows the result. */
  function submit(value: string[]): void {
    if (checked) return
    void run(async () => {
      const result = await check(value, guess ? "guess" : undefined)
      setChecked(result)
      vibrateForAnswer(result.correct)
    }, "Your answer couldn't be checked. Try again.")
  }

  /** Shows the answer to a question asked from memory. */
  function reveal(): void {
    if (!fromMemory) return
    void run(async () => {
      setShown(await fromMemory.onReveal())
      shownAt.current = performance.now()
    }, "The answer couldn't be shown. Try again, or show the options.")
  }

  /** Saves the learner's own mark, then moves on. */
  function mark(correct: boolean): void {
    if (!fromMemory || marked) return
    // Correct takes Show answer's place, so a double tap would land on it.
    if (performance.now() - shownAt.current < REVEAL_GUARD_MS) return
    void run(async () => {
      await fromMemory.onMark(correct)
      setMarked(true)
    }, "That couldn't be saved. Try again.")
  }

  /** Picks an option: checked at once for a single choice, toggled otherwise. */
  function pick(optionId: string): void {
    if (question.type !== "multiple-answer") {
      setAnswer([optionId])
      submit([optionId])
      return
    }
    // Kept in option order, whatever order they were pressed in.
    setAnswer((current) =>
      question.options
        .map(({ id }) => id)
        .filter((id) => (id === optionId ? !current.includes(id) : current.includes(id)))
    )
  }

  const askLink = (
    <StudyLink onClick={(event) => onAsk(event.currentTarget)}>
      <BlitzLogo mono size={16} className="size-4 text-brand" />
      {shown ? "Ask Blitz" : "Hint"}
    </StudyLink>
  )
  const skipLink = onSkip ? (
    <StudyLink onClick={onSkip} disabled={pending}>
      Skip
    </StudyLink>
  ) : null
  const problem = error ? (
    <p role="alert" className="mt-5 text-base text-destructive">
      {error}
    </p>
  ) : null

  if (remembering && fromMemory)
    return (
      <StudyScreen
        label={position ? `Question ${position}` : "Question"}
        links={
          <>
            {askLink}
            {skipLink}
          </>
        }
        actions={
          shown ? (
            <>
              <StudyButton
                variant="secondary"
                disabled={pending}
                onClick={() => mark(false)}
              >
                Incorrect
              </StudyButton>
              <StudyButton
                variant="brand"
                disabled={pending}
                onClick={() => mark(true)}
              >
                Correct
              </StudyButton>
            </>
          ) : (
            <>
              <StudyButton variant="secondary" disabled={pending} onClick={() => setRemembering(false)}>
                Show options
              </StudyButton>
              <StudyButton
                variant="brand"
                disabled={pending}
                onClick={reveal}
              >
                Show answer
              </StudyButton>
            </>
          )
        }
      >
        <QuestionHeading position={position} source={source} text={question.question} />
        <div aria-live="polite">
          {shown ? (
            <div className="mt-5 md:mt-6.5">
              <span className="sr-only">Answer: </span>
              <div className="text-xl leading-relaxed md:text-[23px]">
                {plainMarkdownRenderer(shown.answer, { inline: true })}
              </div>
              {shown.body ? (
                <div className="mt-1 text-[17px] md:text-lg">{plainMarkdownRenderer(shown.body)}</div>
              ) : null}
            </div>
          ) : (
            <p className="mt-2.5 text-[17px] text-muted-foreground md:mt-3.5 md:text-lg">
              Think of your answer, then compare.
            </p>
          )}
        </div>
        {problem}
      </StudyScreen>
    )

  return (
    <StudyScreen
      label={position ? `Question ${position}` : "Question"}
      scopeRef={scopeRef}
      links={
        checked ? (
          lessonHref ? (
            <StudyLink asChild>
              <Link href={lessonHref}>View in lesson</Link>
            </StudyLink>
          ) : null
        ) : (
          <>
            {askLink}
            <StudyLink aria-pressed={guess} onClick={() => setGuess((value) => !value)} className={guess ? "text-brand hover:text-brand" : undefined}>
              {guess ? "Marked as a guess" : "Mark as a guess"}
            </StudyLink>
            {skipLink}
          </>
        )
      }
      actions={
        checked ? (
          <>
            <StudyButton variant="secondary" onClick={(event) => onAsk(event.currentTarget)}>
              <BlitzLogo mono size={18} className="size-4.5 text-brand" />
              Ask Blitz
            </StudyButton>
            <StudyButton
              ref={nextRef}
              variant="brand"
              onClick={onNext}
              // Enter still held from Check answer would skip the explanation.
              onKeyDown={(event) => {
                if (event.repeat) event.preventDefault()
              }}
            >
              {nextLabel}
            </StudyButton>
          </>
        ) : needsCheck ? (
          <StudyButton
            variant="brand"
            data-quiz-check=""
            disabled={!ready || pending}
            onClick={() => submit(answer)}
          >
            {pending ? "Checking…" : "Check answer"}
          </StudyButton>
        ) : error ? (
          // Choosing an option usually checks it; this sends the same one again.
          <StudyButton variant="brand" onClick={() => submit(answer)}>
            Try again
          </StudyButton>
        ) : undefined
      }
    >
      <QuestionView
        question={question}
        position={position}
        source={source}
        answer={answer}
        checked={checked}
        locked={pending}
        pending={pending}
        cue={checked ? (checked.correct ? "correct" : "wrong") : undefined}
        onPick={pick}
        onChange={setAnswer}
      />
      <div aria-live="polite">
        {checked ? (
          <div className="mt-6 animate-in duration-300 fade-in slide-in-from-bottom-2 motion-reduce:animate-none">
            {/* Rows mark a choice; other types say it in words. */}
            <p
              className={
                choice
                  ? "sr-only"
                  : checked.correct
                    ? "mb-2 text-lg font-semibold text-success"
                    : "mb-2 text-lg font-semibold text-destructive"
              }
            >
              {checked.correct ? "Correct" : "Incorrect"}
            </p>
            {checked.explanation ? (
              <div className="text-[17px] md:text-lg">{plainMarkdownRenderer(checked.explanation)}</div>
            ) : null}
          </div>
        ) : null}
      </div>
      {problem}
    </StudyScreen>
  )
}
