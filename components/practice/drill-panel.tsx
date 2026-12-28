"use client"

/**
 * The Drill half of the Practice tab: choose the whole project or one unit and
 * start. A unit with no questions yet offers to create them here, and one that
 * has some can have more, since a drill is what they are for.
 */
import Link from "next/link"
import type { FunctionReturnType } from "convex/server"
import { useState } from "react"

import { UnitOptions, WHOLE_PROJECT } from "@/components/chat/request-composer"
import { DRILL_LENGTH } from "@/components/practice/use-drill"
import { Button } from "@/components/ui/button"
import { ElapsedTime } from "@/components/ui/elapsed-time"
import { LoadingIcon } from "@/components/ui/icon"
import { Select, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { api } from "@/convex/_generated/api"
import { responseError } from "@/lib/client/upload-source"
import { DEFAULT_BANK_BATCH } from "@/lib/practice"
import { cn } from "@/lib/utils"

/** Practice summary for one unit. */
type UnitPractice = FunctionReturnType<typeof api.practice.overview>["units"][number]

/** Joins a count and a noun, adding "s" for anything but one. */
function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`
}

/** The panel's own button, dark on the panel's colour. */
const ACTION =
  "h-12 shrink-0 rounded-full bg-brand-foreground px-7 text-base text-brand hover:bg-brand-foreground/90 focus-visible:ring-brand-foreground/50"

/** Three answers with one chosen, to show what a drill is. */
function DrillPicture() {
  return (
    <span aria-hidden="true" className="mx-auto my-3 flex w-full max-w-52 flex-col gap-2 @3xl:my-auto">
      {["w-1/2", "w-2/3", "w-2/5"].map((width, index) => {
        const chosen = index === 1
        return (
          <span
            key={width}
            className={cn(
              "flex h-7 items-center gap-2.5 rounded-full px-3",
              chosen ? "bg-brand-foreground" : "bg-brand-foreground/15"
            )}
          >
            <span className={cn("size-2 rounded-full", chosen ? "bg-brand" : "bg-brand-foreground/45")} />
            <span className={cn("h-1.5 rounded-full", width, chosen ? "bg-brand" : "bg-brand-foreground/45")} />
          </span>
        )
      })}
    </span>
  )
}

/** Says what a drill over the chosen unit, or the whole project, would ask. */
function DrillDetail({ units, unit }: { units: readonly UnitPractice[]; unit: UnitPractice | undefined }) {
  if (unit?.generation?.status === "running")
    return (
      <span role="status">
        Creating questions, {unit.generation.createdCount ? `${unit.generation.createdCount} so far, ` : null}
        <ElapsedTime since={unit.generation.startedAt} />
      </span>
    )
  if (unit)
    return unit.questionCount
      ? [
          plural(unit.questionCount, "question"),
          unit.answeredCount ? `${Math.round((unit.correctCount / unit.answeredCount) * 100)}% correct` : "",
        ]
          .filter(Boolean)
          .join(", ")
      : "No questions yet"
  const total = units.reduce((sum, candidate) => sum + candidate.questionCount, 0)
  if (total) return `${plural(Math.min(total, DRILL_LENGTH), "question")}, weak topics first`
  return units.length ? "Choose a unit to create its questions" : "Add material to this project first"
}

/**
 * Renders the panel that starts a drill.
 * @param units The project's units with their questions.
 * @param drillHref Address of a drill over the whole project.
 */
export function DrillPanel({ units, drillHref }: { units: readonly UnitPractice[]; drillHref: string }) {
  const [chosen, setChosen] = useState<string>(WHOLE_PROJECT)
  /** The unit whose questions are being asked for, before its run shows. */
  const [starting, setStarting] = useState("")
  const [failure, setFailure] = useState<{ unitId: string; message: string } | null>(null)
  // A unit deleted since it was chosen leaves the whole project.
  const unit = units.find((candidate) => candidate.id === chosen)
  const running = unit?.generation?.status === "running"
  const busy = running || (unit !== undefined && starting === unit.id)
  const failed = unit?.generation?.status === "failed"
  const hasQuestions = unit ? unit.questionCount > 0 : units.some((candidate) => candidate.questionCount)
  const error =
    unit && !busy
      ? failure?.unitId === unit.id
        ? failure.message
        : failed
          ? unit.generation?.createdCount
            ? `Writing stopped after ${plural(unit.generation.createdCount, "question")}.`
            : "New questions could not be created."
          : ""
      : ""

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

  return (
    <section
      aria-labelledby="drill-heading"
      className="flex min-w-0 flex-col rounded-3xl bg-brand p-5 text-brand-foreground @3xl:p-6"
    >
      <DrillPicture />
      <h2 id="drill-heading" className="mt-4 font-heading text-2xl font-semibold tracking-[-0.02em]">
        Drill
      </h2>
      <div className="mt-1 flex min-h-6 flex-wrap items-baseline gap-x-3 text-base text-brand-foreground/75">
        <span>
          <DrillDetail units={units} unit={unit} />
        </span>
        {unit && hasQuestions && !busy ? (
          <button
            type="button"
            className="cursor-pointer rounded-sm font-medium text-brand-foreground underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-brand-foreground"
            onClick={() => void create()}
          >
            {failed ? "Try again" : `Create ${DEFAULT_BANK_BATCH} more`}
          </button>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="mt-1 text-[15px] font-medium">
          {error}
        </p>
      ) : null}
      <div className="mt-5 flex items-center gap-2">
        {units.length ? (
          <div className="min-w-0 flex-1">
            <Select value={unit?.id ?? WHOLE_PROJECT} onValueChange={setChosen}>
              <SelectTrigger
                variant="ghost"
                aria-label="Drill on"
                className="h-12 rounded-full bg-brand-foreground/12 px-4.5 text-base font-medium text-brand-foreground hover:bg-brand-foreground/18 hover:text-brand-foreground focus-visible:ring-brand-foreground/50 dark:hover:bg-brand-foreground/18"
              >
                <SelectValue />
              </SelectTrigger>
              <UnitOptions units={units} />
            </Select>
          </div>
        ) : null}
        {hasQuestions ? (
          <Button asChild className={ACTION}>
            <Link
              href={unit ? `${drillHref}?unit=${encodeURIComponent(unit.id)}` : drillHref}
              aria-label="Start drill"
            >
              Start
            </Link>
          </Button>
        ) : unit ? (
          <Button type="button" className={ACTION} disabled={busy} onClick={() => void create()}>
            {busy ? <LoadingIcon aria-hidden="true" className="motion-safe:animate-spin" /> : null}
            {busy ? "Creating" : failed ? "Try again" : "Create"}
          </Button>
        ) : (
          <Button type="button" className={ACTION} disabled aria-label="Start drill">
            Start
          </Button>
        )}
      </div>
    </section>
  )
}
