"use client"

/**
 * The Exams section of the Practice tab: the project's past papers and mock
 * exams as rows in one list, each with its best score and a menu for reviewing,
 * editing or deleting, plus the New exam dialog that creates a mock exam or adds
 * a past paper.
 */

import Link from "next/link"
import { useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { useState } from "react"

import { EmptyNote, PageList, PageRow, SectionHeading } from "@/components/page-container"
import { NewExamDialog } from "@/components/practice/exam-dialogs"
import { ExamPaperActions } from "@/components/practice/exam-paper-actions"
import { projectHref } from "@/components/projects/project-page"
import { Button } from "@/components/ui/button"
import { ElapsedTime } from "@/components/ui/elapsed-time"
import { AddIcon, LoadingIcon } from "@/components/ui/icon"
import { Skeleton } from "@/components/ui/skeleton"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"

/** One paper in the Exams list. */
type PaperSummary = FunctionReturnType<typeof api.exam.listPapers>[number]

/** Joins a count and a noun, adding "s" for anything but one. */
function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`
}

/** Renders the Exams section for one project. */
export function ExamPrep({ projectId }: { projectId: string }) {
  const convexProjectId = projectId as Id<"projects">
  const papers = useQuery(api.exam.listPapers, { projectId: convexProjectId })
  const units = useQuery(api.units.listForProject, { projectId: convexProjectId })
  const [creating, setCreating] = useState(false)
  const unitsWithMaterial = (units?.units ?? [])
    .filter((unit) => unit.sources.some((source) => source.hasText))
    .map((unit) => ({ id: String(unit.id), title: unit.title }))

  return (
    <section aria-labelledby="exams-heading">
      <SectionHeading
        id="exams-heading"
        actions={
          <Button type="button" variant="secondary" size="pill-sm" onClick={() => setCreating(true)}>
            <AddIcon aria-hidden="true" /> New exam
          </Button>
        }
      >
        Exams
      </SectionHeading>

      {papers === undefined ? (
        <Skeleton className="h-17 w-full rounded-xl" aria-label="Loading exams" />
      ) : papers.length ? (
        <PageList aria-labelledby="exams-heading">
          {papers.map((paper) => (
            <PaperRow key={paper.id} paper={paper} projectId={projectId} />
          ))}
        </PageList>
      ) : (
        <EmptyNote>No exams yet. Create a mock exam from your units, or add a past paper.</EmptyNote>
      )}

      <NewExamDialog
        projectId={projectId}
        units={unitsWithMaterial}
        open={creating}
        onOpenChange={setCreating}
      />
    </section>
  )
}

/** Shows one paper as a row that opens its page once it is ready. */
function PaperRow({ paper, projectId }: { paper: PaperSummary; projectId: string }) {
  const [retrying, setRetrying] = useState(false)
  const [error, setError] = useState("")
  const href = `${projectHref(projectId, "practice")}/exam/${encodeURIComponent(paper.id)}`
  const ready = paper.status === "ready"
  const details = [
    paper.kind === "past" ? "Past paper" : "Mock exam",
    ready ? plural(paper.questionCount, "question") : "",
    ready && paper.totalMarks ? plural(paper.totalMarks, "mark") : "",
    paper.durationMinutes ? plural(paper.durationMinutes, "minute") : "",
    ready && paper.readFromScan ? "scanned" : "",
  ].filter(Boolean)

  /** Starts preparing a failed paper again. */
  async function retry() {
    setRetrying(true)
    setError("")
    const response = await fetch("/api/practice/exam/retry", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paperId: paper.id }),
    }).catch(() => null)
    setRetrying(false)
    if (!response?.ok) setError("The paper could not be retried. Try again.")
  }

  return (
    <PageRow
      className={ready ? "relative transition-colors hover:bg-muted/40" : undefined}
      title={
        ready ? (
          <Link
            href={href}
            className="after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring"
          >
            {paper.title}
          </Link>
        ) : (
          paper.title
        )
      }
      detail={
        paper.status === "processing" ? (
          <span role="status">
            {paper.kind === "past" ? "Reading questions…" : "Writing questions…"}{" "}
            <ElapsedTime since={paper.runStartedAt} />
          </span>
        ) : (
          details.join(", ")
        )
      }
      actions={
        <>
          {ready ? (
            <span className="text-base whitespace-nowrap tabular-nums">
              {paper.inProgressAttemptId ? (
                <span className="text-brand">In progress</span>
              ) : paper.bestPercentage !== null ? (
                <span className="font-semibold">
                  {paper.bestPercentage}%<span className="sr-only"> best score</span>
                </span>
              ) : (
                <span className="text-[15px] text-muted-foreground">Not taken</span>
              )}
            </span>
          ) : paper.status === "failed" ? (
            <Button
              type="button"
              variant="secondary"
              size="pill-sm"
              disabled={retrying}
              onClick={() => void retry()}
            >
              {retrying ? "Starting…" : "Try again"}
            </Button>
          ) : (
            <LoadingIcon
              aria-hidden="true"
              className="size-5 animate-spin text-brand motion-reduce:animate-none"
            />
          )}
          <div className="relative z-10">
            <ExamPaperActions
              projectId={projectId}
              paper={{
                id: paper.id,
                title: paper.title,
                status: paper.status,
                changeLock: paper.changeLock,
                hasOpenAttempt: Boolean(paper.inProgressAttemptId),
              }}
              editHref={`${href}?edit=1`}
              reviewHref={
                ready && paper.latestAttemptId
                  ? `${href}?attempt=${encodeURIComponent(paper.latestAttemptId)}`
                  : undefined
              }
            />
          </div>
        </>
      }
    >
      {error || (paper.status === "failed" && paper.error) ? (
        <p role="alert" className="mt-1 text-[15px] text-destructive">
          {error || paper.error}
        </p>
      ) : null}
    </PageRow>
  )
}
