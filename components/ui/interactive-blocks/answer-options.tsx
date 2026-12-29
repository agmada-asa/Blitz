"use client"

/**
 * The answer rows of a choice question: single choice, choose all that apply,
 * and true or false. Lessons, drills, Review and results all use
 * these rows, so a question looks and behaves the same wherever it is asked.
 *
 * Rows sit on the muted colour, or on `--answer-row` when a parent sets it, as
 * the lesson's question card does. Once answered, the right answer turns green
 * with a tick, a wrong pick red with a cross, and the rest fade. Checked just
 * now, the marks draw themselves, and a wrong pick is seen before the right one.
 */

import { useRef, type KeyboardEvent } from "react"

import { DrawnMark } from "@/components/motion/drawn-mark"
import { LoadingIcon } from "@/components/ui/icon"
import {
  answerCueClass,
  type AnswerCue,
} from "@/components/ui/interactive-blocks/answer-feedback"
import type { MarkdownRenderer } from "@/components/ui/interactive-blocks/context"
import { cn } from "@/lib/utils"

/** What a row says once the question is answered. */
type RowState = "correct" | "incorrect" | "other"

/** How long after a wrong pick is marked the right answer is, in milliseconds. */
const RIGHT_ANSWER_DELAY = 260

/** Text read out for a marked row. */
function rowLabel(state: RowState, selected: boolean): string {
  if (state === "correct") return selected ? "Your answer, correct" : "Correct answer"
  return state === "incorrect" ? "Your answer, incorrect" : ""
}

/**
 * The surface of one answer row, shared with ordering and matching rows.
 * @param state How the row is marked, or undefined before the answer is checked.
 * @param selected Whether the learner has picked it.
 */
export function answerRowClass(state: RowState | undefined, selected = false): string {
  return cn(
    "rounded-2xl bg-(--answer-row,var(--muted)) text-foreground ring-inset transition-[background-color,box-shadow,opacity] duration-250",
    state === undefined && selected && "bg-brand/18 ring-[1.5px] ring-brand",
    state === "correct" && "bg-success/18",
    state === "incorrect" && "bg-destructive/18",
    state === "other" && "opacity-55"
  )
}

/**
 * Renders the options as one group. Number keys, letters and Enter are handled
 * by `useQuizShortcuts` on the surrounding question.
 * @param selected Option ids the learner has picked.
 * @param correctIds The right answers; pass them only once the answer is checked.
 * @param locked Stops further changes, while checking and once answered.
 * @param pending Shows that the picked option is being checked.
 * @param cue Draws the marks, and shakes a wrong pick, once the answer has just been checked.
 * @param showLabels Writes "Your answer" and "Correct answer" on marked rows,
 *   for lists of past questions.
 * @param onPick Called with the option pressed; the caller selects or toggles it.
 */
export function AnswerOptions({
  type,
  options,
  selected,
  correctIds,
  locked = false,
  pending = false,
  cue,
  showLabels = false,
  label,
  size = "default",
  renderMarkdown,
  onPick,
}: {
  type: "single-choice" | "multiple-answer" | "true-false"
  options: readonly { id: string; text: string }[]
  selected: readonly string[]
  correctIds?: readonly string[]
  locked?: boolean
  pending?: boolean
  cue?: AnswerCue
  showLabels?: boolean
  /** Names the group for screen readers. */
  label: string
  /** `large` for a question that has the screen to itself. */
  size?: "default" | "large"
  renderMarkdown: MarkdownRenderer
  onPick?: (optionId: string) => void
}) {
  const groupRef = useRef<HTMLDivElement>(null)
  const multiple = type === "multiple-answer"

  /** Moves focus with the arrow, Home and End keys without picking, because picking submits. */
  function moveFocus(event: KeyboardEvent<HTMLDivElement>): void {
    const rows = [
      ...(groupRef.current?.querySelectorAll<HTMLElement>("[data-quiz-option]") ?? []),
    ]
    const current = rows.indexOf(document.activeElement as HTMLElement)
    if (current < 0) return
    const next =
      event.key === "ArrowDown" || event.key === "ArrowRight"
        ? (current + 1) % rows.length
        : event.key === "ArrowUp" || event.key === "ArrowLeft"
          ? (current - 1 + rows.length) % rows.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? rows.length - 1
              : undefined
    if (next === undefined) return
    event.preventDefault()
    rows[next]?.focus()
  }

  return (
    <div
      ref={groupRef}
      role={multiple ? "group" : "radiogroup"}
      aria-label={label}
      aria-busy={pending}
      onKeyDown={moveFocus}
      className={cn("grid", size === "large" ? "gap-2 md:gap-2.5" : "gap-2")}
    >
      {options.map((option, index) => {
        const picked = selected.includes(option.id)
        const state: RowState | undefined = !correctIds
          ? undefined
          : correctIds.includes(option.id)
            ? "correct"
            : picked
              ? "incorrect"
              : "other"
        const said = state ? rowLabel(state, picked) : ""
        const delay = cue === "wrong" && state === "correct" ? RIGHT_ANSWER_DELAY : 0
        return (
          <button
            key={option.id}
            type="button"
            role={multiple ? "checkbox" : "radio"}
            aria-checked={picked}
            aria-disabled={locked}
            data-quiz-option=""
            onClick={() => {
              if (!locked) onPick?.(option.id)
            }}
            className={cn(
              "flex w-full items-center gap-3.5 text-left font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring",
              size === "large"
                ? "min-h-14 px-4 py-2.5 text-[17px] leading-snug md:min-h-15.5 md:px-5 md:py-3 md:text-lg"
                : "min-h-13 px-4 py-2.5 text-base leading-snug",
              answerRowClass(state, picked),
              locked ? "cursor-default" : "cursor-pointer hover:ring-1 hover:ring-brand",
              state === "incorrect" && "text-destructive",
              // A right answer has its tick; the pulse is for answers without one.
              state === "incorrect" && cue === "wrong" && answerCueClass(cue)
            )}
            style={delay ? { transitionDelay: `${delay}ms` } : undefined}
          >
            {type === "true-false" ? null : (
              <span
                aria-hidden="true"
                className={cn(
                  "w-3.5 shrink-0 text-center font-medium text-muted-foreground",
                  state === undefined && picked && "text-brand",
                  state === "correct" && "text-success",
                  state === "incorrect" && "text-destructive"
                )}
              >
                {String.fromCharCode(65 + index)}
              </span>
            )}
            <span className="min-w-0 flex-1 break-words">
              {renderMarkdown(option.text, { inline: true })}
            </span>
            {pending && picked ? (
              <LoadingIcon size={18} aria-hidden="true" className="shrink-0 animate-spin text-brand" />
            ) : said ? (
              <span
                className={cn(
                  "flex shrink-0 items-center gap-2 text-[15px]",
                  state === "correct" ? "text-success" : "text-destructive"
                )}
              >
                <span className="sr-only">{said}</span>
                {/* The mark beside it already shows whether the learner's answer was right. */}
                {showLabels ? (
                  <span aria-hidden="true">{picked ? "Your answer" : "Correct answer"}</span>
                ) : null}
                <DrawnMark
                  kind={state === "correct" ? "tick" : "cross"}
                  still={!cue}
                  delay={delay}
                  className="size-4.5"
                />
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
