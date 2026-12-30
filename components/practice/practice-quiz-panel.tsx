"use client"

/**
 * The practice quiz's card on the Practice tab. It shows how ready the learner
 * is and how well each topic is known, and those strengths are also what the
 * quiz can be narrowed to, alone or together. Then they choose the whole
 * project or one unit, how many questions, and start. A unit with no questions
 * yet offers to create them here, and one that has some can have more.
 */
import Link from "next/link"
import type { FunctionReturnType } from "convex/server"
import { useState } from "react"

import { UnitOptions, WHOLE_PROJECT } from "@/components/chat/request-composer"
import { strengthStyle } from "@/components/practice/strength-style"
import { Button } from "@/components/ui/button"
import { ElapsedTime } from "@/components/ui/elapsed-time"
import { LoadingIcon } from "@/components/ui/icon"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { Select, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { api } from "@/convex/_generated/api"
import { responseError } from "@/lib/client/upload-source"
import type { ConceptStrength } from "@/lib/drill"
import { DEFAULT_BANK_BATCH } from "@/lib/practice"
import {
  DEFAULT_QUIZ_LENGTH,
  fitQuizLength,
  quizHref,
  quizLengths,
  quizSize,
  STRENGTHS,
  type QuizLength,
} from "@/lib/practice-quiz"
import { cn } from "@/lib/utils"

/** Practice summary for one unit. */
type UnitPractice = FunctionReturnType<typeof api.practice.overview>["units"][number]

/** Predicted recall over the project's topics. */
type ExamReadiness = FunctionReturnType<typeof api.progress.readiness>

/** How many topics there are of one strength, and the questions on them. */
type StrengthCount = { topics: number; questions: number }

/** The card's main button: full width on a phone, at the end of the row otherwise. */
const ACTION = "h-12 rounded-full border-0 px-7 text-base"

/** Joins a count and a noun, adding "s" for anything but one. */
function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`
}

/** Counts topics and their questions by strength. */
function countStrengths(units: readonly UnitPractice[]): Record<ConceptStrength, StrengthCount> {
  const counts = {
    strong: { topics: 0, questions: 0 },
    learning: { topics: 0, questions: 0 },
    weak: { topics: 0, questions: 0 },
    new: { topics: 0, questions: 0 },
  }
  for (const unit of units)
    for (const { strength, questionCount } of unit.concepts) {
      counts[strength].topics += 1
      counts[strength].questions += questionCount
    }
  return counts
}

/** Props shared by the bar and the tiles, which choose the same strengths. */
type StrengthChoiceProps = {
  counts: Record<ConceptStrength, StrengthCount>
  /** Strengths the quiz is narrowed to; none means every one. */
  chosen: readonly ConceptStrength[]
  onToggle: (strength: ConceptStrength) => void
}

/** Returns whether pressing a strength does anything: it has questions, or is chosen and can be let go. */
function canToggle({ counts, chosen }: Omit<StrengthChoiceProps, "onToggle">, strength: ConceptStrength): boolean {
  return counts[strength].questions > 0 || chosen.includes(strength)
}

/**
 * Draws the topics as one bar, strongest first, so the share of each strength
 * reads at a glance. Its parts can be clicked too, but the tiles under it are
 * the real buttons, so it is left out for keyboards and screen readers.
 */
function StrengthBar({ counts, chosen, onToggle }: StrengthChoiceProps) {
  const total = STRENGTHS.reduce((sum, strength) => sum + counts[strength].topics, 0)
  return (
    <div aria-hidden="true" className="mt-3 mb-1 flex w-full gap-0.5">
      {STRENGTHS.filter((strength) => counts[strength].topics).map((strength) => {
        const active = canToggle({ counts, chosen }, strength)
        return (
          <span
            key={strength}
            className={cn("group/part flex h-6 min-w-2 items-center", active && "cursor-pointer")}
            style={{ width: `${(counts[strength].topics / total) * 100}%` }}
            onClick={active ? () => onToggle(strength) : undefined}
          >
            <span
              className={cn(
                "h-2 w-full rounded-full transition-[height,opacity] motion-reduce:transition-none",
                strengthStyle[strength].dot,
                active && "group-hover/part:h-3",
                chosen.length && !chosen.includes(strength) && "opacity-25"
              )}
            />
          </span>
        )
      })}
    </div>
  )
}

/** Lists the strengths as buttons, each saying how much there is to practise. */
function StrengthTiles({ counts, chosen, onToggle }: StrengthChoiceProps) {
  return (
    <ul aria-label="Topics to practise" className="mt-2 grid grid-cols-1 gap-2 @2xs:grid-cols-2 @2xl:grid-cols-4">
      {STRENGTHS.map((strength) => {
        const { topics, questions } = counts[strength]
        const pressed = chosen.includes(strength)
        return (
          <li key={strength}>
            <button
              type="button"
              aria-pressed={pressed}
              disabled={!canToggle({ counts, chosen }, strength)}
              onClick={() => onToggle(strength)}
              className={cn(
                "flex w-full cursor-pointer flex-col rounded-2xl px-4 py-3 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50",
                pressed ? "bg-brand/14 ring-2 ring-brand ring-inset" : "bg-muted enabled:hover:bg-foreground/10"
              )}
            >
              <span className="flex items-center gap-2 text-[15px] whitespace-nowrap text-muted-foreground">
                <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", strengthStyle[strength].dot)} />
                {strengthStyle[strength].label}
              </span>
              <span className="mt-1 text-2xl leading-tight font-semibold tabular-nums">
                {topics}{" "}
                <span className="text-[15px] font-normal text-muted-foreground">{topics === 1 ? "topic" : "topics"}</span>
              </span>
              <span className="text-[15px] text-muted-foreground">{plural(questions, "question")}</span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/** Says why the last batch of questions for a unit stopped, or "" when it didn't. */
function stoppedMessage({ generation }: UnitPractice): string {
  if (generation?.status !== "failed") return ""
  return generation.createdCount
    ? `Writing stopped after ${plural(generation.createdCount, "question")}.`
    : "New questions could not be created."
}

/**
 * Renders the card that starts a practice quiz.
 * @param units The project's units with their topics and questions.
 * @param readiness Exam readiness for the project, once it has loaded.
 * @param href Address of a quiz over the whole project.
 */
export function PracticeQuizPanel({
  units,
  readiness,
  href,
}: {
  units: readonly UnitPractice[]
  readiness: ExamReadiness | undefined
  href: string
}) {
  const [scope, setScope] = useState<string>(WHOLE_PROJECT)
  const [chosen, setChosen] = useState<ConceptStrength[]>([])
  const [wanted, setWanted] = useState<QuizLength>(DEFAULT_QUIZ_LENGTH)
  /** The unit whose questions are being asked for, before its run shows. */
  const [starting, setStarting] = useState("")
  const [failure, setFailure] = useState<{ unitId: string; message: string } | null>(null)

  // A unit deleted since it was chosen leaves the whole project.
  const unit = units.find((candidate) => candidate.id === scope)
  const inScope = unit ? [unit] : units
  const counts = countStrengths(inScope)
  const hasTopics = STRENGTHS.some((strength) => counts[strength].topics)
  const total = inScope.reduce((sum, candidate) => sum + candidate.questionCount, 0)
  const available = chosen.length ? chosen.reduce((sum, strength) => sum + counts[strength].questions, 0) : total
  const lengths = quizLengths(available)
  const length = fitQuizLength(wanted, available)
  const asked = quizSize(wanted, available)

  const run = unit?.generation?.status === "running" ? unit.generation : null
  const busy = run !== null || (unit !== undefined && starting === unit.id)
  const error = !unit || busy ? "" : failure?.unitId === unit.id ? failure.message : stoppedMessage(unit)

  /** Adds a strength to the quiz, or takes it off again. */
  function toggle(strength: ConceptStrength) {
    setChosen((current) =>
      current.includes(strength) ? current.filter((other) => other !== strength) : [...current, strength]
    )
  }

  /** Asks for another batch of questions for the chosen unit. */
  async function create() {
    if (!unit || busy) return
    setStarting(unit.id)
    setFailure(null)
    const response = await fetch("/api/practice/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ unitId: unit.id, count: DEFAULT_BANK_BATCH }),
    }).catch(() => null)
    if (!response?.ok)
      setFailure({
        unitId: unit.id,
        message: await responseError(response, "Questions could not be created. Try again."),
      })
    setStarting("")
  }

  /** What to do first, for a project or unit that can't be summed up yet. */
  const hint = !units.length
    ? "Add material to this project first"
    : !total
      ? unit
        ? "No questions yet"
        : "Choose a unit to create its questions"
      : readiness && !readiness.practised
        ? "Take one to see how ready you are for an exam"
        : ""

  return (
    <section
      aria-labelledby="quiz-heading"
      data-tour="practice-quiz"
      className="flex min-w-0 flex-col rounded-3xl bg-card p-5 ring-1 ring-border @3xl:p-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="quiz-heading" className="font-heading text-2xl font-semibold tracking-[-0.02em]">
          Practice quiz
        </h2>
        {readiness?.practised ? (
          <p className="text-[15px] text-muted-foreground">
            <span className="font-medium text-foreground tabular-nums">{Math.round(readiness.readiness * 100)}%</span>{" "}
            exam readiness
          </p>
        ) : null}
      </div>
      {hint ? <p className="mt-1 text-base text-muted-foreground">{hint}</p> : null}
      {hasTopics ? (
        <>
          <StrengthBar counts={counts} chosen={chosen} onToggle={toggle} />
          <StrengthTiles counts={counts} chosen={chosen} onToggle={toggle} />
        </>
      ) : null}

      {units.length ? (
        <div className="mt-4 flex flex-col gap-2 @3xl:flex-row @3xl:items-center">
          <Select value={unit?.id ?? WHOLE_PROJECT} onValueChange={setScope}>
            <SelectTrigger
              variant="ghost"
              aria-label="Questions from"
              className="h-12 rounded-full bg-secondary px-4.5 text-base font-medium text-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] @3xl:flex-1 dark:hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)]"
            >
              <SelectValue />
            </SelectTrigger>
            <UnitOptions units={units} />
          </Select>
          {lengths.length ? (
            <SegmentedControl
              label="Number of questions"
              options={lengths.map((option) => ({
                value: String(option),
                label: option === "all" ? "All" : String(option),
              }))}
              value={String(length)}
              onChange={(value) => setWanted(value === "all" ? "all" : Number(value))}
              // Chosen in the text colour rather than the page's, so it stands out on the card.
              pillClassName="bg-foreground"
              className="tabular-nums *:h-10 *:px-1 *:aria-pressed:text-background @3xl:w-88"
            />
          ) : null}
          {unit && !total ? (
            <Button type="button" variant="brand" className={ACTION} disabled={busy} onClick={() => void create()}>
              {busy ? <LoadingIcon aria-hidden="true" className="motion-safe:animate-spin" /> : null}
              {busy ? "Creating" : error ? "Try again" : `Create ${DEFAULT_BANK_BATCH} questions`}
            </Button>
          ) : available ? (
            <Button asChild variant="brand" className={ACTION}>
              <Link
                href={quizHref(href, {
                  unitId: unit?.id,
                  strengths: STRENGTHS.filter((strength) => chosen.includes(strength)),
                  length: asked,
                })}
              >
                Start {plural(asked, "question")}
              </Link>
            </Button>
          ) : (
            <Button type="button" variant="brand" className={ACTION} disabled>
              No questions
            </Button>
          )}
        </div>
      ) : null}

      {unit && (busy || error || total) ? (
        <div className="mt-3 flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 text-[15px]">
          {busy ? (
            <p role="status" className="text-muted-foreground tabular-nums">
              Creating questions{run?.createdCount ? `, ${run.createdCount} so far` : null}
              {run ? (
                <>
                  , <ElapsedTime since={run.startedAt} />
                </>
              ) : null}
            </p>
          ) : (
            <>
              {error ? (
                <p role="alert" className="text-destructive">
                  {error}
                </p>
              ) : null}
              {total ? (
                <Button type="button" variant="secondary" size="pill-sm" onClick={() => void create()}>
                  {error ? "Try again" : `Create ${DEFAULT_BANK_BATCH} more questions`}
                </Button>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </section>
  )
}
