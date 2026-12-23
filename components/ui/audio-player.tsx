"use client"

/**
 * An audio player in Blitz's own style, in place of the browser's: play, skip
 * 15 seconds either way, a seek bar, speed and volume. The `<audio>` element
 * underneath belongs to the page, through `audioRef`, so it can seek and pause too.
 *
 * On a phone the seek bar has a line of its own, and volume is left to the
 * phone's buttons. Space plays and pauses wherever nothing else would use it.
 */
import {
  GoBackward15SecIcon,
  GoForward15SecIcon,
  PauseIcon,
  PlayIcon,
  VolumeHighIcon,
  VolumeMute02Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useEffect, useRef, useState, type MouseEvent, type RefObject } from "react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { LoadingIcon } from "@/components/ui/icon"
import { Slider } from "@/components/ui/slider"
import { isTypingTarget } from "@/hooks/use-quiz-shortcuts"
import { formatPlaybackTime, spokenPlaybackTime } from "@/lib/playback-time"

/** Seconds the skip buttons move by. */
const SKIP_SECONDS = 15

/** Speeds offered, slowest first. */
const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2] as const

/** Where this browser keeps the chosen speed. */
const SPEED_KEY = "blitz_listening_speed_v1"

/** Reads the speed chosen last time, or 1 when there is none or storage is blocked. */
function savedSpeed(): number {
  try {
    const saved = Number(window.localStorage.getItem(SPEED_KEY))
    return SPEEDS.some((speed) => speed === saved) ? saved : 1
  } catch {
    return 1
  }
}

/** Whether pressing Space there already does something, such as pressing a button. */
function usesSpace(target: EventTarget | null): boolean {
  return (
    isTypingTarget(target) ||
    (target instanceof Element &&
      target.closest("button, a, label, summary, [role='button'], [role='menu'], [role='dialog']") !== null)
  )
}

/**
 * Lets go of a button pressed with a pointer, so that Space plays and pauses
 * next instead of pressing it again. One pressed from the keyboard keeps focus,
 * and so does a slider, whose arrow keys are still useful.
 */
export function releaseAfterPointer(event: MouseEvent<HTMLElement>): void {
  const focused = document.activeElement
  if (event.detail > 0 && focused instanceof HTMLButtonElement && event.currentTarget.contains(focused)) focused.blur()
}

/**
 * Plays one recording.
 * @param currentTime The position in seconds, which the page keeps.
 * @param onTimeChange Receives the position as it plays or is moved.
 * @param length The recording's length in seconds, shown until the browser has measured it.
 */
export function AudioPlayer({
  audioRef,
  src,
  currentTime,
  onTimeChange,
  length = 0,
}: {
  audioRef: RefObject<HTMLAudioElement | null>
  src: string
  currentTime: number
  onTimeChange: (seconds: number) => void
  length?: number
}) {
  const [playing, setPlaying] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [failed, setFailed] = useState(false)
  const [measured, setMeasured] = useState(0)
  const [speed, setSpeed] = useState(1)
  const [volume, setVolume] = useState(1)
  const [muted, setMuted] = useState(false)
  /** Where the seek bar is being dragged to, before it is let go of. */
  const [dragged, setDragged] = useState<number | null>(null)
  /** Whether a pointer is holding the seek bar. Its arrow keys move the recording straight away. */
  const holding = useRef(false)
  /** Whether the speed menu was opened with a pointer. */
  const speedByPointer = useRef(false)
  const total = measured || length
  const position = Math.min(dragged ?? currentTime, total || Infinity)

  /** Plays, or pauses what is playing. */
  function toggle() {
    const audio = audioRef.current
    if (!audio) return
    if (!audio.paused) return audio.pause()
    // After an error the file has to be asked for again, which goes back to the start.
    if (audio.error) {
      const from = audio.currentTime
      audio.load()
      audio.currentTime = from
    }
    setFailed(false)
    // A browser that declines to play leaves the button as it was.
    void audio.play().catch(() => undefined)
  }

  /** Moves to a position, keeping within the recording. */
  function seek(seconds: number) {
    const audio = audioRef.current
    if (!audio) return
    audio.currentTime = Math.max(0, total ? Math.min(seconds, total) : seconds)
    onTimeChange(audio.currentTime)
  }

  /** Goes back to following the recording, however the seek bar was let go of. */
  function letGo() {
    holding.current = false
    setDragged(null)
  }

  /** Changes the speed and remembers it for the next recording. */
  function changeSpeed(next: number) {
    if (audioRef.current) audioRef.current.playbackRate = next
    try {
      window.localStorage.setItem(SPEED_KEY, String(next))
    } catch {
      // It still applies to this recording.
    }
  }

  /** Changes the volume. Moving it off zero turns the sound back on. */
  function changeVolume(next: number) {
    const audio = audioRef.current
    if (!audio) return
    audio.volume = next
    audio.muted = next === 0
  }

  /** Turns the sound off, or back on, at full volume if it had been turned right down. */
  function toggleSound() {
    const audio = audioRef.current
    if (!audio) return
    const wasSilent = audio.muted || audio.volume === 0
    if (wasSilent && audio.volume === 0) audio.volume = 1
    audio.muted = !wasSilent
  }

  useEffect(() => {
    /** Plays or pauses on Space, unless something focused uses it. */
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== " " || event.repeat || event.defaultPrevented) return
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || usesSpace(event.target)) return
      const audio = audioRef.current
      if (!audio) return
      // It would scroll the page otherwise.
      event.preventDefault()
      if (audio.paused) void audio.play().catch(() => undefined)
      else audio.pause()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [audioRef])

  const silent = muted || volume === 0

  return (
    <div>
      <audio
        ref={audioRef}
        preload="metadata"
        src={src}
        onLoadedMetadata={(event) => {
          const audio = event.currentTarget
          if (Number.isFinite(audio.duration)) setMeasured(audio.duration)
          audio.playbackRate = savedSpeed()
        }}
        onDurationChange={(event) => {
          if (Number.isFinite(event.currentTarget.duration)) setMeasured(event.currentTarget.duration)
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => {
          setPlaying(false)
          setWaiting(false)
        }}
        onWaiting={() => setWaiting(true)}
        onPlaying={() => {
          setWaiting(false)
          setFailed(false)
        }}
        onError={() => {
          setPlaying(false)
          setWaiting(false)
          setFailed(true)
        }}
        onRateChange={(event) => setSpeed(event.currentTarget.playbackRate)}
        onVolumeChange={(event) => {
          setVolume(event.currentTarget.volume)
          setMuted(event.currentTarget.muted)
        }}
        onTimeUpdate={(event) => onTimeChange(event.currentTarget.currentTime)}
        onSeeked={(event) => onTimeChange(event.currentTarget.currentTime)}
      />

      <div
        className="flex flex-wrap items-center justify-center gap-x-1 gap-y-1 md:flex-nowrap md:gap-x-2"
        onClick={releaseAfterPointer}
      >
        <div className="flex w-full min-w-0 items-center gap-3 md:order-2 md:w-auto md:flex-1 md:px-2">
          <span className="min-w-10 shrink-0 text-right text-sm text-muted-foreground tabular-nums">
            {formatPlaybackTime(position)}
          </span>
          <Slider
            variant="media"
            aria-label="Position"
            aria-valuetext={`${spokenPlaybackTime(position)} of ${spokenPlaybackTime(total)}`}
            min={0}
            max={total || 1}
            step={1}
            value={[position]}
            disabled={!total}
            onPointerDown={() => {
              holding.current = true
            }}
            onPointerUp={letGo}
            // Also covers a drag the browser cancels, which commits nothing.
            onLostPointerCapture={letGo}
            onValueChange={([next]) => {
              if (holding.current) setDragged(next)
            }}
            onValueCommit={([next]) => seek(next)}
          />
          <span className="min-w-10 shrink-0 text-sm text-muted-foreground tabular-nums">
            {formatPlaybackTime(total)}
          </span>
        </div>

        <div className="flex flex-1 items-center md:order-3 md:flex-none">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="pill-sm"
                className="min-w-14 px-3 text-[15px] text-muted-foreground tabular-nums hover:text-foreground"
                aria-label={`Speed, ${speed}×`}
                onPointerDown={() => {
                  speedByPointer.current = true
                }}
                onKeyDown={() => {
                  speedByPointer.current = false
                }}
              >
                {speed}×
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              side="top"
              align="start"
              className="min-w-28"
              // Focus on the button again would have Space open the menu instead of playing.
              onCloseAutoFocus={(event) => {
                if (speedByPointer.current) event.preventDefault()
              }}
            >
              <DropdownMenuRadioGroup value={String(speed)} onValueChange={(next) => changeSpeed(Number(next))}>
                {SPEEDS.map((option) => (
                  <DropdownMenuRadioItem key={option} value={String(option)}>
                    {option}×
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="flex items-center gap-1 md:order-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-pill"
            className="text-muted-foreground hover:text-foreground"
            aria-label={`Back ${SKIP_SECONDS} seconds`}
            onClick={() => seek(currentTime - SKIP_SECONDS)}
          >
            <HugeiconsIcon icon={GoBackward15SecIcon} className="size-6" strokeWidth={1.6} aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="brand"
            size="icon-pill"
            className="size-12"
            aria-label={playing ? "Pause" : "Play"}
            onClick={toggle}
          >
            {playing && waiting ? (
              <LoadingIcon className="size-6 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            ) : (
              <HugeiconsIcon
                icon={playing ? PauseIcon : PlayIcon}
                className="size-6 [&_path]:fill-current"
                strokeWidth={1.6}
                aria-hidden="true"
              />
            )}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-pill"
            className="text-muted-foreground hover:text-foreground"
            aria-label={`Forward ${SKIP_SECONDS} seconds`}
            onClick={() => seek(currentTime + SKIP_SECONDS)}
          >
            <HugeiconsIcon icon={GoForward15SecIcon} className="size-6" strokeWidth={1.6} aria-hidden="true" />
          </Button>
        </div>

        {/* Balances the speed on a phone, where the phone's own buttons change the volume. */}
        <div className="flex flex-1 items-center md:order-4 md:flex-none">
          <div className="flex items-center max-md:hidden">
            <Button
              type="button"
              variant="ghost"
              size="icon-pill"
              className="text-muted-foreground hover:text-foreground"
              aria-label={silent ? "Unmute" : "Mute"}
              onClick={toggleSound}
            >
              <HugeiconsIcon
                icon={silent ? VolumeMute02Icon : VolumeHighIcon}
                className="size-5.5"
                strokeWidth={1.6}
                aria-hidden="true"
              />
            </Button>
            <Slider
              variant="media"
              aria-label="Volume"
              aria-valuetext={`${Math.round((silent ? 0 : volume) * 100)}%`}
              className="w-20"
              min={0}
              max={1}
              step={0.05}
              value={[silent ? 0 : volume]}
              onValueChange={([next]) => changeVolume(next)}
            />
          </div>
        </div>
      </div>
      {failed ? (
        <p role="alert" className="mt-1 text-center text-sm text-destructive">
          This recording stopped loading. Press play to try again.
        </p>
      ) : null}
    </div>
  )
}
