"use client"

/**
 * A source's own page: the file, filling the window (`components/viewer/`), or
 * the text Blitz read in it where that looks different. What it is about, its
 * type and its size are in its menu, along with zooming. A file that could not
 * be prepared can be tried again or deleted from here. `?page=` and `&words=`
 * open it at a place found in search.
 */

import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useEffect, useState } from "react"
import { useQuery } from "convex/react"
import { EmptyPage, PageContainer } from "@/components/page-container"
import { AskBlitzButton, HeaderTabs, PageHeader } from "@/components/page-header"
import { AskBlitzLayout, useAskBlitz } from "@/components/projects/ask-blitz-pane"
import { projectHref } from "@/components/projects/project-page"
import { formatSize } from "@/components/projects/source-list"
import { SourceStage } from "@/components/projects/source-stage"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  DeleteIcon,
  DownloadIcon,
  FileIcon,
  InfoIcon,
  MoreIcon,
  ShowInFolderIcon,
} from "@/components/ui/icon"
import { Skeleton } from "@/components/ui/skeleton"
import { FileViewer, ViewerFrame } from "@/components/viewer/file-viewer"
import { useViewerControls } from "@/components/viewer/viewer-context"
import { GoToPage, ViewerMenuRows } from "@/components/viewer/viewer-menu"
import { ViewerNote } from "@/components/viewer/viewer-notes"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useArrival } from "@/hooks/use-arrival"
import type {} from "@/lib/client/desktop"
import { sourceDisplayName, sourceTypeLabel } from "@/lib/source-display"
import { fileView, type FileView } from "@/lib/source-viewers"

/** Files whose text looks different from the original, and so has a tab of its own. */
const HAS_TEXT_TAB: readonly FileView[] = ["pdf", "slides", "document"]

/** The parts of the address that say where in the file a search result is. */
const ARRIVES_AT = ["page", "words"] as const

/** Props identifying one source within its owning project. */
type ProjectSourceDetailProps = { projectId: string; sourceId: string }

/** Renders the selected source with live state and original, summary, and text views. */
export function ProjectSourceDetail({
  projectId,
  sourceId,
}: ProjectSourceDetailProps) {
  const projectIdValue = projectId as Id<"projects">
  const sourceIdValue = sourceId as Id<"sources">
  const project = useQuery(api.projects.getProject, {
    projectId: projectIdValue,
  })
  const source = useQuery(api.sources.getSource, {
    projectId: projectIdValue,
    sourceId: sourceIdValue,
  })
  // Reads only this source's newest job, however many files the module has.
  const states = useQuery(api.preparation.sourceStates, {
    projectId: projectIdValue,
    sourceIds: [sourceIdValue],
  })
  const router = useRouter()
  const searchParams = useSearchParams()
  const ask = useAskBlitz()
  const [retrying, setRetrying] = useState(false)
  const [retryError, setRetryError] = useState("")
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState("")
  const [aboutOpen, setAboutOpen] = useState(false)
  const [goToOpen, setGoToOpen] = useState(false)
  const controls = useViewerControls()
  const [desktopAvailable, setDesktopAvailable] = useState(false)
  const [workspaceDirectory, setWorkspaceDirectory] = useState("")
  const arrival = useArrival(ARRIVES_AT)
  const { words } = arrival.place
  const linkedPage = Number(arrival.place.page)
  /** The page or slide a search result is on. */
  const startPage = Number.isInteger(linkedPage) && linkedPage > 0 ? linkedPage : undefined

  useEffect(() => {
    if (!window.blitzDesktop) return
    let active = true
    fetch(`/api/projects/${encodeURIComponent(projectId)}/agent`)
      .then(
        async (response) =>
          (await response.json()) as { workspaceDirectory?: string }
      )
      .then((result) => {
        if (active) setWorkspaceDirectory(result.workspaceDirectory ?? "")
      })
      .catch(() => {
        if (active) setWorkspaceDirectory("")
      })
      .finally(() => {
        if (active) setDesktopAvailable(true)
      })
    return () => {
      active = false
    }
  }, [projectId])

  /** Retries source ingestion and preserves the route when the request fails. */
  async function retrySource(): Promise<void> {
    if (retrying) return
    setRetrying(true)
    setRetryError("")
    try {
      const response = await fetch("/api/sources/retry", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId, sourceId }),
      })
      if (!response.ok) {
        const body = (await response.json()) as { error?: string }
        throw new Error(body.error || "Source retry failed.")
      }
    } catch (error) {
      setRetryError(
        error instanceof Error ? error.message : "Source retry failed."
      )
    } finally {
      setRetrying(false)
    }
  }

  /**
   * Deletes the file through the same route as the Sources list, which also
   * removes the stored original, then returns to the Sources list. A file
   * already gone counts as deleted; any other refusal (such as a file that
   * belongs to an exam paper) stays in the open dialog.
   */
  async function deleteSource(): Promise<void> {
    if (deleting) return
    setDeleting(true)
    setDeleteError("")
    try {
      const response = await fetch("/api/sources/delete", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId, sourceId }),
      })
      if (!response.ok && response.status !== 404) {
        const body = (await response.json().catch(() => ({}))) as {
          error?: string
        }
        throw new Error(body.error || "The file could not be deleted. Try again.")
      }
      router.push(`/projects/${encodeURIComponent(projectId)}/sources`)
    } catch (error) {
      setDeleteError(
        error instanceof Error
          ? error.message
          : "The file could not be deleted. Try again."
      )
      setDeleting(false)
    }
  }

  if (project === undefined || source === undefined)
    return <SourceDetailLoading />
  // Once deleted, the source query empties before the route changes; keep loading, not "not found".
  if (!project || !source)
    return deleting ? (
      <SourceDetailLoading />
    ) : (
      <SourceDetailNotFound projectId={projectId} />
    )

  // Until the state loads nothing about it shows, as for a ready file.
  const state = states?.[0]
  const needsAttention = state?.readiness === "failed"
  const downloadUrl = `/api/sources/file?projectId=${encodeURIComponent(projectId)}&sourceId=${encodeURIComponent(sourceId)}`
  const inlineUrl = `${downloadUrl}&inline=1`
  const relativeKey = source.relativeKey
  const revealLabel =
    typeof navigator !== "undefined" && /Mac/i.test(navigator.userAgent)
      ? "Show in Finder"
      : "Show in folder"
  const name = sourceDisplayName(source.filename)
  const text = source.extractedText ?? ""
  const fileUrl = relativeKey ? inlineUrl : undefined
  const view = fileView({
    // A source Blitz wrote down as Markdown or a PDF is one, whatever its name.
    mimeType:
      source.mimeType ??
      (source.kind === "markdown" ? "text/markdown" : source.kind === "pdf" ? "application/pdf" : undefined),
    filename: source.filename,
    fileUrl,
    textLength: text.length,
    webAddress: Boolean(source.originalUrl),
  })
  const details = [
    ["Type", sourceTypeLabel(source)],
    ["Size", formatSize(source.sizeBytes)],
    [
      "Added",
      source.createdAt
        ? new Date(source.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })
        : undefined,
    ],
  ].filter(([, value]) => value)
  const hasTextTab = HAS_TEXT_TAB.includes(view)
  const showText = hasTextTab && searchParams.get("view") === "text"
  /** Whether what is shown is the text Blitz read, and there isn't any. */
  const noText = !text && (showText || view === "text" || view === "markdown")
  const page = `${projectHref(projectId, "sources")}/${encodeURIComponent(sourceId)}`
  const askKey = `source:${sourceId}`
  /** Opens the file in the program this computer uses for it, in the desktop app. */
  const openInApp =
    desktopAvailable && relativeKey ? () => void window.blitzDesktop?.openFile(projectId, relativeKey) : undefined

  return (
    <AskBlitzLayout
      ask={ask}
      fill
      header={
        <PageHeader
          back={{ href: projectHref(projectId, "sources"), label: "Sources" }}
          title={name}
          titleAsHeading
          center={
            hasTextTab ? (
              <HeaderTabs
                label="Views of this file"
                shallow
                current={showText ? "text" : "original"}
                tabs={[
                  { value: "original", label: view === "slides" ? "Slides" : "Original", href: page },
                  { value: "text", label: "Text", href: `${page}?view=text` },
                ]}
              />
            ) : undefined
          }
          actions={
            <>
              <AskBlitzButton
                open={ask.open !== null}
                onClick={(trigger) =>
                  ask.toggle(
                    {
                      key: askKey,
                      passage: {
                        id: askKey,
                        projectId: projectIdValue,
                        projectTitle: project.title,
                        title: name,
                        text: [
                          `The learner is reading the source file "${source.filename}" in the project "${project.title}".`,
                          source.summary ? `Summary: ${source.summary}` : "",
                        ]
                          .filter(Boolean)
                          .join("\n"),
                      },
                    },
                    trigger
                  )
                }
              />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-pill"
                    className="text-muted-foreground"
                    aria-label={`Actions for ${name}`}
                  >
                    <MoreIcon aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <ViewerMenuRows controls={controls} onGoTo={() => setGoToOpen(true)} />
                  <DropdownMenuGroup>
                    {openInApp && relativeKey ? (
                      <>
                        <DropdownMenuItem onSelect={openInApp}>
                          <FileIcon aria-hidden="true" />
                          Open in app
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() => {
                            const path = workspaceDirectory
                              ? `${workspaceDirectory.replace(/[\\/]$/, "")}/${relativeKey}`
                              : relativeKey
                            void window.blitzDesktop?.revealFile(projectId, path)
                          }}
                        >
                          <ShowInFolderIcon aria-hidden="true" />
                          {revealLabel}
                        </DropdownMenuItem>
                      </>
                    ) : null}
                    <DropdownMenuItem asChild>
                      <a href={downloadUrl} download={source.filename}>
                        <DownloadIcon aria-hidden="true" />
                        Download
                      </a>
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setAboutOpen(true)}>
                      <InfoIcon aria-hidden="true" />
                      About this file
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                  <DropdownMenuGroup>
                    <DropdownMenuItem
                      variant="destructive"
                      disabled={retrying || deleting}
                      onSelect={() => {
                        setDeleteError("")
                        setDeleteOpen(true)
                      }}
                    >
                      <DeleteIcon aria-hidden="true" />
                      Delete file
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          }
        />
      }
    >
      <SourceStage
        controls={controls}
        notice={
          needsAttention ? (
            <div className="mx-auto flex max-w-[860px] flex-wrap items-center justify-between gap-3">
              <p role="alert" className="min-w-0 flex-1 basis-56 text-base text-destructive">
                {retryError || state?.error || "This file could not be read."}
              </p>
              <Button
                type="button"
                variant="secondary"
                size="pill-sm"
                disabled={retrying || deleting}
                onClick={() => void retrySource()}
              >
                {retrying ? "Starting…" : "Try again"}
              </Button>
            </div>
          ) : undefined
        }
      >
        {(covered, onTap) =>
          noText ? (
            <ViewerFrame controls={controls} {...covered}>
              <ViewerNote
                title={state?.readiness === "pending" ? "Blitz is still reading this file" : "This file has no text"}
              />
            </ViewerFrame>
          ) : (
            <FileViewer
              // Another link to a place in it opens it there afresh.
              key={`${showText}:${arrival.count}`}
              file={{ view: showText ? "text" : view, filename: source.filename, url: fileUrl, text }}
              controls={controls}
              place={{ page: startPage, words, visit: arrival.count }}
              onTap={onTap}
              {...covered}
              actions={
                view === "link" && source.originalUrl ? (
                  <Button asChild size="pill">
                    <a href={source.originalUrl} target="_blank" rel="noreferrer">
                      Open link
                    </a>
                  </Button>
                ) : (
                  <>
                    {openInApp ? (
                      <Button type="button" size="pill" onClick={openInApp}>
                        Open in app
                      </Button>
                    ) : null}
                    {relativeKey ? (
                      <Button asChild size="pill" variant={openInApp ? "secondary" : "default"}>
                        <a href={downloadUrl} download={source.filename}>
                          Download
                        </a>
                      </Button>
                    ) : null}
                  </>
                )
              }
            />
          )
        }
      </SourceStage>
      <GoToPage controls={controls} open={goToOpen} onOpenChange={setGoToOpen} />
      <Dialog open={aboutOpen} onOpenChange={setAboutOpen}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle className="break-words">{name}</DialogTitle>
          </DialogHeader>
          {source.summary ? <p className="text-base leading-relaxed text-pretty">{source.summary}</p> : null}
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-[15px]">
            {details.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {source.unsupported ? (
            <p className="text-[15px] text-muted-foreground">
              Blitz can&apos;t read this file type yet, so lessons don&apos;t use it. The original is saved.
            </p>
          ) : null}
        </DialogContent>
      </Dialog>
      <Dialog
        open={deleteOpen}
        onOpenChange={(open) => {
          if (!open && !deleting) setDeleteOpen(false)
        }}
      >
        <DialogContent showCloseButton={!deleting}>
          <DialogHeader>
            <DialogTitle>Delete {name}?</DialogTitle>
            <DialogDescription>
              This deletes the file from Blitz and from the module&apos;s folder
              on this computer. Questions made only from it leave your practice
              quizzes. Your answers and XP still count.
            </DialogDescription>
          </DialogHeader>
          {deleteError ? (
            <p role="alert" className="text-sm text-destructive">
              {deleteError}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              className="min-h-11 rounded-full px-5"
              disabled={deleting}
              onClick={() => setDeleteOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              className="min-h-11 rounded-full px-5"
              disabled={deleting}
              onClick={() => void deleteSource()}
            >
              {deleting ? "Deleting…" : "Delete file"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AskBlitzLayout>
  )
}

/** Holds the page's place while the file loads. */
function SourceDetailLoading() {
  return (
    <PageContainer role="status" aria-label="Loading source">
      <Skeleton className="mx-auto h-24 w-full max-w-[720px] rounded-2xl" />
      <Skeleton className="mt-8 h-96 w-full rounded-2xl" />
    </PageContainer>
  )
}

/** Offers a return path if this project or source no longer exists. */
function SourceDetailNotFound({ projectId }: { projectId: string }) {
  return (
    <main>
      <EmptyPage title="Source not found" detail="It may have been deleted.">
        <Button asChild variant="secondary" size="pill">
          <Link href={projectHref(projectId, "sources")}>Back to Sources</Link>
        </Button>
      </EmptyPage>
    </main>
  )
}
