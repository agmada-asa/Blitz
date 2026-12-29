"use client"

/**
 * A recording in search: Blitz's player, ready at the first line that matches,
 * and the words being said, each of which can be pressed to play from there.
 * Listening here doesn't move the place saved for the recording's own page.
 */

import { useEffect, useMemo, useRef, useState } from "react"

import { PreviewLoading, PreviewNote } from "@/components/search/search-previews"
import { AudioPlayer } from "@/components/ui/audio-player"
import { RecordingPlayback, type RecordingCopy } from "@/lib/client/recording-playback"
import { formatPlaybackTime } from "@/lib/playback-time"
import type { ProjectAudioItem, ProjectAudioTranscript } from "@/lib/project-audio-types"
import { cn } from "@/lib/utils"

/** A recording and its transcript, as the server gives them. */
type LoadedRecording = { item: ProjectAudioItem; transcript: ProjectAudioTranscript }

/** Loads a recording's transcript, then shows it with its player. */
export function RecordingPreview({
  projectId,
  audioId,
  seconds,
}: {
  projectId: string
  audioId: string
  /** Where the line that matches starts. */
  seconds?: number
}) {
  const [loaded, setLoaded] = useState<LoadedRecording | "failed" | null>(null)
  const url = `/api/projects/${encodeURIComponent(projectId)}/audio/${encodeURIComponent(audioId)}`

  useEffect(() => {
    const controller = new AbortController()
    fetch(`${url}/transcript`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        const recording = (await response.json()) as Partial<LoadedRecording>
        if (!response.ok || !recording.item || !recording.transcript) throw new Error("No transcript")
        setLoaded({ item: recording.item, transcript: recording.transcript })
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoaded("failed")
      })
    return () => controller.abort()
  }, [url])

  if (loaded === "failed") return <PreviewNote>This recording can’t be played here. Open it to try again.</PreviewNote>
  if (!loaded) return <PreviewLoading />
  return <Player recording={loaded} fileUrl={`${url}/file`} startAt={seconds} />
}

/** The player and the lines. */
function Player({
  recording: { item, transcript },
  fileUrl,
  startAt = 0,
}: {
  recording: LoadedRecording
  fileUrl: string
  startAt?: number
}) {
  const audioRef = useRef<HTMLAudioElement>(null)
  const playbackRef = useRef<RecordingPlayback>(null)
  const [currentTime, setCurrentTime] = useState(startAt)
  const [held, setHeld] = useState(false)
  const copy = useMemo<RecordingCopy>(
    // More of an unfinished podcast is only fetched on its own page.
    () => ({ url: item.audioUrl || fileUrl, seconds: transcript.durationSeconds, final: true }),
    [fileUrl, item.audioUrl, transcript.durationSeconds]
  )

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    const playback = new RecordingPlayback(audio, copy, setHeld)
    playbackRef.current = playback
    if (startAt) playback.seek(startAt)
    return () => {
      // An element that has left the page goes on playing until it is stopped.
      audio.pause()
      playback.dispose()
      playbackRef.current = null
    }
  }, [copy, startAt])

  /** Plays from one line. */
  function playFrom(seconds: number): void {
    playbackRef.current?.seek(seconds)
    setCurrentTime(seconds)
    playbackRef.current?.play()
  }

  const active = transcript.segments.findLastIndex(({ startSeconds }) => startSeconds <= currentTime + 0.05)
  return (
    <>
      <div data-find-skip="" className="sticky -top-7 z-10 -mx-2 -mt-7 bg-popover px-2 pt-5 pb-3">
        <AudioPlayer
          audioRef={audioRef}
          playbackRef={playbackRef}
          src={copy.url}
          currentTime={currentTime}
          onTimeChange={setCurrentTime}
          length={copy.seconds}
          held={held}
        />
      </div>
      <ol aria-label="Transcript" className="-mx-2 flex flex-col">
        {transcript.segments.map((segment, index) => (
          <li key={segment.index}>
            <button
              type="button"
              aria-current={index === active ? "true" : undefined}
              onClick={() => playFrom(segment.startSeconds)}
              className={cn(
                "flex w-full cursor-pointer gap-4 rounded-xl px-2 py-1.5 text-left text-[17px] leading-[1.5] hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                index === active && "bg-muted"
              )}
            >
              <span
                data-find-skip=""
                className="w-12 shrink-0 pt-0.5 text-right text-sm text-muted-foreground tabular-nums"
              >
                {formatPlaybackTime(segment.startSeconds)}
              </span>
              <span className="min-w-0 flex-1 break-words">{segment.text}</span>
            </button>
          </li>
        ))}
      </ol>
    </>
  )
}
