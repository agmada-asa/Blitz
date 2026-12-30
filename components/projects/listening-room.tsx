"use client"

/**
 * Plays a project recording beside its timed transcript. The line being spoken
 * is highlighted, clicking a line plays from there, and Ask Blitz opens a chat
 * about that line, or about the lines ticked, in the side pane. `?at=<seconds>`
 * opens it at a line found in search.
 *
 * A podcast opens here while it is still being made. The room asks for the rest
 * as it goes, playback carries on into it, and the audio file can be asked for
 * early, to download by itself once the last part is in.
 */

import { SubtitleIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { BlitzLogo } from "@/components/blitz-logo"
import { EmptyPage, PageContainer } from "@/components/page-container"
import { AskBlitzButton, PageHeader } from "@/components/page-header"
import { AskBlitzLayout, useAskBlitz, type AskSubject } from "@/components/projects/ask-blitz-pane"
import { projectHref } from "@/components/projects/project-page"
import { AudioPlayer, releaseAfterPointer } from "@/components/ui/audio-player"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSwitchItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { DownloadIcon, MoreIcon } from "@/components/ui/icon"
import { Skeleton } from "@/components/ui/skeleton"
import type { Id } from "@/convex/_generated/dataModel"
import { useArrival } from "@/hooks/use-arrival"
import {
  madePercent,
  type ProjectAudioItem,
  type ProjectAudioSegment,
  type ProjectAudioTranscript,
} from "@/lib/project-audio-types"
import { localStore } from "@/lib/client/browser-storage"
import { bindListeningProgress, listeningProgressKey } from "@/lib/client/listening-progress"
import { RecordingPlayback, type RecordingCopy } from "@/lib/client/recording-playback"
import { formatPlaybackTime as formatTime } from "@/lib/playback-time"
import { cn } from "@/lib/utils"

/** The part of the address that says where a search result is, in seconds. */
const ARRIVES_AT = ["at"] as const

/** Most lines one question can be about. */
const MAX_ASKED_LINES = 12

/** How often to ask for more of a podcast that is being made, in milliseconds. */
const REFRESH_MS = 5000

/** How often to ask when playback has caught up and is waiting for it. */
const REFRESH_WAITING_MS = 1500

/** Props identify one local recording inside its owning project. */
type ListeningRoomProps = { projectId: string; audioId: string }

/** A recording and its transcript, which for an unfinished podcast stop at the same place. */
type LoadedRecording = { item: ProjectAudioItem; transcript: ProjectAudioTranscript }

/** Whether more of the recording is on its way. */
function isBeingMade(item: ProjectAudioItem): boolean {
  return item.status === "queued" || item.status === "generating"
}

/** Describes what can be played of a recording now. */
function playableCopy({ item, transcript }: LoadedRecording, baseUrl: string): RecordingCopy {
  return {
    url: item.audioUrl || `${baseUrl}/file`,
    seconds: transcript.durationSeconds,
    final: !isBeingMade(item),
  }
}

/** Finds the passage containing the player's current position. */
function passageAtTime(segments: ProjectAudioSegment[], seconds: number): number {
  let left = 0
  let right = segments.length - 1
  while (left <= right) {
    const middle = Math.floor((left + right) / 2)
    if (seconds < segments[middle].startSeconds) right = middle - 1
    else if (seconds >= segments[middle].endSeconds) left = middle + 1
    else return middle
  }
  return Math.max(0, Math.min(left, segments.length - 1))
}

/** Names the speaker only when the recording uses distinct podcast hosts. */
function speakerLabel(segment: ProjectAudioSegment): string {
  if (segment.speaker === "host1") return "Host 1"
  if (segment.speaker === "host2") return "Host 2"
  return "Narrator"
}

/** Fetches the transcript, follows playback, and asks about chosen lines. */
export function ListeningRoom({ projectId, audioId }: ListeningRoomProps) {
  const [recording, setRecording] = useState<LoadedRecording | null>(null)
  /**
   * The copy the player opened with, and where its position is saved. Later copies are given to
   * the playback, not to the element.
   */
  const [opened, setOpened] = useState<{ copy: RecordingCopy; progressKey: string } | null>(null)
  /** Whether playback has caught up with a podcast that is still being made. */
  const [held, setHeld] = useState(false)
  /** Whether the listener asked for the audio file before it was finished. */
  const [downloadWhenDone, setDownloadWhenDone] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [currentTime, setCurrentTime] = useState(0)
  const [followAlong, setFollowAlong] = useState(true)
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(() => new Set())
  const ask = useAskBlitz()
  const arrival = useArrival(ARRIVES_AT)
  const audioRef = useRef<HTMLAudioElement>(null)
  const playbackRef = useRef<RecordingPlayback>(null)
  const transcriptRef = useRef<HTMLDivElement>(null)
  const passageRefs = useRef<Array<HTMLDivElement | null>>([])
  const baseUrl = `/api/projects/${encodeURIComponent(projectId)}/audio/${encodeURIComponent(audioId)}`

  /** Fetches the server-validated transcript, with as much of it as there is now. */
  const fetchRecording = useCallback(
    async (signal?: AbortSignal): Promise<LoadedRecording> => {
      const response = await fetch(`${baseUrl}/transcript`, { signal, cache: "no-store" })
      const payload = (await response.json()) as Partial<LoadedRecording> & { error?: string }
      if (!response.ok || !payload.item || !payload.transcript)
        throw new Error(payload.error || "This recording could not be loaded.")
      return { item: payload.item, transcript: payload.transcript }
    },
    [baseUrl]
  )

  /** Opens the recording, and supports a retry after failure. */
  const loadRecording = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true)
      setError(null)
      try {
        const loaded = await fetchRecording(signal)
        if (signal?.aborted) return
        setHeld(false)
        setSelectedIndices(new Set())
        setRecording(loaded)
        setOpened({
          copy: playableCopy(loaded, baseUrl),
          progressKey: listeningProgressKey(projectId, audioId, loaded.item.retries),
        })
      } catch (cause) {
        if (!signal?.aborted)
          setError(cause instanceof Error ? cause.message : "This recording could not be loaded.")
      } finally {
        if (!signal?.aborted) setLoading(false)
      }
    },
    [audioId, baseUrl, fetchRecording, projectId]
  )

  useEffect(() => {
    const controller = new AbortController()
    const frame = window.requestAnimationFrame(() => {
      void loadRecording(controller.signal)
    })
    return () => {
      window.cancelAnimationFrame(frame)
      controller.abort()
    }
  }, [loadRecording])

  const segments = recording?.transcript.segments ?? []
  const making = recording !== null && isBeingMade(recording.item)

  useEffect(() => {
    if (!making || !opened) return
    const controller = new AbortController()
    let timer: number | undefined
    /** Asks for what has been made since, then again after a pause. A failed request is just tried again. */
    const refresh = async (): Promise<void> => {
      try {
        const latest = await fetchRecording(controller.signal)
        if (controller.signal.aborted) return
        // It failed and was made again while this page was asleep, so this is a different episode.
        if (listeningProgressKey(projectId, audioId, latest.item.retries) !== opened.progressKey)
          return void loadRecording()
        // Straight to the playback, which may be waiting in a tab too far back to render.
        playbackRef.current?.update(playableCopy(latest, baseUrl))
        setRecording(latest)
      } catch {
        // What is already here can still be played.
      }
      if (!controller.signal.aborted) timer = window.setTimeout(refresh, held ? REFRESH_WAITING_MS : REFRESH_MS)
    }
    timer = window.setTimeout(refresh, held ? 0 : REFRESH_MS)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [audioId, baseUrl, fetchRecording, held, loadRecording, making, opened, projectId])

  useEffect(() => {
    if (!downloadWhenDone || recording?.item.status !== "completed") return
    const link = document.createElement("a")
    link.href = `${baseUrl}/file?download=1`
    link.download = ""
    link.click()
    const frame = window.requestAnimationFrame(() => setDownloadWhenDone(false))
    return () => window.cancelAnimationFrame(frame)
  }, [baseUrl, downloadWhenDone, recording?.item.status])

  useEffect(() => {
    const audio = audioRef.current
    if (!opened || !audio) return
    const playback = new RecordingPlayback(audio, opened.copy, setHeld)
    playbackRef.current = playback
    /** Reopens a recording whose audio stopped loading because it was made again somewhere else. */
    const reopenIfRemade = async (): Promise<void> => {
      const latest = await fetchRecording().catch(() => null)
      if (
        latest &&
        audioRef.current === audio &&
        listeningProgressKey(projectId, audioId, latest.item.retries) !== opened.progressKey
      )
        void loadRecording()
    }
    audio.addEventListener("error", reopenIfRemade)

    const progress = bindListeningProgress({
      audio,
      storage: localStore,
      key: opened.progressKey,
      onPosition: setCurrentTime,
      playback,
    })
    /** Saves the playback time when the browser hides the page. */
    const flushWhenHidden = (): void => {
      if (document.visibilityState === "hidden") progress.flush()
    }
    window.addEventListener("pagehide", progress.flush)
    document.addEventListener("visibilitychange", flushWhenHidden)
    return () => {
      window.removeEventListener("pagehide", progress.flush)
      document.removeEventListener("visibilitychange", flushWhenHidden)
      progress.dispose()
      playback.dispose()
      playbackRef.current = null
      audio.removeEventListener("error", reopenIfRemade)
    }
  }, [audioId, fetchRecording, loadRecording, opened, projectId])

  // Goes to a line found in search, which comes before the place that was saved. After the effect
  // above, since that is what makes the playback.
  const { count: arrivals } = arrival
  const linkedSeconds = Number(arrival.place.at)
  useEffect(() => {
    const playback = playbackRef.current
    if (!arrivals || !opened || !playback || !Number.isFinite(linkedSeconds) || linkedSeconds < 0) return
    playback.seek(linkedSeconds)
    // Its length may not be known yet, when nothing would report having moved.
    const frame = window.requestAnimationFrame(() => setCurrentTime(linkedSeconds))
    return () => window.cancelAnimationFrame(frame)
  }, [arrivals, linkedSeconds, opened])

  const activeIndex = segments.length ? passageAtTime(segments, currentTime) : -1
  const selection = useMemo(
    () => [...selectedIndices].sort((left, right) => left - right),
    [selectedIndices]
  )

  useEffect(() => {
    if (!followAlong || activeIndex < 0) return
    const container = transcriptRef.current
    const passage = passageRefs.current[activeIndex]
    if (!container || !passage) return
    container.scrollTo({
      top: passage.offsetTop - container.clientHeight / 2 + passage.clientHeight / 2,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    })
  }, [activeIndex, followAlong])

  /** Starts playback from the selected measured passage. */
  function seekTo(index: number): void {
    const playback = playbackRef.current
    if (!playback || !segments[index]) return
    playback.seek(segments[index].startSeconds)
    setCurrentTime(segments[index].startSeconds)
    playback.play()
  }

  /** Adds or removes one passage without changing playback. */
  function togglePassage(index: number, checked: boolean): void {
    setSelectedIndices((current) => {
      const next = new Set(current)
      if (checked) next.add(index)
      else next.delete(index)
      return next
    })
  }

  /** Describes up to twelve lines of the transcript as something to ask about. */
  function subjectFor(indices: number[]): AskSubject | undefined {
    const ordered = [...new Set(indices)].sort((left, right) => left - right)
    if (!recording || !ordered.length || ordered.length > MAX_ASKED_LINES) return undefined
    const chosen = ordered.map((index) => segments[index])
    if (chosen.some((segment) => !segment)) return undefined
    const key = `passage:${audioId}:${ordered.join(",")}`
    const range = (segment: ProjectAudioSegment) =>
      `${formatTime(segment.startSeconds)}–${formatTime(segment.endSeconds)}`
    return {
      key,
      passage: {
        id: key,
        projectId: projectId as Id<"projects">,
        title: `${recording.item.title} · ${chosen.map(range).join(", ")}`,
        text: chosen
          .map((segment) => `[${range(segment)}] ${speakerLabel(segment)}: ${segment.text}`)
          .join("\n\n"),
      },
    }
  }

  /** Asks about the ticked lines, or the line being spoken, and pauses playback. */
  function askAboutLines(trigger: HTMLElement): void {
    const subject = subjectFor(selection.length ? selection : [activeIndex])
    if (!subject) return
    playbackRef.current?.pause()
    ask.ask(subject, trigger)
  }

  const back = { href: projectHref(projectId, "listen"), label: "Listen" }

  if (loading)
    return (
      <>
        <PageHeader back={back} title="Recording" />
        <PageContainer width="narrow" aria-busy="true" aria-label="Loading recording">
          <Skeleton className="h-96 w-full rounded-2xl" />
        </PageContainer>
      </>
    )

  if (!recording || !opened || error)
    return (
      <>
        <PageHeader back={back} title="Recording" />
        <main>
          <EmptyPage title="This recording can't be played" detail={error || "It may have been deleted."}>
            <Button type="button" variant="secondary" size="pill" onClick={() => void loadRecording()}>
              Try again
            </Button>
          </EmptyPage>
        </main>
      </>
    )

  const ready = recording.transcript.durationSeconds
  // Until it is finished, the length is the one asked for, unless it has already run over that.
  const length = making ? Math.max((recording.item.durationMinutes ?? 0) * 60, ready) : ready

  return (
    <AskBlitzLayout
      ask={ask}
      fill
      header={
        <PageHeader
          back={back}
          title={recording.item.title}
          titleAsHeading
          progress={[
            {
              key: "played",
              fill: length ? currentTime / length : 0,
              // The rest is still being made.
              there: length ? ready / length : 0,
            },
          ]}
          actions={
            <>
              <AskBlitzButton
                open={ask.open !== null}
                onClick={(trigger) => (ask.open ? ask.close() : askAboutLines(trigger))}
              />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-pill"
                    className="text-muted-foreground"
                    aria-label="Recording options"
                  >
                    <MoreIcon aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-66">
                  <DropdownMenuSwitchItem checked={followAlong} onCheckedChange={setFollowAlong}>
                    <HugeiconsIcon icon={SubtitleIcon} aria-hidden="true" />
                    Follow along
                  </DropdownMenuSwitchItem>
                  {making ? (
                    <DropdownMenuSwitchItem checked={downloadWhenDone} onCheckedChange={setDownloadWhenDone}>
                      <DownloadIcon aria-hidden="true" />
                      Download when finished
                    </DropdownMenuSwitchItem>
                  ) : recording.item.status === "completed" ? (
                    <DropdownMenuItem asChild>
                      <a href={`${baseUrl}/file?download=1`} download>
                        <DownloadIcon aria-hidden="true" />
                        Download audio
                      </a>
                    </DropdownMenuItem>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          }
        />
      }
    >
      <main className="flex h-full min-h-0 flex-col">
        <div ref={transcriptRef} className="relative min-h-0 flex-1 overflow-y-auto nav-sidebar:under-header">
          <section aria-label="Transcript" className="mx-auto max-w-[720px] px-3 py-5 md:px-5 md:py-9">
            {segments.map((segment, index) => {
              const active = index === activeIndex
              const selected = selectedIndices.has(index)
              return (
                <div
                  key={segment.index}
                  ref={(element) => {
                    passageRefs.current[index] = element
                  }}
                  className={cn(
                    "group flex items-start gap-1 rounded-xl px-2 transition-colors hover:bg-muted/50 md:px-3",
                    active && "bg-brand/14 hover:bg-brand/14"
                  )}
                >
                  <button
                    type="button"
                    className="min-w-0 flex-1 rounded-lg py-3 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    aria-current={active ? "true" : undefined}
                    onClick={(event) => {
                      seekTo(index)
                      releaseAfterPointer(event)
                    }}
                  >
                    <span className="flex gap-3 text-sm text-muted-foreground tabular-nums">
                      <span>{formatTime(segment.startSeconds)}</span>
                      {recording.item.kind === "podcast" ? <span>{speakerLabel(segment)}</span> : null}
                    </span>
                    <span
                      className={cn(
                        "mt-0.5 block text-[17px] leading-relaxed",
                        !active && "text-foreground/80"
                      )}
                    >
                      {segment.text}
                    </span>
                  </button>
                  {/* Ticking lines is for asking about several at once, so on a computer it waits for the pointer. A touch screen has none, whatever its size. */}
                  <label
                    className={cn(
                      "flex size-11 shrink-0 items-center justify-center",
                      selection.length === 0 &&
                        "md:[@media(hover:hover)]:opacity-0 md:[@media(hover:hover)]:group-focus-within:opacity-100 md:[@media(hover:hover)]:group-hover:opacity-100"
                    )}
                  >
                    <Checkbox
                      checked={selected}
                      onCheckedChange={(value) => togglePassage(index, value === true)}
                      aria-label={`Select the line at ${formatTime(segment.startSeconds)}`}
                    />
                  </label>
                </div>
              )
            })}
          </section>
        </div>
        <section
          aria-label="Audio player"
          className="shrink-0 border-t border-border bg-background px-3 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:px-5"
        >
          <div className="mx-auto flex max-w-[760px] flex-col gap-2">
            {selection.length ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="mr-auto text-[15px] text-muted-foreground">
                  {selection.length > MAX_ASKED_LINES
                    ? `Select up to ${MAX_ASKED_LINES} lines`
                    : `${selection.length} ${selection.length === 1 ? "line" : "lines"} selected`}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="pill-sm"
                  onClick={() => setSelectedIndices(new Set())}
                >
                  Clear
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="pill-sm"
                  disabled={selection.length > MAX_ASKED_LINES}
                  onClick={(event) => askAboutLines(event.currentTarget)}
                >
                  <BlitzLogo mono size={16} className="size-4 text-brand" /> Ask Blitz
                </Button>
              </div>
            ) : null}
            <AudioPlayer
              audioRef={audioRef}
              playbackRef={playbackRef}
              src={opened.copy.url}
              currentTime={currentTime}
              onTimeChange={setCurrentTime}
              length={length}
              made={making ? ready : undefined}
              held={held}
            />
            {held ? (
              <p role="status" className="text-center text-sm text-muted-foreground">
                Waiting for the next part to be made
              </p>
            ) : making ? (
              <p className="text-center text-sm text-muted-foreground tabular-nums">
                Still being made, {madePercent(recording.item)}% ready
              </p>
            ) : recording.item.status === "failed" ? (
              <p className="text-center text-sm text-destructive">
                Only the first {formatTime(ready)} was made. {recording.item.error}
              </p>
            ) : null}
          </div>
        </section>
      </main>
    </AskBlitzLayout>
  )
}
