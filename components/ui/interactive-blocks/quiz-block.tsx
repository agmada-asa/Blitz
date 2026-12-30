"use client"

/**
 * Renders an inline quiz from a ```quiz Markdown block. What a question sets up, such as a list, code or
 * a formula, is drawn above it as in a lesson, and what is asked is in bold just above the hint.
 *
 * Single-choice and true-false questions submit as soon as an option is chosen; multiple-answer
 * questions collect a selection and use a `Check answer` button. Cloze, ordering, matching, and code-output
 * questions use `StructuredAnswer` and also submit with `Check answer`. Answers are scored by the provider's
 * `onQuizAnswer` handler when present (falling back to local grading when it returns null) and shown
 * with icons and text, the explanation, and `Try again` for incorrect answers. A freshly checked answer
 * also plays a short pulse or shake and buzzes phones (see `answer-feedback.ts`). Number keys pick an
 * option and Enter checks it, for the quiz that owns the keyboard (see `hooks/use-quiz-shortcuts.ts`).
 * Recorded answers from the provider restore the answered state after a reload.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react"
import {
  clozeDisplayText,
  gradeQuizAnswer,
  initialStructuredAnswer,
  isChoiceQuiz,
  structuredAnswerReady,
  type QuizBlock,
} from "@/lib/interactive-blocks"
import { splitQuestion } from "@/lib/study-question"
import { cn } from "@/lib/utils"
import { Fold } from "@/components/motion/fold"
import { Button } from "@/components/ui/button"
import {
  CancelIcon,
  CheckCircleIcon,
  LoadingIcon,
  RotateLeftIcon,
} from "@/components/ui/icon"
import {
  useInteractiveBlocks,
  type MarkdownRenderer,
} from "@/components/ui/interactive-blocks/context"
import { AnswerOptions } from "@/components/ui/interactive-blocks/answer-options"
import {
  vibrateForAnswer,
  type AnswerCue,
} from "@/components/ui/interactive-blocks/answer-feedback"
import { GuessToggle } from "@/components/ui/interactive-blocks/guess-toggle"
import { QuizSaveAction } from "@/components/ui/interactive-blocks/quiz-save"
import { useQuizShortcuts } from "@/hooks/use-quiz-shortcuts"
import {
  StructuredAnswer,
  structuredHints,
} from "@/components/ui/interactive-blocks/structured-answer"

/** Progress of the learner's current attempt. */
type QuizAttempt =
  | { status: "idle"; selected: string[] }
  | { status: "pending"; selected: string[] }
  | { status: "answered"; selected: string[]; correct: boolean }
  | { status: "error"; selected: string[] }

/** Visible instruction under the question for each quiz type. */
const quizHints: Record<QuizBlock["type"], string> = {
  "single-choice": "Choose one.",
  "multiple-answer": "Choose all that apply.",
  "true-false": "True or false?",
  ...structuredHints,
}

/**
 * Renders one interactive quiz.
 * @param block Validated quiz block.
 * @param renderMarkdown Renders the question, options, and explanation as non-interactive Markdown.
 * @returns The quiz with its options, feedback, and recovery actions.
 */
export function QuizBlockView({
  block,
  renderMarkdown,
}: {
  block: QuizBlock
  renderMarkdown: MarkdownRenderer
}) {
  const { onQuizAnswer, acceptsConfidence, answeredQuizzes, quizSaving, streaming } =
    useInteractiveBlocks()
  const baseId = useId()
  const questionId = `${baseId}-question`
  const setupId = `${baseId}-setup`
  const afterId = `${baseId}-after`
  const hintId = `${baseId}-hint`
  const { setup, ask, after } = useMemo(
    () => splitQuestion(block.type === "cloze" ? clozeDisplayText(block.question) : block.question),
    [block.type, block.question]
  )
  const sectionRef = useRef<HTMLElement>(null)
  const optionsRef = useRef<HTMLDivElement>(null)
  const feedbackRef = useRef<HTMLDivElement>(null)
  const focusFirstOption = useRef(false)
  // Undefined until the learner acts, so a recorded answer that loads later still appears.
  const [localAttempt, setLocalAttempt] = useState<QuizAttempt>()
  const [guessing, setGuessing] = useState(false)

  const recorded = answeredQuizzes?.[block.id]
  const validIds = new Set(block.options.map((option) => option.id))
  const structured = !isChoiceQuiz(block.type)
  /** The attempt a new or retried question starts from. */
  const freshAttempt = (): QuizAttempt => ({
    status: "idle",
    selected: structured ? initialStructuredAnswer(block) : [],
  })
  const attempt: QuizAttempt =
    localAttempt ??
    (recorded
      ? {
          status: "answered",
          // Structured answers are typed or arranged values, not option ids.
          selected: structured
            ? recorded.selectedOptionIds
            : recorded.selectedOptionIds.filter((id) => validIds.has(id)),
          correct: recorded.correct,
        }
      : freshAttempt())
  const multiple = block.type === "multiple-answer"
  // Formats that collect an answer first and check it with a button.
  const checked = multiple || structured
  const locked = attempt.status === "pending" || attempt.status === "answered"
  useQuizShortcuts(sectionRef, {
    answerable: !locked,
    lettered: block.type !== "true-false",
  })
  // The cue plays only for an answer checked in this view, so a recorded answer does not replay on load.
  const cue: AnswerCue | undefined =
    localAttempt?.status === "answered"
      ? localAttempt.correct
        ? "correct"
        : "wrong"
      : undefined

  /**
   * Scores a selection with the provider handler, falling back to local grading when it returns null
   * or no handler exists. A thrown handler error leaves the selection in a retryable error state.
   * @param selected Option ids to submit.
   */
  async function submit(selected: string[]) {
    if (attempt.status === "pending" || selected.length === 0) return
    if (structured && !structuredAnswerReady(block.type, selected)) return
    setLocalAttempt({ status: "pending", selected })
    try {
      const result = onQuizAnswer
        ? await onQuizAnswer(block, selected, guessing ? "guess" : undefined)
        : null
      const correct = result ? result.correct : gradeQuizAnswer(block, selected)
      setLocalAttempt({ status: "answered", selected, correct })
      vibrateForAnswer(correct)
    } catch {
      setLocalAttempt({ status: "error", selected })
    }
    // The Check answer button disappears after a checked submission, so keep focus nearby.
    if (checked) feedbackRef.current?.focus()
  }

  // After Try again, the button disappears, so focus moves to the first option once it is unlocked.
  useEffect(() => {
    if (!focusFirstOption.current || attempt.status !== "idle") return
    focusFirstOption.current = false
    optionsRef.current
      ?.querySelector<HTMLElement>(
        "[data-quiz-option], input, textarea, button:not(:disabled)"
      )
      ?.focus()
  }, [attempt.status])

  /** Starts a new attempt and returns focus to the first option. */
  function tryAgain() {
    focusFirstOption.current = true
    setLocalAttempt(freshAttempt())
  }

  /**
   * Adds or removes a multiple-answer option before checking.
   * @param optionId Option to toggle.
   * @param checked Whether the option is now selected.
   */
  function toggle(optionId: string, checked: boolean) {
    if (locked) return
    // Functional update so rapid toggles in one frame all apply.
    setLocalAttempt((current) => {
      // An answered attempt never reaches here (it is locked); an error keeps its selection.
      const previous =
        current && current.status !== "answered" ? current.selected : []
      const selected = checked
        ? [...previous, optionId]
        : previous.filter((id) => id !== optionId)
      // Keep option order stable regardless of click order.
      return {
        status: "idle",
        selected: block.options
          .map((option) => option.id)
          .filter((id) => selected.includes(id)),
      }
    })
  }

  return (
    <section
      ref={sectionRef}
      className="interactive-block rounded-[18px] border border-border bg-card px-4.5 py-5 [--answer-row:var(--background)] md:rounded-[22px] md:px-7 md:py-6.5"
      aria-labelledby={questionId}
      data-quiz-id={block.id}
      data-quiz-scope=""
    >
      {setup ? (
        <div id={setupId} className="mb-5 text-[17px]">
          {renderMarkdown(setup)}
        </div>
      ) : null}
      <fieldset
        className="min-w-0"
        aria-describedby={[setup && setupId, after && afterId, hintId].filter(Boolean).join(" ")}
      >
        <legend className={ask ? "w-full" : "sr-only"}>
          <span
            id={questionId}
            className="block text-lg leading-snug font-semibold tracking-[-0.01em] break-words md:text-xl md:leading-snug"
          >
            {ask ? renderMarkdown(ask, { inline: true }) : "Question"}
          </span>
        </legend>
        {after ? (
          <div id={afterId} className="mt-3 mb-3 text-[17px]">
            {renderMarkdown(after)}
          </div>
        ) : null}
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
          <p id={hintId} className="text-[15px] text-muted-foreground">
            {quizHints[block.type]}
          </p>
          {acceptsConfidence && onQuizAnswer && !locked ? (
            <GuessToggle pressed={guessing} onPressedChange={setGuessing} />
          ) : null}
        </div>

        {structured ? (
          <div
            ref={optionsRef}
            className="mt-3"
            aria-busy={attempt.status === "pending"}
          >
            <StructuredAnswer
              shape={block}
              value={attempt.selected}
              onChange={(selected) => {
                if (!locked) setLocalAttempt({ status: "idle", selected })
              }}
              disabled={locked}
              answerKey={attempt.status === "answered" ? block : undefined}
              correct={
                attempt.status === "answered" ? attempt.correct : undefined
              }
              cue={cue}
              renderMarkdown={renderMarkdown}
              idBase={baseId}
            />
          </div>
        ) : (
          <div ref={optionsRef} className="mt-4.5">
            <AnswerOptions
              type={block.type as "single-choice" | "multiple-answer" | "true-false"}
              options={block.options}
              selected={attempt.selected}
              correctIds={attempt.status === "answered" ? block.correctOptionIds : undefined}
              locked={locked}
              pending={attempt.status === "pending"}
              cue={cue}
              label={quizHints[block.type]}
              renderMarkdown={renderMarkdown}
              onPick={(optionId) => {
                if (multiple) toggle(optionId, !attempt.selected.includes(optionId))
                else void submit([optionId])
              }}
            />
          </div>
        )}
      </fieldset>

      {checked && !locked ? (
        <Button
          type="button"
          variant="brand"
          size="pill"
          className="mt-4"
          data-quiz-check=""
          disabled={
            structured
              ? !structuredAnswerReady(block.type, attempt.selected)
              : attempt.selected.length === 0
          }
          onClick={() => void submit(attempt.selected)}
        >
          Check answer
          <kbd
            aria-hidden="true"
            className="ml-1 hidden rounded border border-current/25 px-1 font-sans text-[11px] leading-4 font-normal opacity-70 pointer-fine:inline"
          >
            Enter
          </kbd>
        </Button>
      ) : null}

      <div
        ref={feedbackRef}
        tabIndex={-1}
        className="space-y-3 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring has-[>p:not(:empty)]:mt-4.5"
      >
        <p
          role="status"
          className={cn(
            "flex items-center gap-2 text-base font-semibold empty:hidden",
            attempt.status === "answered" &&
              (attempt.correct
                ? "text-success"
                : "text-destructive"),
            attempt.status === "error" && "text-destructive",
            attempt.status === "pending" && "text-muted-foreground"
          )}
        >
          {attempt.status === "pending" ? (
            <>
              <LoadingIcon
                size={15}
                className="animate-spin"
                aria-hidden="true"
              />
              Checking your answer…
            </>
          ) : attempt.status === "answered" ? (
            <>
              {attempt.correct ? (
                <CheckCircleIcon size={16} aria-hidden="true" />
              ) : (
                <CancelIcon size={16} aria-hidden="true" />
              )}
              {attempt.correct ? "Correct" : "Incorrect"}
            </>
          ) : attempt.status === "error" ? (
            "Your answer couldn't be checked. Try again."
          ) : null}
        </p>

        {attempt.status === "answered" && block.explanation ? (
          <Fold open appear={cue !== undefined}>
            <div className="text-base">{renderMarkdown(block.explanation)}</div>
          </Fold>
        ) : null}

        {attempt.status === "answered" && !attempt.correct ? (
          <Button
            type="button"
            variant="secondary"
            size="pill"
            onClick={tryAgain}
          >
            <RotateLeftIcon aria-hidden="true" />
            Try again
          </Button>
        ) : null}

        {attempt.status === "error" ? (
          <Button
            type="button"
            variant="secondary"
            size="pill"
            onClick={() => void submit(attempt.selected)}
          >
            <RotateLeftIcon aria-hidden="true" />
            Try again
          </Button>
        ) : null}
      </div>
      {quizSaving && !streaming ? (
        <QuizSaveAction quizId={block.id} saving={quizSaving} />
      ) : null}
    </section>
  )
}
