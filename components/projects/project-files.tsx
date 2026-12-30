"use client"

/** Renders a project's sources, grouped by unit, and the files its agent created. */

import { useState } from "react"

import { PageList, PageRow, SectionHeading } from "@/components/page-container"
import { SourceList } from "@/components/projects/source-list"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  AddIcon,
  FileIcon,
  FolderIcon,
  LoadingIcon,
  MoreIcon,
  ShowInFolderIcon,
} from "@/components/ui/icon"
import type { Id } from "@/convex/_generated/dataModel"
import type { SourceState } from "@/convex/preparation"

/** The source fields the file browser draws, as `sources.listForManager` returns them. */
export type ProjectFileSource = {
  _id: Id<"sources"> | string
  filename: string
  relativeKey?: string
  mimeType?: string
  sizeBytes?: number
  originalUrl?: string
  createdAt?: number
  kind?: "pdf" | "markdown" | "text" | "paste"
  /** Whether Teach can use it yet, with the failure or older progress to show. */
  state: SourceState
  /**
   * Where the file sits in the module; files without one are listed as not in
   * a unit. A file in units has a home `unitId` and may be shared with more:
   * `unitIds` lists them all, home first, and is missing on older data.
   */
  placement?:
    | { kind: "unit"; unitId: Id<"units"> | string; unitIds?: (Id<"units"> | string)[] }
    | { kind: "reference" }
    | { kind: "exam" }
    | { kind: "unsorted" }
}

/** A unit of the module, in learning-path order, used to group and move files. */
export type ProjectFileUnit = { id: Id<"units"> | string; title: string }

/** Agent-created file metadata; file contents remain in the local project workspace. */
export type ProjectArtifact = {
  id: string
  relativeKey: string
  kind: "file" | "directory"
  mimeType?: string
  sizeBytes?: number
  status: "active" | "deleted"
  unsupported?: boolean
  updatedAt?: number
}

/** Actions supplied by the desktop bridge or route integration for local artifacts. */
export type ProjectFilesActions = {
  onOpenArtifact?: (artifact: ProjectArtifact) => void
  onRevealArtifact?: (artifact: ProjectArtifact) => void
  onOpenCreatedFilesFolder?: () => void
  onAddArtifactToSources?: (artifact: ProjectArtifact) => void | Promise<void>
  onRetryIngestion?: (sourceId: string) => void | Promise<void>
}

/** Props for the project file browser. All derived collections are optional for old projects. */
export type ProjectFilesProps = {
  projectId: Id<"projects"> | string
  sources: ProjectFileSource[]
  units?: ProjectFileUnit[]
  /** What the learner typed in the page's search box; empty lists every file. */
  filter?: string
  artifacts?: ProjectArtifact[]
  actions?: ProjectFilesActions
}

/** Renders source and artifact states in one responsive project workspace panel. */
export function ProjectFiles({
  projectId,
  sources,
  units = [],
  filter = "",
  artifacts = [],
  actions = {},
}: ProjectFilesProps) {
  const [busyArtifactId, setBusyArtifactId] = useState<string>()
  const [artifactError, setArtifactError] = useState<{
    id: string
    message: string
  }>()
  const activeArtifacts = artifacts.filter(
    (artifact) => artifact.status === "active"
  )
  /** Adds one generated artifact to the source queue while keeping the action recoverable. */
  async function addArtifact(artifact: ProjectArtifact) {
    if (!actions.onAddArtifactToSources) return
    setBusyArtifactId(artifact.id)
    setArtifactError(undefined)
    try {
      await actions.onAddArtifactToSources(artifact)
    } catch (error) {
      setArtifactError({
        id: artifact.id,
        message:
          error instanceof Error ? error.message : "File could not be added.",
      })
    } finally {
      setBusyArtifactId(undefined)
    }
  }

  const revealLabel =
    typeof navigator !== "undefined" && /Mac/i.test(navigator.userAgent)
      ? "Show in Finder"
      : "Show in folder"

  return (
    <>
      <SourceList
        projectId={String(projectId)}
        sources={sources}
        units={units}
        filter={filter}
        onRetryIngestion={actions.onRetryIngestion}
      />

      {/* Files an agent wrote for the project; the section only appears once there are some. */}
      {activeArtifacts.length ? (
        <section aria-labelledby="created-files-heading">
          <SectionHeading
            id="created-files-heading"
            actions={
              actions.onOpenCreatedFilesFolder ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="pill-sm"
                  onClick={actions.onOpenCreatedFilesFolder}
                >
                  {revealLabel === "Show in Finder" ? "Open in Finder" : "Open folder"}
                </Button>
              ) : null
            }
          >
            Files made by your agent
          </SectionHeading>
          <PageList aria-labelledby="created-files-heading">
            {activeArtifacts.map((artifact) => (
              <PageRow
                key={artifact.id}
                lead={
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                    {artifact.kind === "directory" ? (
                      <FolderIcon size={18} aria-hidden="true" />
                    ) : (
                      <FileIcon size={18} aria-hidden="true" />
                    )}
                  </span>
                }
                title={artifact.relativeKey}
                actions={
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-pill"
                        className="text-muted-foreground"
                        aria-label={`Actions for ${artifact.relativeKey}`}
                      >
                        {busyArtifactId === artifact.id ? (
                          <LoadingIcon aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
                        ) : (
                          <MoreIcon aria-hidden="true" />
                        )}
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuGroup>
                        {actions.onOpenArtifact ? (
                          <DropdownMenuItem onSelect={() => actions.onOpenArtifact?.(artifact)}>
                            <FileIcon aria-hidden="true" />
                            Open
                          </DropdownMenuItem>
                        ) : null}
                        {actions.onRevealArtifact ? (
                          <DropdownMenuItem onSelect={() => actions.onRevealArtifact?.(artifact)}>
                            <ShowInFolderIcon aria-hidden="true" />
                            {revealLabel}
                          </DropdownMenuItem>
                        ) : null}
                      </DropdownMenuGroup>
                      <DropdownMenuGroup>
                        {actions.onAddArtifactToSources && artifact.kind === "file" ? (
                          <DropdownMenuItem
                            disabled={busyArtifactId === artifact.id}
                            onSelect={() => void addArtifact(artifact)}
                          >
                            <AddIcon aria-hidden="true" />
                            Add to sources
                          </DropdownMenuItem>
                        ) : null}
                      </DropdownMenuGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                }
              >
                {artifactError?.id === artifact.id ? (
                  <p role="alert" className="mt-1 text-[15px] text-destructive">
                    {artifactError.message}
                  </p>
                ) : null}
              </PageRow>
            ))}
          </PageList>
        </section>
      ) : null}
    </>
  )
}
