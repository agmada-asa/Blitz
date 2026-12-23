"use client"

/**
 * A project's Labs tab: ask for an interactive app, and open the ones made so
 * far, each shown by its cover.
 */
import { useQuery } from "convex/react"
import { useState } from "react"

import { DropOverlay, useComposerAttachments } from "@/components/chat/composer-attachments"
import { LabRequest } from "@/components/labs/lab-request"
import { LabTile } from "@/components/labs/lab-tile"
import { PageContainer, PageTitle } from "@/components/page-container"
import { useAskBlitz } from "@/components/projects/ask-blitz-pane"
import { ProjectPage, projectHref } from "@/components/projects/project-page"
import { Skeleton } from "@/components/ui/skeleton"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useLabsSync } from "@/hooks/use-labs-sync"

/** Columns shared by the labs and what stands in for them while they load. */
const GRID = "mt-10 grid grid-cols-2 gap-x-3 gap-y-6 md:mt-15 md:gap-x-6 md:gap-y-9 lg:grid-cols-3"

/** Renders a project's Labs tab. */
export function LabsHub({ projectId }: { projectId: string }) {
  const id = projectId as Id<"projects">
  const data = useQuery(api.labs.list, { projectId: id })
  // An unknown project has no units to read, so the second query waits for the first.
  const units = useQuery(api.units.listForProject, data ? { projectId: id } : "skip")?.units ?? []
  const ask = useAskBlitz()
  const [error, setError] = useState("")
  const [sending, setSending] = useState(false)
  const composer = useComposerAttachments({ uploadProject: () => id, onError: setError })

  // Notices labs made or deleted outside Blitz, and work that stopped when Blitz was closed.
  useLabsSync(projectId, data?.labs.some((lab) => lab.app.workingSince !== null) ?? false)

  return (
    <ProjectPage projectId={projectId} tab="labs" ask={ask}>
      <PageContainer className="relative min-h-full max-w-[1184px]" {...composer.dropArea(sending)}>
        {composer.dragging ? <DropOverlay message="Drop files to use in this lab" /> : null}
        <PageTitle className="mb-5 text-center md:mb-6">What should Blitz make?</PageTitle>
        <LabRequest
          projectId={projectId}
          units={units}
          composer={composer}
          error={error}
          onError={setError}
          sending={sending}
          onSendingChange={setSending}
        />

        {!data ? (
          <div className={GRID} aria-busy="true" aria-label="Loading labs">
            <Skeleton className="aspect-square rounded-2xl md:aspect-[16/10]" />
            <Skeleton className="aspect-square rounded-2xl md:aspect-[16/10]" />
          </div>
        ) : data.labs.length ? (
          <section aria-labelledby="your-labs">
            <h2 id="your-labs" className="sr-only">
              Your labs
            </h2>
            <ul className={GRID}>
              {data.labs.map((lab) => (
                <LabTile
                  key={lab.id}
                  projectId={projectId}
                  lab={lab}
                  href={`${projectHref(projectId, "labs")}/${encodeURIComponent(String(lab.id))}`}
                />
              ))}
            </ul>
          </section>
        ) : null}
      </PageContainer>
    </ProjectPage>
  )
}
