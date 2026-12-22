"use client"

/**
 * A question and its answer controls, for all seven question types. It holds
 * no state: the screen around it owns the answer and passes the answer key
 * once there is one. `QuestionStep` uses it for questions checked straight
 * away, and the timed test for questions marked at the end.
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
import { splitQuestion, type CheckedAnswer, type StudyQuestion } from "@/lib/study-question"
import { cn } from "@/lib/utils"

/**
 * The page's heading for a question, a recap or a written prompt, with its
 * number and unit above. Longer text steps down in size so it stays readable.
 * @param position Such as "1 of 7".
 * @param source Where it comes from, such as the unit's title.
 */
export function QuestionHeading({
  position,
  source,
  text,
}: {
  position?: string
  source?: ReactNode
  text: string
}) {
  const { heading, rest } = splitQuestion(text)
  return (
    <>
      {position || source ? (
        <p className="mb-1.5 flex min-h-6.5 min-w-0 items-center gap-3 text-[15px] text-muted-foreground md:mb-3">
          {position ? <span className="shrink-0 tabular-nums">{position}</span> : null}
          {source ? <span className="min-w-0 truncate">{source}</span> : null}
        </p>
      ) : null}
      <h1
        className={cn(
          "font-heading font-semibold break-words text-balance",
          !heading && "sr-only",
          heading.length <= 110
            ? "text-[26px] leading-[1.2] tracking-[-0.024em] md:text-4xl md:leading-[1.2]"
            : heading.length <= 220
              ? "text-[22px] leading-[1.28] tracking-[-0.016em] md:text-[28px] md:leading-[1.28]"
              : "text-lg leading-snug tracking-[-0.01em] text-wrap md:text-[22px]"
        )}
      >
        {heading ? plainMarkdownRenderer(heading, { inline: true }) : "Question"}
      </h1>
      {rest ? <div className="mt-4 text-[17px] md:text-lg">{plainMarkdownRenderer(rest)}</div> : null}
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
  const idBase = useId()
  const hint = questionHint(question.type)
  return (
    <>
      <QuestionHeading
        position={position}
        source={source}
        text={question.type === "cloze" ? clozeDisplayText(question.question) : question.question}
      />
      {hint ? <p className="mt-2.5 text-[17px] text-muted-foreground md:mt-3.5 md:text-lg">{hint}</p> : null}
      <div className="mt-5 md:mt-7">
        {question.type === "single-choice" ||
        question.type === "multiple-answer" ||
        question.type === "true-false" ? (
          <AnswerOptions
            type={question.type}
            options={question.options}
            selected={answer}
            correctIds={checked?.answerKey.correctOptionIds}
            locked={locked || Boolean(checked)}
            pending={pending}
            cue={cue}
            label={hint ?? "Answer options"}
            size="large"
            renderMarkdown={plainMarkdownRenderer}
            onPick={onPick}
          />
        ) : (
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
        )}
      </div>
    </>
  )
}
