"use client"

/**
 * A project's Practice tab. Practice is two things, side by side: a drill to
 * get some quick practice in, and a mock exam written to the learner's own
 * request. Exam readiness and the exams made so far come under them.
 */

import { useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"

import { PageContainer } from "@/components/page-container"
import { DrillPanel } from "@/components/practice/drill-panel"
import { ExamPrep } from "@/components/practice/exam-prep"
import { MockExamPanel } from "@/components/practice/mock-exam-panel"
import { useAskBlitz } from "@/components/projects/ask-blitz-pane"
import { ProjectPage, projectHref } from "@/components/projects/project-page"
import { Skeleton } from "@/components/ui/skeleton"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useLastResult } from "@/hooks/use-last-result"
import { useMinuteClock } from "@/hooks/use-minute-clock"
import type { ConceptStrength } from "@/lib/drill"
import { cn } from "@/lib/utils"

/** Practice data for one project. */
type PracticeOverview = FunctionReturnType<typeof api.practice.overview>

/**
 * Words and colours for each concept strength. Strong and learning are one hue
 * at two strengths; needs work is amber, so the topics to act on stand out.
 */
export const strengthStyle: Record<ConceptStrength, { label: string; dot: string }> = {
  weak: { label: "Needs work", dot: "bg-warning" },
  learning: { label: "Learning", dot: "bg-brand/55" },
  strong: { label: "Strong", dot: "bg-brand" },
  new: { label: "Not practised", dot: "bg-muted-foreground/35" },
}

/** Strengths from strongest to newest, the order bars and keys are drawn in. */
const STRENGTH_ORDER: ConceptStrength[] = ["strong", "learning", "weak", "new"]

/** Concepts per strength. */
type StrengthCounts = Record<ConceptStrength, number>

/** Counts concepts per strength. */
function countStrengths(concepts: Array<{ strength: ConceptStrength }>): StrengthCounts {
  const counts: StrengthCounts = { strong: 0, learning: 0, weak: 0, new: 0 }
  for (const concept of concepts) counts[concept.strength] += 1
  return counts
}

/** Renders the Practice tab for one project. */
export function PracticeHub({ projectId }: { projectId: string }) {
  const convexProjectId = projectId as Id<"projects">
  const now = useMinuteClock()
  // Both load again every minute, so the last results stay up and the page keeps its place.
  const data = useLastResult(useQuery(api.practice.overview, { projectId: convexProjectId, now }), projectId)
  const readiness = useLastResult(useQuery(api.progress.readiness, { projectId: convexProjectId, now }), projectId)
  const ask = useAskBlitz()

  return (
    <ProjectPage projectId={projectId} tab="practice" ask={ask}>
      <PageContainer>
        <h1 className="sr-only">Practice</h1>
        {data === undefined ? (
          <div aria-busy="true" aria-label="Loading practice">
            <Skeleton className="h-76 w-full rounded-3xl" />
            <Skeleton className="mt-11 h-20 w-full rounded-2xl" />
          </div>
        ) : (
          <>
            {/* Split by its own width, not the window's, because Ask Blitz can take part of the window. */}
            <div className="@container">
              <div className="grid grid-cols-1 gap-3 @3xl:grid-cols-[minmax(0,9fr)_minmax(0,14fr)] @3xl:gap-4">
                <DrillPanel units={data.units} drillHref={`${projectHref(projectId, "practice")}/drill`} />
                <MockExamPanel projectId={convexProjectId} />
              </div>
            </div>
            <Readiness data={data} readiness={readiness} />
            <ExamPrep projectId={projectId} />
          </>
        )}
      </PageContainer>
    </ProjectPage>
  )
}

/**
 * Draws strength counts as one continuous bar, strongest first, so the share
 * of each strength reads at a glance.
 */
function StrengthBar({ counts, className }: { counts: StrengthCounts; className?: string }) {
  const total = STRENGTH_ORDER.reduce((sum, strength) => sum + counts[strength], 0)
  if (!total) return null
  return (
    <div aria-hidden="true" className={cn("flex h-2 w-full gap-0.5", className)}>
      {STRENGTH_ORDER.filter((strength) => counts[strength]).map((strength) => (
        <span
          key={strength}
          className={cn(
            "h-full min-w-1.5 rounded-full transition-[width] duration-400 ease-out motion-reduce:transition-none",
            strengthStyle[strength].dot
          )}
          style={{ width: `${(counts[strength] / total) * 100}%` }}
        />
      ))}
    </div>
  )
}

/** Exam readiness as the headline number, with every topic's strength in a bar and key under it. */
function Readiness({
  data,
  readiness,
}: {
  data: PracticeOverview
  readiness: FunctionReturnType<typeof api.progress.readiness> | undefined
}) {
  const allConcepts = data.units.flatMap((unit) => unit.concepts)
  // Nothing has been asked yet, so there is nothing to show; the drill says what to do first.
  if (!allConcepts.length) return null
  const counts = countStrengths(allConcepts)
  return (
    <section aria-label="Readiness" className="mt-9 md:mt-11">
      {readiness?.practised ? (
        <p className="flex flex-wrap items-baseline gap-x-3 text-[15px] text-muted-foreground">
          <span className="font-heading text-[32px] leading-none font-semibold tracking-[-0.03em] text-foreground tabular-nums">
            {Math.round(readiness.readiness * 100)}%
          </span>
          <span className="text-base">exam readiness</span>
          <span className="ml-auto tabular-nums">
            {readiness.practised} of {readiness.concepts} topic{readiness.concepts === 1 ? "" : "s"} practised
          </span>
        </p>
      ) : (
        <p className="text-base text-muted-foreground">
          Do a drill to see how ready you are for an exam on this project.
        </p>
      )}
      <StrengthBar counts={counts} className="mt-4 mb-3" />
      <ul aria-label="Topics by strength" className="flex flex-wrap gap-x-5 gap-y-1 text-[15px] text-muted-foreground">
        {STRENGTH_ORDER.filter((strength) => counts[strength]).map((strength) => (
          <li key={strength} className="flex items-center gap-2">
            <span aria-hidden="true" className={cn("size-2 rounded-full", strengthStyle[strength].dot)} />
            {strengthStyle[strength].label}
            <span className="font-medium text-foreground tabular-nums">{counts[strength]}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
