"use client"

/**
 * A source's own page: its summary, then the original or its extracted text.
 * PDFs, slides and Word documents are drawn as the original; Markdown and text
 * are formatted from the extracted text. A file that could not be prepared can
 * be tried again or deleted from here. `?page=` and `&words=` open it at a place
 * found in search.
 */

import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { useQuery } from "convex/react"
import { EmptyNote, EmptyPage, PageContainer } from "@/components/page-container"
import { AskBlitzButton, HeaderTabs, PageHeader } from "@/components/page-header"
import { AskBlitzLayout, useAskBlitz } from "@/components/projects/ask-blitz-pane"
import { projectHref } from "@/components/projects/project-page"
import { formatSize } from "@/components/projects/source-list"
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
  MoreIcon,
  ShowInFolderIcon,
} from "@/components/ui/icon"
import { DocumentReader, SlidesReader } from "@/components/ui/original-readers"
import { PdfReader } from "@/components/ui/pdf-reader"
import { Markdown } from "@/components/ui/markdown"
import { Skeleton } from "@/components/ui/skeleton"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useArrival } from "@/hooks/use-arrival"
import type {} from "@/lib/client/desktop"
import { arriveAt } from "@/lib/client/find-text"
import { linkedWordsMatcher } from "@/lib/search"
import { sourceDisplayName, sourceTypeLabel } from "@/lib/source-display"
import { originalViewer } from "@/lib/source-viewers"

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
  const [desktopAvailable, setDesktopAvailable] = useState(false)
  const [workspaceDirectory, setWorkspaceDirectory] = useState("")
  const arrival = useArrival(ARRIVES_AT)
  const { words } = arrival.place
  const linkedPage = Number(arrival.place.page)
  /** The page or slide a search result is on. */
  const startPage = Number.isInteger(linkedPage) && linkedPage > 0 ? linkedPage : undefined
  const viewRef = useRef<HTMLDivElement>(null)
  const loaded = Boolean(source && project)
  useEffect(() => {
    const view = viewRef.current
    if (!arrival.count || !loaded || !view) return
    // An original scrolls in a frame of its own, which has to be on screen first.
    if (startPage) view.scrollIntoView({ block: "start" })
    const matcher = linkedWordsMatcher(words)
    if (matcher) arriveAt(view, matcher)
  }, [arrival.count, loaded, startPage, words])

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
  const isPdf = source.kind === "pdf" || source.mimeType === "application/pdf"
  const isMarkdown =
    source.kind === "markdown" || source.mimeType === "text/markdown"
  const isPlainText =
    source.kind === "text" ||
    source.kind === "paste" ||
    source.mimeType?.startsWith("text/plain")
  const relativeKey = source.relativeKey
  const revealLabel =
    typeof navigator !== "undefined" && /Mac/i.test(navigator.userAgent)
      ? "Show in Finder"
      : "Show in folder"
  const name = sourceDisplayName(source.filename)
  // Slides and Word documents are drawn by the same readers the chat source pane uses.
  const viewer = originalViewer({
    mimeType: source.mimeType,
    filename: source.filename,
    fileUrl: source.relativeKey ? inlineUrl : undefined,
    textLength: source.extractedText?.length ?? 0,
  })
  const details = [
    sourceTypeLabel(source),
    formatSize(source.sizeBytes),
    source.createdAt
      ? `added ${new Date(source.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`
      : undefined,
  ]
    .filter(Boolean)
    .join(", ")
  const showText = searchParams.get("view") === "text"
  const page = `${projectHref(projectId, "sources")}/${encodeURIComponent(sourceId)}`
  const askKey = `source:${sourceId}`

  return (
    <AskBlitzLayout
      ask={ask}
      header={
        <PageHeader
          back={{ href: projectHref(projectId, "sources"), label: "Sources" }}
          title={name}
          titleAsHeading
          center={
            <HeaderTabs
              label="Views of this file"
              shallow
              current={showText ? "text" : "original"}
              tabs={[
                { value: "original", label: viewer === "slides" ? "Slides" : "Original", href: page },
                { value: "text", label: "Text", href: `${page}?view=text` },
              ]}
            />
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
                  <DropdownMenuGroup>
                    {desktopAvailable && relativeKey ? (
                      <>
                        <DropdownMenuItem
                          onSelect={() => void window.blitzDesktop?.openFile(projectId, relativeKey)}
                        >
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
    <PageContainer className="md:pt-9">
      {source.summary ? (
        <p className="mx-auto mb-6 max-w-[720px] text-lg leading-relaxed text-pretty">{source.summary}</p>
      ) : null}
      {details ? (
        <p className="mx-auto mb-5 max-w-[720px] text-[15px] text-muted-foreground">{details}</p>
      ) : null}

      {needsAttention ? (
        <div className="mx-auto mb-6 flex max-w-[720px] flex-wrap items-center justify-between gap-3">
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
      ) : null}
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
      {source.unsupported ? (
        <p className="mx-auto mb-5 max-w-[720px] text-[15px] text-muted-foreground">
          Blitz can&apos;t read this file type yet, so lessons don&apos;t use it. The original is saved.
        </p>
      ) : null}

      {showText ? (
        <article className="mx-auto max-w-[720px]">
          {source.extractedText ? (
            <pre className="font-sans text-[17px] leading-relaxed break-words whitespace-pre-wrap">
              {source.extractedText}
            </pre>
          ) : (
            <EmptyNote>
              {state?.readiness === "pending" ? "Blitz is still reading this file." : "This file has no text."}
            </EmptyNote>
          )}
        </article>
      ) : (
        <div ref={viewRef} key={arrival.count} className="min-w-0 scroll-mt-20">
          {isPdf && source.relativeKey ? (
            <PdfReader url={inlineUrl} initialPage={startPage ?? 1} quote="" words={words} />
          ) : viewer === "slides" || viewer === "document" ? (
            // The readers scroll inside a fixed frame, like the PDF reader's pages.
            <div className="flex h-[75svh] min-h-[420px] flex-col overflow-hidden rounded-xl border border-border bg-card">
              {viewer === "slides" ? (
                <SlidesReader url={inlineUrl} slide={startPage} quote="" words={words} />
              ) : (
                <DocumentReader url={inlineUrl} quote="" words={words} />
              )}
            </div>
          ) : isMarkdown && source.extractedText ? (
            <article className="mx-auto max-w-[720px]">
              <Markdown text={source.extractedText} />
            </article>
          ) : isPlainText && source.extractedText ? (
            <article className="mx-auto max-w-[720px]">
              <pre className="font-sans text-[17px] leading-relaxed break-words whitespace-pre-wrap">
                {source.extractedText}
              </pre>
            </article>
          ) : source.relativeKey ? (
            <iframe
              title={`Original ${source.filename}`}
              src={inlineUrl}
              className="h-[70svh] min-h-[420px] w-full rounded-xl border border-border bg-card"
            />
          ) : source.originalUrl ? (
            <a
              className="text-brand underline underline-offset-4"
              href={source.originalUrl}
              target="_blank"
              rel="noreferrer"
            >
              Open original link
            </a>
          ) : (
            <EmptyNote className="text-center">The original can&apos;t be shown here.</EmptyNote>
          )}
        </div>
      )}
    </PageContainer>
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
