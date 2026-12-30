"use client"

/**
 * The recordings made from a project or from one unit: a list with the one
 * Create recording action, used by the project's Listen tab and by a unit's.
 * A podcast opens as soon as there is enough to start on. A failed recording can
 * be tried again, and any recording that is not still being made can be
 * shared, downloaded or deleted from its menu. One that came in a `.blitz` file
 * is only a script until its audio is made here.
 */

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useQuery } from "convex/react"

import { EmptyNote, PageContainer, PageList, PageRow, SectionHeading } from "@/components/page-container"
import { useAskBlitz } from "@/components/projects/ask-blitz-pane"
import { ProjectPage, projectHref } from "@/components/projects/project-page"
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
import { TabPanels, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import {
  DeleteIcon,
  DownloadIcon,
  LoadingIcon,
  MoreIcon,
  PlayIcon,
  PlusIcon,
  ShareIcon,
} from "@/components/ui/icon"
import { useSpeech } from "@/components/voice/speech-setup"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { listeningProgressKey } from "@/lib/client/listening-progress"
import { openShare } from "@/lib/client/share"
import { madePercent, type ProjectAudioItem } from "@/lib/project-audio-types"
import { sourceDisplayName } from "@/lib/source-display"

/** Select value for a podcast covering the whole project. */
const WHOLE_PROJECT = "project"

/** Episode lengths offered for a podcast, in minutes. */
const DURATIONS = [15, 30, 60, 90] as const

/** Recording states that are still being worked on. */
const ACTIVE_STATES: readonly ProjectAudioItem["status"][] = ["queued", "generating"]

/** Names the step a recording is on while it is being made. */
function generationLabel(item: ProjectAudioItem): string {
  if (item.audioUrl) return `Ready to play, ${madePercent(item)}% made`
  if (item.status === "queued") return "Waiting to start"
  if (item.stage === "preparing") return "Preparing source"
  if (item.stage === "adapting") return "Preparing narration"
  if (item.stage === "writing") return "Writing script"
  if (item.stage === "finishing") return "Finishing audio"
  if (item.stage === "recording" && item.totalChunks && item.completedChunks !== undefined)
    return `Recording, ${Math.round((item.completedChunks / item.totalChunks) * 100)}%`
  return item.stage === "recording" ? "Recording" : "Creating"
}

/** Renders the project's Listen tab. */
export function ProjectListen({ projectId }: { projectId: string }) {
  const ask = useAskBlitz()
  const project = useQuery(api.projects.getProject, { projectId: projectId as Id<"projects"> })
  return (
    <ProjectPage projectId={projectId} tab="listen" ask={ask}>
      <PageContainer>
        <h1 className="sr-only">Listen</h1>
        {/* An unknown project says so in the frame, so its recordings are never asked for. */}
        {project ? <Recordings projectId={projectId} /> : null}
      </PageContainer>
    </ProjectPage>
  )
}

/** Props for a list of recordings. */
type RecordingsProps = {
  projectId: string
  /** Lists only this unit's recordings, and makes new ones from its material. */
  unitId?: string
}

/** Loads recordings, starts new ones, and links each finished one to its player. */
export function Recordings({ projectId, unitId }: RecordingsProps) {
  const speech = useSpeech()
  const [items, setItems] = useState<ProjectAudioItem[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [createError, setCreateError] = useState<string | null>(null)
  const [sourceId, setSourceId] = useState("")
  const [durationMinutes, setDurationMinutes] = useState<(typeof DURATIONS)[number]>(15)
  const [focus, setFocus] = useState("")
  const [podcastScope, setPodcastScope] = useState(unitId ?? WHOLE_PROJECT)
  const unitData = useQuery(api.units.listForProject, { projectId: projectId as Id<"projects"> })
  const units = unitData?.units ?? []
  // Only units with readable material can be covered by a podcast.
  const podcastUnits = units.filter((unit) => unit.sources.some((source) => source.hasText))
  const unitSources = units.find((unit) => unit.id === unitId)?.sources ?? []
  // A file shared with several units is offered once.
  const readySources = [
    ...new Map(
      (unitId
        ? unitSources
        : [
            ...units.flatMap((unit) => unit.sources),
            ...(unitData?.unsortedSources ?? []),
            ...(unitData?.referenceSources ?? []),
          ]
      )
        .filter((source) => source.status === "ready" && source.hasText)
        .map((source) => [String(source.id), source])
    ).values(),
  ]
  const [createOpen, setCreateOpen] = useState(false)
  const [submitting, setSubmitting] = useState<"audiobook" | "podcast" | null>(null)
  /** The failed recording whose Try again request is in flight. */
  const [retryingId, setRetryingId] = useState<string | null>(null)
  /** A Try again failure, shown on the row it belongs to. */
  const [retryError, setRetryError] = useState<{ id: string; message: string } | null>(null)
  /** The recording awaiting delete confirmation; null keeps the dialog closed. */
  const [deleteTarget, setDeleteTarget] = useState<ProjectAudioItem | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  /** Recordings deleted in this visit; IDs are never reused, so they stay hidden. */
  const deletedIds = useRef(new Set<string>())
  const selectedSourceId = sourceId || String(readySources[0]?.id ?? "")
  const apiUrl = `/api/projects/${encodeURIComponent(projectId)}/audio`

  /**
   * Fetches the current audio list and keeps generation status current. A
   * list fetched before a delete finished can still name the deleted
   * recording, so recordings deleted in this visit are left out.
   */
  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      const response = await fetch(apiUrl, { signal, cache: "no-store" })
      const payload = (await response.json()) as { items?: ProjectAudioItem[]; error?: string }
      if (!response.ok) throw new Error(payload.error || "Recordings could not be loaded.")
      setItems((payload.items ?? []).filter((item) => !deletedIds.current.has(item.id)))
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
            setLoadError(cause instanceof Error ? cause.message : "Recordings could not be loaded.")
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

  const hasActiveJobs = items.some((item) => ACTIVE_STATES.includes(item.status))
  useEffect(() => {
    if (!hasActiveJobs) return
    const timer = window.setInterval(() => {
      void refresh().catch((cause: unknown) =>
        setLoadError(cause instanceof Error ? cause.message : "Recordings could not be refreshed.")
      )
    }, 5000)
    return () => window.clearInterval(timer)
  }, [hasActiveJobs, refresh])

  /** Submits a recording request and adds it to the list. */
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
                ...(podcastScope !== WHOLE_PROJECT ? { unitId: podcastScope } : {}),
              }),
        }),
      })
      const payload = (await response.json()) as { item?: ProjectAudioItem; error?: string }
      if (!response.ok || !payload.item)
        throw new Error(payload.error || "The recording could not be created.")
      const created = payload.item
      setItems((current) => [created, ...current.filter((item) => item.id !== created.id)])
      if (kind === "podcast") setFocus("")
      setCreateOpen(false)
    } catch (cause) {
      setCreateError(cause instanceof Error ? cause.message : "The recording could not be created.")
    } finally {
      setSubmitting(null)
    }
  }

  /**
   * Starts a failed recording again with its original choices, or makes the audio
   * of one that came as a script, and swaps the
   * queued copy into the list, which then polls its progress. A refusal (such
   * as another recording still running) stays on that recording's row.
   */
  async function retryAudio(item: ProjectAudioItem): Promise<void> {
    setRetryingId(item.id)
    setRetryError(null)
    try {
      const response = await fetch(`${apiUrl}/${encodeURIComponent(item.id)}/retry`, { method: "POST" })
      const payload = (await response.json()) as { item?: ProjectAudioItem; error?: string }
      if (!response.ok || !payload.item)
        throw new Error(payload.error || "The recording could not start again.")
      const restarted = payload.item
      setItems((current) => current.map((entry) => (entry.id === restarted.id ? restarted : entry)))
    } catch (cause) {
      setRetryError({
        id: item.id,
        message: cause instanceof Error ? cause.message : "The recording could not start again.",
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
      const response = await fetch(`${apiUrl}/${encodeURIComponent(target.id)}`, { method: "DELETE" })
      if (!response.ok && response.status !== 404) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string }
        throw new Error(payload.error || "The recording could not be deleted. Try again.")
      }
      deletedIds.current.add(target.id)
      setItems((current) => current.filter((entry) => entry.id !== target.id))
      try {
        window.localStorage.removeItem(listeningProgressKey(projectId, target.id, target.retries))
      } catch {
        // Storage can be unavailable; a stale position for a deleted recording is harmless.
      }
      setDeleteTarget(null)
    } catch (cause) {
      setDeleteError(
        cause instanceof Error ? cause.message : "The recording could not be deleted. Try again."
      )
    } finally {
      setDeleting(false)
    }
  }

  const sourceIds = new Set(unitSources.map((source) => String(source.id)))
  const shown = unitId
    ? items.filter((item) => item.unitId === unitId || (item.sourceId && sourceIds.has(item.sourceId)))
    : items

  return (
    <section aria-labelledby="recordings-heading">
      <SectionHeading
        id="recordings-heading"
        first
        actions={
          speech.speak ? (
            <Button
              type="button"
              variant="brand"
              size="pill"
              onClick={() =>
                speech.whenReady(() => {
                  setCreateError(null)
                  setCreateOpen(true)
                })
              }
            >
              <PlusIcon aria-hidden="true" /> Create recording
            </Button>
          ) : null
        }
      >
        Recordings
      </SectionHeading>

      {loading ? (
        <div role="status" aria-label="Loading recordings">
          <Skeleton className="h-16 w-full rounded-xl" />
        </div>
      ) : null}
      {!loading && !shown.length && !loadError ? (
        <EmptyNote>
          {!speech.speak
            ? "Recordings can't be made on this computer yet."
            : unitId
            ? "No recordings of this unit yet. A podcast talks through the whole unit, and an audiobook reads one file."
            : "No recordings yet. A podcast talks through a unit or the project, and an audiobook reads one file."}
        </EmptyNote>
      ) : null}
      {shown.length ? (
        <PageList aria-labelledby="recordings-heading">
          {shown.map((item) => {
            const active = ACTIVE_STATES.includes(item.status)
            // A podcast that is being made, or that stopped part-way, plays as far as it got.
            const playable = Boolean(item.audioUrl)
            const minutes = item.madeSeconds === undefined ? item.durationMinutes : item.madeSeconds / 60
            const failure = retryError?.id === item.id ? retryError.message : item.error
            return (
              <PageRow
                key={item.id}
                className={playable ? "relative transition-colors hover:bg-muted/40" : undefined}
                lead={
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-muted">
                    {active && !playable ? (
                      <LoadingIcon
                        aria-hidden="true"
                        className="size-5 animate-spin text-brand motion-reduce:animate-none"
                      />
                    ) : (
                      <PlayIcon aria-hidden="true" className="size-5" />
                    )}
                  </span>
                }
                title={
                  playable ? (
                    <Link
                      href={`${projectHref(projectId, "listen")}/${encodeURIComponent(item.id)}`}
                      className="after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring"
                    >
                      {item.title}
                    </Link>
                  ) : (
                    item.title
                  )
                }
                detail={
                  <span className="flex flex-wrap gap-x-3.5" role={active ? "status" : undefined}>
                    <span>
                      {item.status === "script"
                        ? "Audio not made yet"
                        : item.kind === "audiobook"
                          ? "Audiobook"
                          : "Podcast"}
                    </span>
                    {item.status === "script" ? null : active ? (
                      <span>{generationLabel(item)}</span>
                    ) : minutes ? (
                      <span>{Math.max(1, Math.round(minutes))} min</span>
                    ) : null}
                  </span>
                }
                actions={
                  <>
                    {(item.status === "failed" || item.status === "script") && speech.speak ? (
                      // Another recording in progress blocks this, as it blocks Create recording.
                      <Button
                        type="button"
                        variant="secondary"
                        size="pill-sm"
                        // Above the title's link, which covers the row when part of it can be played.
                        className="relative z-10"
                        disabled={retryingId !== null || hasActiveJobs}
                        onClick={() => speech.whenReady(() => void retryAudio(item))}
                      >
                        {retryingId === item.id ? "Starting…" : item.status === "script" ? "Make audio" : "Try again"}
                      </Button>
                    ) : null}
                    {active ? null : (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-pill"
                            className="relative z-10 text-muted-foreground"
                            aria-label={`Actions for ${item.title}`}
                          >
                            <MoreIcon aria-hidden="true" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuGroup>
                            {item.status === "completed" && playable ? (
                              <DropdownMenuItem asChild>
                                <a href={`${item.audioUrl}?download=1`} download>
                                  <DownloadIcon aria-hidden="true" />
                                  Download audio
                                </a>
                              </DropdownMenuItem>
                            ) : null}
                            {item.status === "completed" || item.status === "script" ? (
                              <DropdownMenuItem
                                onSelect={() => openShare({ kind: "recording", projectId, id: item.id, title: item.title })}
                              >
                                <ShareIcon aria-hidden="true" />
                                Share recording
                              </DropdownMenuItem>
                            ) : null}
                          </DropdownMenuGroup>
                          <DropdownMenuGroup>
                            <DropdownMenuItem
                              variant="destructive"
                              disabled={retryingId === item.id}
                              onSelect={() => {
                                setDeleteError(null)
                                setDeleteTarget(item)
                              }}
                            >
                              <DeleteIcon aria-hidden="true" />
                              Delete recording
                            </DropdownMenuItem>
                          </DropdownMenuGroup>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </>
                }
              >
                {failure ? (
                  <p className="mt-1 line-clamp-3 text-[15px] text-destructive" role="alert">
                    {failure}
                  </p>
                ) : null}
              </PageRow>
            )
          })}
        </PageList>
      ) : null}
      {loadError ? (
        <div className="flex flex-wrap items-center gap-3 py-4" role="alert">
          <p className="text-base text-destructive">{loadError}</p>
          <Button
            type="button"
            variant="secondary"
            size="pill-sm"
            onClick={() => {
              setLoading(true)
              void refresh()
                .catch((cause: unknown) =>
                  setLoadError(cause instanceof Error ? cause.message : "Recordings could not be loaded.")
                )
                .finally(() => setLoading(false))
            }}
          >
            Try again
          </Button>
        </div>
      ) : null}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create recording</DialogTitle>
          </DialogHeader>
          <Tabs defaultValue="podcast" className="items-start">
            <TabsList className="h-11 w-full rounded-full">
              <TabsTrigger value="podcast" className="h-9 flex-1 rounded-full text-[15px]">
                Podcast
              </TabsTrigger>
              <TabsTrigger value="audiobook" className="h-9 flex-1 rounded-full text-[15px]">
                Audiobook
              </TabsTrigger>
            </TabsList>
            <TabPanels>
              <TabsContent value="podcast" className="mt-4 w-full space-y-4">
                <p className="text-muted-foreground">Two hosts talk through the material.</p>
                {podcastUnits.length && !unitId ? (
                  <div className="space-y-2">
                    <Label htmlFor="podcast-scope">Covers</Label>
                    <Select value={podcastScope} onValueChange={setPodcastScope}>
                      <SelectTrigger id="podcast-scope" className="min-h-11 w-full text-[15px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={WHOLE_PROJECT}>The whole project</SelectItem>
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
                  <Label htmlFor="podcast-length">Length</Label>
                  <Select
                    value={String(durationMinutes)}
                    onValueChange={(value) =>
                      setDurationMinutes(Number(value) as (typeof DURATIONS)[number])
                    }
                  >
                    <SelectTrigger id="podcast-length" className="min-h-11 w-full text-[15px]">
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
                    Focus <span className="font-normal text-muted-foreground">(optional)</span>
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
                  type="button"
                  variant="brand"
                  size="pill"
                  className="w-full"
                  disabled={submitting !== null || hasActiveJobs || !readySources.length}
                  onClick={() => void createAudio("podcast")}
                >
                  {submitting === "podcast" ? "Starting…" : "Create podcast"}
                </Button>
              </TabsContent>
              <TabsContent value="audiobook" className="mt-4 w-full space-y-4">
                <p className="text-muted-foreground">One voice reads a file from start to finish.</p>
                <div className="space-y-2">
                  <Label htmlFor="audiobook-source">Source</Label>
                  <Select
                    value={selectedSourceId}
                    onValueChange={setSourceId}
                    disabled={!readySources.length}
                  >
                    <SelectTrigger id="audiobook-source" className="min-h-11 w-full text-[15px]">
                      <SelectValue placeholder="Choose a source" />
                    </SelectTrigger>
                    <SelectContent>
                      {readySources.map((source) => (
                        <SelectItem key={source.id} value={String(source.id)}>
                          {sourceDisplayName(source.filename)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button
                  type="button"
                  variant="brand"
                  size="pill"
                  className="w-full"
                  disabled={submitting !== null || hasActiveJobs || !selectedSourceId}
                  onClick={() => void createAudio("audiobook")}
                >
                  {submitting === "audiobook" ? "Starting…" : "Create audiobook"}
                </Button>
              </TabsContent>
            </TabPanels>
          </Tabs>
          {unitData && !readySources.length ? (
            <p className="text-muted-foreground">
              Add material in{" "}
              <Link
                className="font-medium text-brand underline-offset-4 hover:underline"
                href={projectHref(projectId, "sources")}
              >
                Sources
              </Link>{" "}
              to create a recording.
            </p>
          ) : null}
          {hasActiveJobs ? (
            <p className="text-muted-foreground" role="status">
              You can create another when the current recording is finished.
            </p>
          ) : null}
          {createError ? (
            <p role="alert" className="text-destructive">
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
        <DialogContent aria-describedby="delete-recording-description" showCloseButton={!deleting}>
          <DialogHeader>
            <DialogTitle>Delete recording?</DialogTitle>
            <DialogDescription id="delete-recording-description">
              {deleteTarget?.status === "completed"
                ? `This permanently deletes “${deleteTarget.title}” and its audio file. This cannot be undone.`
                : `This permanently deletes “${deleteTarget?.title ?? "this recording"}”. This cannot be undone.`}
            </DialogDescription>
          </DialogHeader>
          {deleteError ? (
            <p role="alert" className="text-destructive">
              {deleteError}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleting}
              onClick={() => void confirmDelete()}
            >
              {deleting ? "Deleting…" : "Delete recording"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
