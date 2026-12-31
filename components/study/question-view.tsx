"use client"

/**
 * A question and its answer controls, for all seven question types. It holds
 * no state: the screen around it owns the answer and passes the answer key
 * once there is one. `QuestionStep` uses it for questions checked straight
 * away.
 */

import { useId, type ReactNode } from "react"

import { AnswerOptions } from "@/components/ui/interactive-blocks/answer-options"
import type { AnswerCue } from "@/components/ui/interactive-blocks/answer-feedback"
import {
  StructuredAnswer,
  structuredHints,
} from "@/components/ui/interactive-blocks/structured-answer"
import { plainMarkdownRenderer } from "@/components/ui/markdown"
import { clozeDisplayText, isChoiceQuiz } from "@/lib/interactive-blocks"
import type { CheckedAnswer, StudyQuestion } from "@/lib/study-question"
import { cn } from "@/lib/utils"

/** What the text at the top of a question or a recap is given. */
type QuestionTextProps = {
  /** Such as "1 of 7". */
  position?: string
  /** Where it comes from, such as the unit's title. */
  source?: ReactNode
  text: string
}

/** The quiet line above a question or a recap, with its number and unit. */
function QuestionPlace({ position, source }: Pick<QuestionTextProps, "position" | "source">) {
  if (!position && !source) return null
  return (
    <p className="mb-1.5 flex min-h-6.5 min-w-0 items-center gap-3 text-[15px] text-muted-foreground md:mb-3">
      {position ? <span className="shrink-0 tabular-nums">{position}</span> : null}
      {source ? <span className="min-w-0 truncate">{source}</span> : null}
    </p>
  )
}

/** A recap's title as the page's heading. Longer ones step down in size so they stay readable. */
export function RecapHeading({ position, source, text }: QuestionTextProps) {
  return (
    <>
      <QuestionPlace position={position} source={source} />
      <h1
        className={cn(
          "font-heading font-semibold break-words text-balance",
          text.length <= 110
            ? "text-[26px] leading-[1.2] tracking-[-0.024em] md:text-4xl md:leading-[1.2]"
            : text.length <= 220
              ? "text-[22px] leading-[1.28] tracking-[-0.016em] md:text-[28px] md:leading-[1.28]"
              : "text-lg leading-snug tracking-[-0.01em] text-wrap md:text-[22px]"
        )}
      >
        {plainMarkdownRenderer(text, { inline: true })}
      </h1>
    </>
  )
}

/**
 * A question's text. Only its own Markdown sets anything in bold: a question
 * can have several parts, and picking one out makes the others look less
 * important.
 */
export function QuestionText({ position, source, text }: QuestionTextProps) {
  return (
    <>
      <h1 className="sr-only">Question</h1>
      <QuestionPlace position={position} source={source} />
      <div className="text-lg break-words md:text-xl">{plainMarkdownRenderer(text)}</div>
    </>
  )
}

/** The instruction for a question whose controls don't already say what to do. */
function questionHint(type: StudyQuestion["type"]): string | undefined {
  if (type === "multiple-answer") return "Choose all that apply."
  return isChoiceQuiz(type) ? undefined : structuredHints[type as keyof typeof structuredHints]
}

/**
 * Renders the question over its options, blanks or rows.
 * @param answer What the learner has picked, arranged or typed.
 * @param checked The result; the controls are marked once it is set.
 * @param locked Stops changes, while checking or once a test has ended.
 * @param onPick A choice question's option was pressed.
 * @param onChange An ordering, matching or typed answer changed.
 */
export function QuestionView({
  question,
  position,
  source = question.unitTitle,
  answer,
  checked,
  locked = false,
  pending = false,
  cue,
  onPick,
  onChange,
}: {
  question: StudyQuestion
  position?: string
  /** Where it comes from; the unit's title when left out. */
  source?: string
  answer: string[]
  checked?: CheckedAnswer
  locked?: boolean
  pending?: boolean
  cue?: AnswerCue
  onPick: (optionId: string) => void
  onChange: (answer: string[]) => void
}) {
  const hint = questionHint(question.type)
  return (
    <>
      <QuestionText
        position={position}
        source={source}
        text={question.type === "cloze" ? clozeDisplayText(question.question) : question.question}
      />
      {hint ? <p className="mt-2.5 text-[17px] text-muted-foreground md:mt-3.5 md:text-lg">{hint}</p> : null}
      <div className="mt-5 md:mt-7">
        <AnswerControls
          question={question}
          answer={answer}
          checked={checked}
          locked={locked}
          pending={pending}
          cue={cue}
          size="large"
          onPick={onPick}
          onChange={onChange}
        />
      </div>
    </>
  )
}

/** Does nothing; stands in for changes to an answer that is only being shown. */
function ignore(): void {}

/** The options, blanks or rows a question is answered with, in the form its type needs. */
function AnswerControls({
  question,
  answer,
  checked,
  locked = false,
  pending = false,
  cue,
  size,
  showLabels = false,
  onPick = ignore,
  onChange = ignore,
}: {
  question: StudyQuestion
  answer: string[]
  checked?: CheckedAnswer
  locked?: boolean
  pending?: boolean
  cue?: AnswerCue
  size: "default" | "large"
  /** Writes whose answer each marked option is, for past questions. */
  showLabels?: boolean
  onPick?: (optionId: string) => void
  onChange?: (answer: string[]) => void
}) {
  const idBase = useId()
  if (
    question.type === "single-choice" ||
    question.type === "multiple-answer" ||
    question.type === "true-false"
  )
    return (
      <AnswerOptions
        type={question.type}
        options={question.options}
        selected={answer}
        correctIds={checked?.answerKey.correctOptionIds}
        locked={locked || Boolean(checked)}
        pending={pending}
        cue={cue}
        showLabels={showLabels}
        label={questionHint(question.type) ?? "Answer options"}
        size={size}
        renderMarkdown={plainMarkdownRenderer}
        onPick={onPick}
      />
    )
  return (
    <div aria-busy={pending}>
      <StructuredAnswer
        shape={question}
        value={answer}
        onChange={onChange}
        disabled={locked || Boolean(checked)}
        answerKey={checked?.answerKey}
        correct={checked?.correct}
        cue={cue}
        renderMarkdown={plainMarkdownRenderer}
        idBase={idBase}
      />
    </div>
  )
}

/**
 * A question that has been marked, as shown inside a list of results: its
 * text, the learner's answer beside the right one, and the explanation.
 */
export function PastQuestion({
  question,
  answer,
  checked,
}: {
  question: StudyQuestion
  answer: string[]
  checked: CheckedAnswer
}) {
  return (
    <>
      <PastQuestionText question={question} />
      <div className="mt-3">
        <AnswerControls question={question} answer={answer} checked={checked} size="default" showLabels />
      </div>
      {checked.explanation ? (
        <div className="mt-4 text-base">{plainMarkdownRenderer(checked.explanation)}</div>
      ) : null}
    </>
  )
}

/** A past question's text at reading size. */
export function PastQuestionText({ question }: { question: StudyQuestion }) {
  return (
    <div className="text-[17px]">
      {plainMarkdownRenderer(
        question.type === "cloze" ? clozeDisplayText(question.question) : question.question
      )}
    </div>
  )
}
