"use client"

/**
 * Manages project audiobook and podcast creation, status, and playback on the Listen page:
 * a header with the one Create recording action, then the recordings, or an empty state once
 * loading finishes with none. A failed recording can be tried again, and any recording that
 * is not still being made can be deleted after a confirmation.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useQuery } from "convex/react"

import { PageContainer } from "@/components/page-container"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { ArrowLeftIcon, HeadphonesIcon, PlusIcon } from "@/components/ui/icon"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { listeningProgressKey } from "@/lib/client/listening-progress"
import type { ProjectAudioItem } from "@/lib/project-audio-types"
import { sourceDisplayName } from "@/lib/source-display"
import { cn } from "@/lib/utils"

/** Select value for a podcast covering the whole module. */
const WHOLE_MODULE = "module"

/** Source metadata used to choose material for an audiobook. */
type AudioSource = {
  id: string
  filename: string
  status: "processing" | "ready" | "failed"
}

/** Props required to load and create audio for one project. */
type ProjectAudioProps = {
  projectId: string
  projectTitle?: string
  sources: AudioSource[]
}

const DURATIONS = [15, 30, 60, 90] as const

/** Returns a human readable status for audio generation state. */
function statusLabel(status: string): string {
  if (status === "queued" || status === "pending") return "Waiting to start"
  if (status === "processing" || status === "generating") return "Generating"
  if (status === "completed" || status === "ready") return "Ready"
  if (status === "failed" || status === "error") return "Failed"
  return status
}

/** Names the active step and shows progress through speech synthesis. */
function generationLabel(item: ProjectAudioItem): string {
  if (item.status !== "generating") return statusLabel(item.status)
  if (item.stage === "preparing") return "Preparing source"
  if (item.stage === "adapting") return "Preparing narration"
  if (item.stage === "writing") return "Writing script"
  if (item.stage === "finishing") return "Finishing audio"
  if (item.stage === "recording") {
    const progress =
      item.totalChunks && item.completedChunks !== undefined
        ? ` ${Math.round((item.completedChunks / item.totalChunks) * 100)}%`
        : ""
    return `Recording${progress}`
  }
  return "Generating"
}

/** Formats a creation timestamp without assuming the API's date representation. */
function formatCreatedAt(createdAt: number): string {
  const timestamp = createdAt
  if (!Number.isFinite(timestamp)) return ""
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    timestamp
  )
}

/** Loads project audio, creates requests, and presents playback and download links. */
export function ProjectAudio({
  projectId,
  projectTitle = "Project",
  sources,
}: ProjectAudioProps) {
  const [items, setItems] = useState<ProjectAudioItem[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [createError, setCreateError] = useState<string | null>(null)
  const [sourceId, setSourceId] = useState("")
  const [durationMinutes, setDurationMinutes] =
    useState<(typeof DURATIONS)[number]>(15)
  const [focus, setFocus] = useState("")
  const [podcastScope, setPodcastScope] = useState(WHOLE_MODULE)
  const unitData = useQuery(api.units.listForProject, {
    projectId: projectId as Id<"projects">,
  })
  // Only units with readable material can be covered by a podcast.
  const podcastUnits = (unitData?.units ?? []).filter((unit) =>
    unit.sources.some((source) => source.hasText)
  )
  const [createOpen, setCreateOpen] = useState(false)
  const [submitting, setSubmitting] = useState<"audiobook" | "podcast" | null>(
    null
  )
  /** The failed recording whose Try again request is in flight. */
  const [retryingId, setRetryingId] = useState<string | null>(null)
  /** A Try again failure, shown on the card it belongs to. */
  const [retryError, setRetryError] = useState<{
    id: string
    message: string
  } | null>(null)
  /** The recording awaiting delete confirmation; null keeps the dialog closed. */
  const [deleteTarget, setDeleteTarget] = useState<ProjectAudioItem | null>(
    null
  )
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  /** Recordings deleted in this visit; IDs are never reused, so they stay hidden. */
  const deletedIds = useRef(new Set<string>())
  const readySources = useMemo(
    () => sources.filter((source) => source.status === "ready"),
    [sources]
  )
  const selectedSourceId = sourceId || readySources[0]?.id || ""
  const apiUrl = `/api/projects/${encodeURIComponent(projectId)}/audio`

  /**
   * Fetches the current audio list and keeps generation status current. A
   * list fetched before a delete finished can still name the deleted
   * recording, so recordings deleted in this visit are left out.
   */
  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      const response = await fetch(apiUrl, { signal, cache: "no-store" })
      const payload = (await response.json()) as {
        items?: ProjectAudioItem[]
        error?: string
      }
      if (!response.ok)
        throw new Error(payload.error || "Audio could not be loaded.")
      setItems(
        (payload.items ?? []).filter((item) => !deletedIds.current.has(item.id))
      )
      setLoadError(null)
    },
    [apiUrl]
  )

  useEffect(() => {
    const controller = new AbortController()
    const frame = window.requestAnimationFrame(() => {
      void refresh(controller.signal)
        .catch((cause: unknown) => {
          if (!controller.signal.aborted)
            setLoadError(
              cause instanceof Error
                ? cause.message
                : "Audio could not be loaded."
            )
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false)
        })
    })
    return () => {
      window.cancelAnimationFrame(frame)
      controller.abort()
    }
  }, [refresh])

  const hasActiveJobs = items.some((item) =>
    ["queued", "pending", "processing", "generating"].includes(item.status)
  )
  useEffect(() => {
    if (!hasActiveJobs) return
    const timer = window.setInterval(() => {
      void refresh().catch((cause: unknown) =>
        setLoadError(
          cause instanceof Error
            ? cause.message
            : "Audio status could not be refreshed."
        )
      )
    }, 5000)
    return () => window.clearInterval(timer)
  }, [hasActiveJobs, refresh])

  /** Submits a project audio generation request and refreshes the visible list. */
  async function createAudio(kind: "audiobook" | "podcast"): Promise<void> {
    setSubmitting(kind)
    setCreateError(null)
    try {
      const response = await fetch(apiUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind,
          ...(kind === "audiobook"
            ? { sourceId: selectedSourceId }
            : {
                durationMinutes,
                focus: focus.trim() || undefined,
                ...(podcastScope !== WHOLE_MODULE ? { unitId: podcastScope } : {}),
              }),
        }),
      })
      const payload = (await response.json()) as {
        item?: ProjectAudioItem
        error?: string
      }
      if (!response.ok || !payload.item)
        throw new Error(payload.error || "Audio could not be created.")
      setItems((current) => [
        payload.item!,
        ...current.filter((item) => item.id !== payload.item!.id),
      ])
      if (kind === "podcast") setFocus("")
      setCreateOpen(false)
    } catch (cause) {
      setCreateError(
        cause instanceof Error ? cause.message : "Audio could not be created."
      )
    } finally {
      setSubmitting(null)
    }
  }

  /**
   * Starts a failed recording again with its original choices and swaps the
   * queued copy into the list, which then polls its progress. A refusal (such
   * as another recording still running) stays on that recording's card.
   */
  async function retryAudio(item: ProjectAudioItem): Promise<void> {
    setRetryingId(item.id)
    setRetryError(null)
    try {
      const response = await fetch(
        `${apiUrl}/${encodeURIComponent(item.id)}/retry`,
        { method: "POST" }
      )
      const payload = (await response.json()) as {
        item?: ProjectAudioItem
        error?: string
      }
      if (!response.ok || !payload.item)
        throw new Error(payload.error || "The recording could not start again.")
      const restarted = payload.item
      setItems((current) =>
        current.map((entry) => (entry.id === restarted.id ? restarted : entry))
      )
    } catch (cause) {
      setRetryError({
        id: item.id,
        message:
          cause instanceof Error
            ? cause.message
            : "The recording could not start again.",
      })
    } finally {
      setRetryingId(null)
    }
  }

  /**
   * Permanently deletes the recording being confirmed, drops it from the list
   * and forgets its saved playback position in this browser. A recording that
   * is already gone counts as deleted; any other failure stays in the dialog.
   */
  async function confirmDelete(): Promise<void> {
    if (!deleteTarget || deleting) return
    const target = deleteTarget
    setDeleting(true)
    setDeleteError(null)
    try {
      const response = await fetch(
        `${apiUrl}/${encodeURIComponent(target.id)}`,
        { method: "DELETE" }
      )
      if (!response.ok && response.status !== 404) {
        const payload = (await response.json().catch(() => ({}))) as {
          error?: string
        }
        throw new Error(
          payload.error || "The recording could not be deleted. Try again."
        )
      }
      deletedIds.current.add(target.id)
      setItems((current) => current.filter((entry) => entry.id !== target.id))
      try {
        window.localStorage.removeItem(
          listeningProgressKey(projectId, target.id)
        )
      } catch {
        // Storage can be unavailable; a stale position for a deleted recording is harmless.
      }
      setDeleteTarget(null)
    } catch (cause) {
      setDeleteError(
        cause instanceof Error
          ? cause.message
          : "The recording could not be deleted. Try again."
      )
    } finally {
      setDeleting(false)
    }
  }

  return (
    <PageContainer className="space-y-6">
      <header className="space-y-3">
        <Button
          asChild
          variant="ghost"
          size="sm"
          className="-ml-3 min-h-9 max-w-full text-muted-foreground"
        >
          <Link href={`/projects/${encodeURIComponent(projectId)}`}>
            <ArrowLeftIcon aria-hidden="true" className="size-4" />
            <span className="truncate">{projectTitle}</span>
          </Link>
        </Button>
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <h1 className="font-heading text-3xl font-medium tracking-tight">
              Listen
            </h1>
            <p className="mt-1 text-sm text-pretty text-muted-foreground">
              {`Audiobooks and podcasts made from ${projectTitle}.`}
            </p>
          </div>
          <Button
            type="button"
            className="min-h-10 rounded-full px-4"
            onClick={() => {
              setCreateError(null)
              setCreateOpen(true)
            }}
          >
            <PlusIcon aria-hidden="true" className="size-4" />
            Create recording
          </Button>
        </div>
      </header>

      <section aria-labelledby="audio-library-heading" className="space-y-3">
        <h2
          id="audio-library-heading"
          className={cn(
            "text-sm font-medium",
            items.length ? null : "sr-only"
          )}
        >
          Your recordings
        </h2>
        {loading ? (
          <p className="text-sm text-muted-foreground" role="status">
            Loading recordings…
          </p>
        ) : null}
        {!loading && !items.length && !loadError ? (
          <div className="rounded-2xl border bg-card px-5 py-12 text-center">
            <span className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-brand/10 text-brand">
              <HeadphonesIcon aria-hidden="true" className="size-6" />
            </span>
            <p className="mt-4 font-medium">No recordings yet</p>
            <p className="mx-auto mt-1 max-w-sm text-sm text-pretty text-muted-foreground">
              Choose a source or a unit, and Blitz turns it into an episode you
              can play here.
            </p>
          </div>
        ) : null}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {items.map((item) => (
            <article
              key={item.id}
              className="flex min-w-0 flex-col justify-between gap-4 rounded-2xl border bg-card p-4 sm:p-5"
            >
              <div className="space-y-3">
                <div className="min-w-0">
                  <h3 className="line-clamp-3 font-heading text-lg font-medium break-words">
                    {item.title}
                  </h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {item.kind === "audiobook" ? "Audiobook" : "Podcast"}
                    {item.durationMinutes
                      ? ` · ${Math.round(item.durationMinutes)} min`
                      : ""}
                    {formatCreatedAt(item.createdAt)
                      ? ` · ${formatCreatedAt(item.createdAt)}`
                      : ""}
                  </p>
                </div>
                <span className="text-sm text-muted-foreground" role="status">
                  {generationLabel(item)}
                </span>
                {item.error ? (
                  <p
                    className="line-clamp-3 text-sm text-destructive"
                    role="alert"
                  >
                    {item.error}
                  </p>
                ) : null}
              </div>
              {retryError?.id === item.id ? (
                <p className="text-sm text-destructive" role="alert">
                  {retryError.message}
                </p>
              ) : null}
              {item.status === "completed" && item.audioUrl ? (
                <div className="flex flex-col gap-2">
                  <Button asChild variant="outline" className="min-h-10 w-full rounded-full px-4">
                    <Link
                      href={`/projects/${encodeURIComponent(projectId)}/listen/${encodeURIComponent(item.id)}`}
                    >
                      Listen
                    </Link>
                  </Button>
                  <div className="flex items-center justify-between gap-2">
                    <a
                      className="min-h-10 content-center px-1 text-sm font-medium text-brand underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
                      href={`${item.audioUrl}?download=1`}
                      download
                    >
                      Download audio
                    </a>
                    <Button
                      type="button"
                      variant="ghost"
                      className="min-h-10 rounded-full px-4 text-muted-foreground"
                      aria-label={`Delete ${item.title}`}
                      onClick={() => {
                        setDeleteError(null)
                        setDeleteTarget(item)
                      }}
                    >
                      Delete
                    </Button>
                  </div>
                </div>
              ) : null}
              {item.status === "failed" ? (
                <div className="flex items-center gap-2">
                  {/* Another recording in progress blocks a retry, as it blocks Create recording. */}
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-10 flex-1 rounded-full px-4"
                    disabled={retryingId !== null || hasActiveJobs}
                    onClick={() => void retryAudio(item)}
                  >
                    {retryingId === item.id ? "Starting…" : "Try again"}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="min-h-10 rounded-full px-4 text-muted-foreground"
                    aria-label={`Delete ${item.title}`}
                    disabled={retryingId === item.id}
                    onClick={() => {
                      setDeleteError(null)
                      setDeleteTarget(item)
                    }}
                  >
                    Delete
                  </Button>
                </div>
              ) : null}
            </article>
          ))}
        </div>
        {loadError ? (
          <div className="flex flex-wrap items-center gap-3" role="alert">
            <p className="text-sm text-destructive">{loadError}</p>
            <Button
              type="button"
              variant="outline"
              className="min-h-10 rounded-full px-4"
              onClick={() => {
                setLoading(true)
                void refresh()
                  .catch((cause: unknown) =>
                    setLoadError(
                      cause instanceof Error
                        ? cause.message
                        : "Audio could not be loaded."
                    )
                  )
                  .finally(() => setLoading(false))
              }}
            >
              Try again
            </Button>
          </div>
        ) : null}
      </section>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Create recording</DialogTitle>
          </DialogHeader>
          <Tabs defaultValue="audiobook" className="items-start">
            <TabsList className="w-full max-w-sm">
              <TabsTrigger value="audiobook" className="flex-1">
                Audiobook
              </TabsTrigger>
              <TabsTrigger value="podcast" className="flex-1">
                Podcast
              </TabsTrigger>
            </TabsList>
            <TabsContent value="audiobook" className="w-full">
              <div className="space-y-3">
                <div className="space-y-2">
                  <Label htmlFor="audiobook-source">Source</Label>
                  {readySources.length ? (
                    <Select
                      value={selectedSourceId}
                      onValueChange={setSourceId}
                    >
                      <SelectTrigger
                        id="audiobook-source"
                        className="min-h-10"
                      >
                        <SelectValue placeholder="Choose a source" />
                      </SelectTrigger>
                      <SelectContent>
                        {readySources.map((source) => (
                          <SelectItem key={source.id} value={source.id}>
                            {sourceDisplayName(source.filename)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Select disabled>
                      <SelectTrigger
                        id="audiobook-source"
                        className="min-h-10"
                      >
                        <SelectValue placeholder="Choose a source" />
                      </SelectTrigger>
                    </Select>
                  )}
                </div>
                <Button
                  className="min-h-10 w-full rounded-full px-4"
                  disabled={
                    submitting !== null || hasActiveJobs || !selectedSourceId
                  }
                  onClick={() => void createAudio("audiobook")}
                >
                  {submitting === "audiobook"
                    ? "Starting…"
                    : "Create audiobook"}
                </Button>
              </div>
            </TabsContent>
            <TabsContent value="podcast" className="w-full">
              <div className="space-y-3">
                {podcastUnits.length ? (
                  <div className="space-y-2">
                    <Label htmlFor="podcast-scope">Covers</Label>
                    <Select value={podcastScope} onValueChange={setPodcastScope}>
                      <SelectTrigger id="podcast-scope" className="min-h-10 w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={WHOLE_MODULE}>The whole project</SelectItem>
                        {podcastUnits.map((unit) => (
                          <SelectItem key={unit.id} value={unit.id}>
                            {unit.title}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : null}
                <div className="space-y-2">
                  <Label htmlFor="podcast-length">Episode length</Label>
                  <Select
                    value={String(durationMinutes)}
                    onValueChange={(value) =>
                      setDurationMinutes(
                        Number(value) as (typeof DURATIONS)[number]
                      )
                    }
                  >
                    <SelectTrigger
                      id="podcast-length"
                      className="min-h-10"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {DURATIONS.map((duration) => (
                        <SelectItem key={duration} value={String(duration)}>
                          {duration} minutes
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="podcast-focus">
                    Focus
                    <span className="font-normal text-muted-foreground">
                      (optional)
                    </span>
                  </Label>
                  <Textarea
                    id="podcast-focus"
                    value={focus}
                    onChange={(event) => setFocus(event.target.value)}
                    maxLength={500}
                    placeholder="What should the hosts focus on?"
                    className="min-h-20"
                  />
                </div>
                <Button
                  className="min-h-10 w-full rounded-full px-4"
                  disabled={
                    submitting !== null || hasActiveJobs || !readySources.length
                  }
                  onClick={() => void createAudio("podcast")}
                >
                  {submitting === "podcast" ? "Starting…" : "Create podcast"}
                </Button>
              </div>
            </TabsContent>
          </Tabs>
          {!readySources.length ? (
            <p className="text-sm text-muted-foreground">
              Add a ready source in the{" "}
              <Link
                className="font-medium text-brand underline-offset-4 hover:underline"
                href={`/projects/${encodeURIComponent(projectId)}`}
              >
                project overview
              </Link>{" "}
              to create a recording.
            </p>
          ) : null}
          {hasActiveJobs ? (
            <p className="text-sm text-muted-foreground" role="status">
              Finish the current recording before starting another.
            </p>
          ) : null}
          {createError ? (
            <p role="alert" className="text-sm text-destructive">
              {createError}
            </p>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !deleting) setDeleteTarget(null)
        }}
      >
        <DialogContent
          aria-describedby="delete-recording-description"
          showCloseButton={!deleting}
        >
          <DialogHeader>
            <DialogTitle>Delete recording?</DialogTitle>
            <DialogDescription id="delete-recording-description">
              {deleteTarget?.status === "completed"
                ? `This permanently deletes “${deleteTarget.title}” and its audio file. This cannot be undone.`
                : `This permanently deletes “${deleteTarget?.title ?? "this recording"}”. This cannot be undone.`}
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
              onClick={() => setDeleteTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              className="min-h-11 rounded-full px-5"
              disabled={deleting}
              onClick={() => void confirmDelete()}
            >
              {deleting ? "Deleting…" : "Delete recording"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContainer>
  )
}
