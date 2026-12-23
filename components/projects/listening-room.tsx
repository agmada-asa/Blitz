"use client"

/**
 * Plays a project recording beside its timed transcript. The line being spoken
 * is highlighted, clicking a line plays from there, and Ask Blitz opens a chat
 * about that line, or about the lines ticked, in the side pane.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { BlitzLogo } from "@/components/blitz-logo"
import { EmptyPage, PageContainer } from "@/components/page-container"
import { AskBlitzButton, PageHeader } from "@/components/page-header"
import { AskBlitzLayout, useAskBlitz, type AskSubject } from "@/components/projects/ask-blitz-pane"
import { projectHref } from "@/components/projects/project-page"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSwitchItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import type { Id } from "@/convex/_generated/dataModel"
import type {
  ProjectAudioItem,
  ProjectAudioSegment,
  ProjectAudioTranscript,
} from "@/lib/project-audio-types"
import {
  bindListeningProgress,
  listeningProgressKey,
  type ListeningProgressStorage,
} from "@/lib/client/listening-progress"
import { cn } from "@/lib/utils"

/** Most lines one question can be about. */
const MAX_ASKED_LINES = 12

/** Props identify one completed local recording inside its owning project. */
type ListeningRoomProps = { projectId: string; audioId: string }

/** Formats a measured playback time as minutes or hours and minutes. */
function formatTime(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(whole / 3600)
  const minutes = Math.floor((whole % 3600) / 60)
  const remaining = whole % 60
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remaining).padStart(2, "0")}`
    : `${minutes}:${String(remaining).padStart(2, "0")}`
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

/** Fetches a completed transcript, follows playback, and asks about chosen lines. */
export function ListeningRoom({ projectId, audioId }: ListeningRoomProps) {
  const [recording, setRecording] = useState<{
    item: ProjectAudioItem
    transcript: ProjectAudioTranscript
  } | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [currentTime, setCurrentTime] = useState(0)
  const [followAlong, setFollowAlong] = useState(true)
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(() => new Set())
  const ask = useAskBlitz()
  const audioRef = useRef<HTMLAudioElement>(null)
  const transcriptRef = useRef<HTMLDivElement>(null)
  const passageRefs = useRef<Array<HTMLDivElement | null>>([])
  const baseUrl = `/api/projects/${encodeURIComponent(projectId)}/audio/${encodeURIComponent(audioId)}`

  /** Loads the server-validated transcript and supports a retry after failure. */
  const loadRecording = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true)
      setError(null)
      try {
        const response = await fetch(`${baseUrl}/transcript`, { signal, cache: "no-store" })
        const payload = (await response.json()) as {
          item?: ProjectAudioItem
          transcript?: ProjectAudioTranscript
          error?: string
        }
        if (!response.ok || !payload.item || !payload.transcript)
          throw new Error(payload.error || "This recording could not be loaded.")
        if (!signal?.aborted) setRecording({ item: payload.item, transcript: payload.transcript })
      } catch (cause) {
        if (!signal?.aborted)
          setError(cause instanceof Error ? cause.message : "This recording could not be loaded.")
      } finally {
        if (!signal?.aborted) setLoading(false)
      }
    },
    [baseUrl]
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

  useEffect(() => {
    const audio = audioRef.current
    if (!recording || !audio) return

    let storage: ListeningProgressStorage | null = null
    try {
      storage = window.localStorage
    } catch {
      // Playback remains available when the browser blocks local storage.
    }
    const progress = bindListeningProgress({
      audio,
      storage,
      key: listeningProgressKey(projectId, audioId),
      onPosition: setCurrentTime,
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
    }
  }, [audioId, projectId, recording])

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
    const audio = audioRef.current
    if (!audio || !segments[index]) return
    audio.currentTime = segments[index].startSeconds
    setCurrentTime(audio.currentTime)
    void audio.play().catch(() => {
      // Native controls remain available when the browser declines autoplay.
    })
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
    audioRef.current?.pause()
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

  if (!recording || error)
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

  const audioUrl = recording.item.audioUrl || `${baseUrl}/file`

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
              fill: recording.transcript.durationSeconds
                ? currentTime / recording.transcript.durationSeconds
                : 0,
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
                    className="text-xl leading-none text-muted-foreground"
                    aria-label="Recording options"
                  >
                    ⋯
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  <DropdownMenuSwitchItem checked={followAlong} onCheckedChange={setFollowAlong}>
                    Follow along
                  </DropdownMenuSwitchItem>
                  <DropdownMenuItem asChild>
                    <a href={`${audioUrl}?download=1`} download>
                      Download audio
                    </a>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          }
        />
      }
    >
      <main className="flex h-full min-h-0 flex-col">
        <div ref={transcriptRef} className="relative min-h-0 flex-1 overflow-y-auto">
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
                    onClick={() => seekTo(index)}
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
                  {/* Ticking lines is for asking about several at once, so on a computer it waits for the pointer. */}
                  <label
                    className={cn(
                      "flex size-11 shrink-0 cursor-pointer items-center justify-center md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100",
                      selection.length > 0 && "md:opacity-100"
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
          <div className="mx-auto flex max-w-[720px] flex-col gap-2">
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
            <audio
              ref={audioRef}
              className="h-12 w-full"
              controls
              preload="metadata"
              src={audioUrl}
              onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
              onSeeked={(event) => setCurrentTime(event.currentTarget.currentTime)}
            >
              Your browser does not support audio playback.
            </audio>
          </div>
        </section>
      </main>
    </AskBlitzLayout>
  )
}
