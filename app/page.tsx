"use client"

/**
 * The Library, Blitz's start page: today's progress and ways to continue,
 * above every project. Until there is a project it shows how to get started.
 */

import { useQuery } from "convex/react"

import { GetStarted } from "@/components/library/get-started"
import { NewProjectDialog, useNewProjectDialog } from "@/components/library/new-project-dialog"
import { PageContainer } from "@/components/page-container"
import { TodayPanel } from "@/components/progress/today-panel"
import { ProjectGrid } from "@/components/projects/project-grid"
import { api } from "@/convex/_generated/api"
import { useLastResult } from "@/hooks/use-last-result"
import { useMinuteClock } from "@/hooks/use-minute-clock"

/** Renders the first-time steps, or the Today panel and the live project library. */
export default function Page() {
  const now = useMinuteClock()
  const projects = useQuery(api.projects.listProjects)
  // Kept through each new minute, or the cards would lose their progress and change order.
  const progress = useLastResult(useQuery(api.units.libraryProgress, { now }), "library")
  const newProject = useNewProjectDialog()
  const firstTime = projects?.length === 0

  return (
    <PageContainer topmost width={firstTime ? "narrow" : "wide"}>
      {firstTime ? (
        <GetStarted onCreateProject={() => newProject.setOpen(true)} />
      ) : (
        <>
          <h1 className="sr-only">Library</h1>
          <TodayPanel />
          <ProjectGrid
            projects={projects}
            progress={progress}
            onNewProject={() => newProject.setOpen(true)}
          />
        </>
      )}
      <NewProjectDialog open={newProject.open} onOpenChange={newProject.setOpen} />
    </PageContainer>
  )
}
