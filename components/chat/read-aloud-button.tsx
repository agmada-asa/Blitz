"use client"

/** Speaks one reply or learning item with the learner's chosen narrator. */
import { PauseIcon, PlayIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "convex/react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { LoadingIcon } from "@/components/ui/icon"
import { useSpeech } from "@/components/voice/speech-setup"
import { api } from "@/convex/_generated/api"
import { DEFAULT_VOICE } from "@/lib/voices"
import { spokenMarkdownText } from "@/lib/spoken-markdown"
import { openingPiece, StreamingSpeech } from "@/lib/client/streaming-speech"
import { prepareSpeechOpening, unlockSpeech } from "@/lib/client/speech-playback"

/** Current local playback state for one readable item. */
type PlaybackState = "idle" | "loading" | "playing" | "error"

/** Keeps read aloud to one active reply or learning item across controls. */
let activeReadAloudStop: { id: symbol; stop: () => void } | undefined

/**
 * Stops whatever is being read aloud and makes `stop` the playback the next
 * read aloud control stops, for readers outside this button, such as Teach
 * reading each new reply.
 *
 * @param stop - Stops the caller's playback.
 * @returns Releases the claim once that playback ends by itself.
 */
export function claimReadAloud(stop: () => void): () => void {
  activeReadAloudStop?.stop()
  const id = Symbol()
  activeReadAloudStop = { id, stop }
  return () => {
    if (activeReadAloudStop?.id === id) activeReadAloudStop = undefined
  }
}

/**
 * Reads one item; prepare opts only active content into quiet preparation while visible.
 * Without `compact` it has words beside its icon, except in a narrow `@container`.
 */
export function ReadAloudButton({
  text,
  prepare = false,
  streaming = false,
  compact = false,
}: {
  text: string
  prepare?: boolean
  streaming?: boolean
  /** Shows the icon alone, for beside a heading. */
  compact?: boolean
}) {
  const speech = useSpeech()
  const savedSettings = useQuery(api.audioSettings.get)
  const voiceId = savedSettings?.narratorVoiceId ?? DEFAULT_VOICE
  const speakable = useMemo(() => Boolean(spokenMarkdownText(text).trim()), [text])
  // Exactly what playback asks for first, so that preparing it is what saves the wait.
  const opening = useMemo(() => openingPiece(text, !streaming), [text, streaming])
  const [state, setState] = useState<PlaybackState>("idle")
  const [error, setError] = useState("")
  const buttonRef = useRef<HTMLButtonElement>(null)
  const preparationKeyRef = useRef<string | undefined>(undefined)
  const releasePreparationRef = useRef<(() => void) | undefined>(undefined)
  const requestRef = useRef<AbortController | undefined>(undefined)
  const ownerRef = useRef<symbol | undefined>(undefined)
  const streamRef = useRef<StreamingSpeech | undefined>(undefined)
  useEffect(() => { streamRef.current?.update(text, !streaming) }, [text, streaming])

  /** Stops playing and scheduled sections and drops this control's pending speech requests. */
  const stopPlayback = useCallback(() => {
    requestRef.current?.abort()
    streamRef.current?.stop()
    streamRef.current = undefined
    requestRef.current = undefined
    if (activeReadAloudStop?.id === ownerRef.current) {
      activeReadAloudStop = undefined
      ownerRef.current = undefined
    }
    setState("idle")
  }, [])

  /** Prepares only the opening, using the same text and voice as foreground playback. */
  const prepareOpening = useCallback(() => {
    if (!speech.ready || savedSettings === undefined || !opening) return
    const key = JSON.stringify([voiceId, opening])
    if (preparationKeyRef.current === key) return
    releasePreparationRef.current?.()
    preparationKeyRef.current = key
    const release = prepareSpeechOpening(opening, voiceId)
    releasePreparationRef.current = () => {
      release()
      preparationKeyRef.current = undefined
    }
  }, [opening, savedSettings, speech.ready, voiceId])

  useEffect(() => {
    if (!prepare || savedSettings === undefined) return
    const button = buttonRef.current
    if (!button) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let visible = false
    /** Prepares visible content after a brief delay and cancels when its tab or control disappears. */
    function prepareWhenVisible() {
      if (timer) clearTimeout(timer)
      if (visible && document.visibilityState === "visible") {
        timer = setTimeout(prepareOpening, 250)
      } else releasePreparationRef.current?.()
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      prepareWhenVisible()
    })
    observer.observe(button)
    document.addEventListener("visibilitychange", prepareWhenVisible)
    return () => {
      observer.disconnect()
      document.removeEventListener("visibilitychange", prepareWhenVisible)
      if (timer) clearTimeout(timer)
      releasePreparationRef.current?.()
    }
  }, [prepare, prepareOpening, savedSettings])

  useEffect(
    () => () => {
      stopPlayback()
      releasePreparationRef.current?.()
    },
    [voiceId, stopPlayback]
  )

  /** Requests short WAV sections and plays each as soon as it is ready. */
  async function startPlayback() {
    if (!speakable) return
    activeReadAloudStop?.stop()
    setError("")
    setState("loading")
    const controller = new AbortController()
    const ownerId = Symbol()
    requestRef.current = controller
    ownerRef.current = ownerId
    activeReadAloudStop = { id: ownerId, stop: stopPlayback }
    unlockSpeech()
    try {
      const reader = new StreamingSpeech(voiceId, nextState => {
        if (!controller.signal.aborted) setState(nextState)
      }, caught => {
        setError(caught instanceof Error ? caught.message : "Audio could not be played.")
        setState("error")
      })
      streamRef.current = reader
      controller.signal.addEventListener("abort", () => reader.stop(), { once: true })
      reader.update(text, !streaming)
      await reader.done()
      if (!controller.signal.aborted && !reader.failed) setState("idle")
    } catch (caught) {
      if (controller.signal.aborted) return
      setError(
        caught instanceof Error ? caught.message : "Audio could not be played."
      )
      setState("error")
    } finally {
      if (requestRef.current === controller) requestRef.current = undefined
      if (activeReadAloudStop?.id === ownerId) activeReadAloudStop = undefined
    }
  }

  /** Stops this item or starts it after releasing any other active read aloud control. */
  function togglePlayback() {
    if (requestRef.current) stopPlayback()
    else speech.whenReady(() => void startPlayback())
  }

  if (!speech.speak) return null
  return (
    <span className="inline-flex flex-col items-start">
      <Button
        ref={buttonRef}
        type="button"
        variant="ghost"
        size="sm"
        className={
          compact
            ? "size-11 rounded-full p-0 text-muted-foreground hover:text-foreground md:size-10"
            : "h-10 gap-2 rounded-full px-3 text-[15px] font-normal @max-lg:w-10"
        }
        aria-label={
          state === "playing" || state === "loading"
            ? "Stop read aloud"
            : "Read aloud"
        }
        title="Read aloud"
        onPointerEnter={prepareOpening}
        onFocus={prepareOpening}
        onPointerLeave={() => releasePreparationRef.current?.()}
        onBlur={() => releasePreparationRef.current?.()}
        disabled={!speakable}
        onClick={togglePlayback}
      >
        {state === "loading" ? (
          <LoadingIcon
            className={`${compact ? "size-4.5" : "size-4"} animate-spin motion-reduce:animate-none`}
          />
        ) : (
          <HugeiconsIcon
            icon={state === "playing" ? PauseIcon : PlayIcon}
            className={compact ? "size-4.5" : "size-4"}
            aria-hidden="true"
          />
        )}
        {compact ? null : (
          <span className="@max-lg:hidden">
            {state === "loading"
              ? "Preparing audio…"
              : state === "playing"
                ? "Stop reading"
                : "Read aloud"}
          </span>
        )}
      </Button>
      {state === "error" ? (
        <span role="status" className="px-2 text-xs text-destructive">
          {error}
        </span>
      ) : null}
    </span>
  )
}
