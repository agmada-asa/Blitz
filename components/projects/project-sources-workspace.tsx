"use client"

/**
 * A project's Sources tab: search, Find sources and Add material in one row,
 * then every file grouped by unit. Research has its own page, `FindSources`.
 */

import Link from "next/link"
import { useEffect, useState } from "react"
import { useQuery } from "convex/react"

import { AddMaterial } from "@/components/learn/add-material"
import { PageContainer, PageLead, PageTitle } from "@/components/page-container"
import { PageHeader } from "@/components/page-header"
import { useAskBlitz } from "@/components/projects/ask-blitz-pane"
import { ProjectFiles } from "@/components/projects/project-files"
import { ProjectNotFound, ProjectPage, projectHref } from "@/components/projects/project-page"
import { ResearchPanel } from "@/components/projects/research-panel"
import { Button } from "@/components/ui/button"
import { PlusIcon, SearchIcon } from "@/components/ui/icon"
import { Skeleton } from "@/components/ui/skeleton"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type {} from "@/lib/client/desktop"

/** Shows a project's sources with search, import and management actions. */
export function ProjectSourcesWorkspace({ projectId }: { projectId: string }) {
  const convexProjectId = projectId as Id<"projects">
  const project = useQuery(api.projects.getProject, { projectId: convexProjectId })
  // An unknown project has nothing else to read, so the other queries wait for the first.
  const args = project ? { projectId: convexProjectId } : "skip"
  // Each row carries its own preparation state, so status covers every file.
  const managedSources = useQuery(api.sources.listForManager, args)
  const unitData = useQuery(api.units.listForProject, args)
  const artifacts = useQuery(api.projectAgents.listArtifacts, args)
  const [adding, setAdding] = useState(false)
  const [filter, setFilter] = useState("")
  const [agentWorkspaceDirectory, setAgentWorkspaceDirectory] = useState("")
  const [desktopAvailable, setDesktopAvailable] = useState(false)
  const ask = useAskBlitz()

  useEffect(() => {
    let active = true
    queueMicrotask(() => {
      if (active) setDesktopAvailable(Boolean(window.blitzDesktop))
    })
    fetch(`/api/projects/${encodeURIComponent(projectId)}/agent`)
      .then(async (response) => (await response.json()) as { workspaceDirectory?: string })
      .then((result) => {
        if (active) setAgentWorkspaceDirectory(result.workspaceDirectory ?? "")
      })
      .catch(() => {
        if (active) setAgentWorkspaceDirectory("")
      })
    return () => {
      active = false
    }
  }, [projectId])

  /** Returns where a generated file sits on this computer. */
  function artifactPath(relativeKey: string): string {
    return agentWorkspaceDirectory
      ? `${agentWorkspaceDirectory.replace(/[\\/]$/, "")}/${relativeKey}`
      : relativeKey
  }

  /** Opens one generated file through the project's existing artifact endpoint. */
  function openArtifact(artifact: { relativeKey: string }): void {
    if (window.blitzDesktop) {
      void window.blitzDesktop.openFile(projectId, artifactPath(artifact.relativeKey))
      return
    }
    window.open(
      `/api/projects/${encodeURIComponent(projectId)}/agent/artifacts?key=${encodeURIComponent(artifact.relativeKey)}`,
      "_blank",
      "noopener,noreferrer"
    )
  }

  /** Reveals one generated artifact in the desktop file browser when available. */
  function revealArtifact(artifact: { relativeKey: string }): void {
    void window.blitzDesktop?.revealFile(projectId, artifactPath(artifact.relativeKey))
  }

  /** Adds one project artifact through the existing explicit promotion endpoint. */
  async function addArtifactToSources(artifact: { relativeKey: string }): Promise<void> {
    const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/agent/promote`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ relativeKey: artifact.relativeKey }),
    })
    const payload = (await response.json()) as { error?: string }
    if (!response.ok) throw new Error(payload.error || "File could not be added to sources.")
  }

  /** Retries source ingestion through the existing project-scoped recovery route. */
  async function retrySource(sourceId: string): Promise<void> {
    const response = await fetch("/api/sources/retry", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ projectId, sourceId }),
    })
    if (!response.ok) {
      const payload = (await response.json()) as { error?: string }
      throw new Error(payload.error || "Source retry failed.")
    }
  }

  const unitOptions = (unitData?.units ?? []).map((unit) => ({ id: unit.id, title: unit.title }))

  return (
    <ProjectPage projectId={projectId} tab="sources" ask={ask}>
      <PageContainer>
        <h1 className="sr-only">Sources</h1>
        <div className="mb-4 flex flex-wrap items-center gap-2 md:mb-5">
          <div className="relative min-w-0 basis-full md:flex-1 md:basis-0">
            <label htmlFor="source-filter" className="sr-only">
              Search sources
            </label>
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-4 size-4.5 -translate-y-1/2 text-muted-foreground"
            />
            <input
              id="source-filter"
              type="search"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="Search sources"
              className="h-11 w-full rounded-full bg-muted pr-4 pl-11 text-base outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
          <Button asChild variant="secondary" size="pill" className="max-md:flex-1">
            <Link href={`${projectHref(projectId, "sources")}/find`}>
              <SearchIcon aria-hidden="true" /> Find sources
            </Link>
          </Button>
          <Button
            type="button"
            variant="brand"
            size="pill"
            className="max-md:flex-1"
            onClick={() => setAdding(true)}
          >
            <PlusIcon aria-hidden="true" /> Add material
          </Button>
        </div>

        {managedSources === undefined || unitData === undefined ? (
          <div role="status" aria-label="Loading sources" className="space-y-3 pt-2">
            <Skeleton className="h-14 w-full rounded-xl" />
            <Skeleton className="h-14 w-full rounded-xl" />
            <Skeleton className="h-14 w-full rounded-xl" />
          </div>
        ) : (
          <ProjectFiles
            projectId={convexProjectId}
            sources={managedSources}
            units={unitOptions}
            filter={filter}
            artifacts={artifacts?.map((artifact) => ({
              id: String(artifact._id),
              relativeKey: artifact.relativeKey,
              kind: artifact.kind,
              mimeType: artifact.mimeType,
              sizeBytes: artifact.sizeBytes,
              status: artifact.status,
              updatedAt: artifact.updatedAt,
            }))}
            actions={{
              onOpenArtifact: openArtifact,
              onRevealArtifact: desktopAvailable ? revealArtifact : undefined,
              onOpenCreatedFilesFolder:
                desktopAvailable && agentWorkspaceDirectory
                  ? () => void window.blitzDesktop?.openFile(projectId, agentWorkspaceDirectory)
                  : undefined,
              onAddArtifactToSources: addArtifactToSources,
              onRetryIngestion: retrySource,
            }}
          />
        )}
      </PageContainer>
      {adding ? (
        <AddMaterial
          projectId={convexProjectId}
          units={unitOptions}
          open
          onOpenChange={(open) => {
            if (!open) setAdding(false)
          }}
        />
      ) : null}
    </ProjectPage>
  )
}

/** Props for the Find sources page. */
type FindSourcesProps = {
  projectId: string
  /** A research request to reopen, from a notification. */
  requestId?: string
  /** The unit the learner opened the page from, picked for imports by default. */
  unitId?: string
}

/**
 * The Find sources page: describe what to learn, tick the suggestions worth
 * having, and add them to a unit. Leaving never loses a search, because the
 * latest one loads again here.
 */
export function FindSources({ projectId, requestId, unitId }: FindSourcesProps) {
  const convexProjectId = projectId as Id<"projects">
  const project = useQuery(api.projects.getProject, { projectId: convexProjectId })
  const units = useQuery(api.units.listForProject, project ? { projectId: convexProjectId } : "skip")
  if (project === null) return <ProjectNotFound />
  return (
    <>
      <PageHeader
        back={{ href: projectHref(projectId, "sources"), label: "Sources" }}
        title={project?.title ?? <span aria-hidden="true">&nbsp;</span>}
      />
      <PageContainer width="narrow">
        <PageTitle>Find sources</PageTitle>
        <PageLead className="mb-7">Blitz searches the web. You choose what to add.</PageLead>
        {units ? (
          <ResearchPanel
            projectId={projectId}
            initialRequestId={requestId}
            active
            units={units.units.map((unit) => ({ id: String(unit.id), title: unit.title }))}
            {...(unitId ? { defaultUnitId: unitId } : {})}
          />
        ) : (
          <Skeleton className="h-28 w-full rounded-2xl" aria-label="Loading" />
        )}
      </PageContainer>
    </>
  )
}
