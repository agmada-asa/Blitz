"use client"

/**
 * A project's Practice tab. Practice is two things, one under the other: a
 * practice quiz on whichever topics need it, and a mock exam written to the
 * learner's own request. The exams made so far come under them.
 */

import { useQuery } from "convex/react"

import { PageContainer } from "@/components/page-container"
import { ExamPrep } from "@/components/practice/exam-prep"
import { MockExamPanel } from "@/components/practice/mock-exam-panel"
import { PracticeQuizPanel } from "@/components/practice/practice-quiz-panel"
import { useAskBlitz } from "@/components/projects/ask-blitz-pane"
import { ProjectPage, projectHref } from "@/components/projects/project-page"
import { Skeleton } from "@/components/ui/skeleton"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useLastResult } from "@/hooks/use-last-result"
import { useMinuteClock } from "@/hooks/use-minute-clock"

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
          <div aria-busy="true" aria-label="Loading practice" className="flex flex-col gap-3 md:gap-4">
            <Skeleton className="h-100 w-full rounded-3xl md:h-66" />
            <Skeleton className="h-72 w-full rounded-3xl md:h-65" />
          </div>
        ) : (
          <>
            {/* The cards follow their own width, not the window's, because Ask Blitz can take part of it. */}
            <div className="@container">
              <div className="flex flex-col gap-3 @3xl:gap-4">
                <PracticeQuizPanel
                  units={data.units}
                  readiness={readiness}
                  href={`${projectHref(projectId, "practice")}/drill`}
                />
                <MockExamPanel projectId={convexProjectId} />
              </div>
            </div>
            <ExamPrep projectId={projectId} />
          </>
        )}
      </PageContainer>
    </ProjectPage>
  )
}
