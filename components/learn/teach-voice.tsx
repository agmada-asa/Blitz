"use client"

/**
 * Voice for Teach: the tutor's new replies read aloud in the narrator's voice, and
 * questions spoken into the question box with on-device speech to text.
 * Together they let a learner go through a unit hands-free.
 *
 * Reading uses the same playback as each section's Read aloud button,
 * and claims it, so only one thing speaks at once. Dictation records only
 * while the mic button is on, fills the question box, and leaves the learner
 * to send or edit. Continuous listening and interruption live in voice mode.
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { useQuery } from "convex/react"
import { Mic01Icon, StopIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenuItem,
  DropdownMenuSwitchItem,
} from "@/components/ui/dropdown-menu"
import { LoadingIcon } from "@/components/ui/icon"
import { claimReadAloud } from "@/components/chat/read-aloud-button"
import { useSpeech } from "@/components/voice/speech-setup"
import { api } from "@/convex/_generated/api"
import { cn } from "@/lib/utils"
import { localStore } from "@/lib/client/browser-storage"
import { NewReplies } from "@/lib/client/new-replies"
import { StreamingSpeech } from "@/lib/client/streaming-speech"
import { warmSpeechVoice } from "@/lib/client/speech-playback"
import { VoiceConnection } from "@/lib/client/voice-connection"
import { DEFAULT_VOICE } from "@/lib/voices"
import {
  parseTeachSectionMarker,
  stripTeachMarkers,
  type TeachOutline,
} from "@/lib/teach"

/** Where the learner's choice to hear replies is kept between visits. */
const READ_REPLIES_KEY = "blitz.teach.readRepliesAloud"

/** One tutor or learner message, as far as reading it aloud needs. */
type VoiceMessage = {
  id: string
  role: "user" | "assistant"
  content: string
  status: "running" | "completed" | "failed"
}

/**
 * Returns the words to read for one tutor reply: its section title, when it
 * opens a section, then its lesson text without Teach's markers.
 */
export function spokenReplyText(
  content: string,
  outline: TeachOutline | null
): string {
  const marker = parseTeachSectionMarker(content)
  const title =
    marker?.kind === "section"
      ? outline?.sections.find((section) => section.id === marker.id)?.title
      : undefined
  const body = stripTeachMarkers(content)
  return title ? `${title}\n\n${body}` : body
}

/** Listeners told when the saved choice changes in this tab. */
const settingListeners = new Set<() => void>()

/** Subscribes to the saved choice, in this tab and in others. */
function subscribeReadReplies(listener: () => void): () => void {
  settingListeners.add(listener)
  window.addEventListener("storage", listener)
  return () => {
    settingListeners.delete(listener)
    window.removeEventListener("storage", listener)
  }
}

/** Reads the choice, which is off until the learner turns it on. */
function readRepliesSnapshot(): boolean {
  return localStore.getItem(READ_REPLIES_KEY) === "on"
}

/**
 * Keeps the learner's "Read replies aloud" choice, saved in this browser, or
 * for this visit when it can't be saved. It is off during the server render.
 *
 * @returns The choice and a setter that saves it.
 */
export function useReadRepliesSetting(): [boolean, (enabled: boolean) => void] {
  const enabled = useSyncExternalStore(
    subscribeReadReplies,
    readRepliesSnapshot,
    () => false
  )
  const update = useCallback((next: boolean) => {
    localStore.setItem(READ_REPLIES_KEY, next ? "on" : "off")
    for (const listener of settingListeners) listener()
  }, [])
  return [enabled, update]
}

/** What the reply reader is doing. */
export type ReplyReaderState = "idle" | "loading" | "playing" | "error"

/**
 * Reads complete pieces of each growing tutor reply while `enabled`.
 *
 * Only replies that come while this screen is open are read, so returning to a
 * unit does not read its history. The toggle stops a reply when reading is
 * turned off.
 *
 * @param enabled - The learner's "Read replies aloud" choice.
 * @param messages - The Teach chat's messages, oldest first.
 * @param outline - The unit outline, for section titles.
 * @param askedId - The reply that answered the last press here, which may have been written already.
 * @returns The reader's state, its last error, a stop control, and `warm`, which loads the voice
 * ahead of the first reply.
 */
export function useReplyReader(
  enabled: boolean,
  messages: readonly VoiceMessage[],
  outline: TeachOutline | null,
  askedId: string | undefined
): { state: ReplyReaderState; error: string; stop: () => void; warm: () => void } {
  const savedSettings = useQuery(api.audioSettings.get)
  const voiceId = savedSettings?.narratorVoiceId ?? DEFAULT_VOICE
  const [state, setState] = useState<ReplyReaderState>("idle")
  const [error, setError] = useState("")
  const controllerRef = useRef<AbortController | undefined>(undefined)
  const [replies] = useState(() => new NewReplies())

  const stop = useCallback(() => {
    controllerRef.current?.abort()
    controllerRef.current = undefined
    setState("idle")
  }, [])

  const stream = useRef<StreamingSpeech | undefined>(undefined)
  const streamId = useRef("")
  const last = messages.findLast((message) => message.role === "assistant")
  useEffect(() => {
    if (!enabled) {
      stream.current?.stop()
      if (last) replies.pass(last)
      return
    }
    if (!last || savedSettings === undefined || !replies.reads(last, askedId)) return
    if (streamId.current !== last.id) {
      stream.current?.stop()
      const controller = new AbortController()
      controllerRef.current = controller
      const current = new StreamingSpeech(voiceId, setState, caught => {
        setError(caught instanceof Error ? caught.message : "The reply could not be read aloud.")
        setState("error")
      })
      stream.current = current
      streamId.current = last.id
      const release = claimReadAloud(() => current.stop())
      controller.signal.addEventListener("abort", () => { current.stop(); release() }, { once: true })
      // The first sentence may be a while: have the voice loaded by then.
      if (last.status === "running") warmSpeechVoice(voiceId)
    }
    stream.current?.update(spokenReplyText(last.content, outline), last.status !== "running")
    if (last.status !== "running") {
      replies.finish(last.id)
      const current = stream.current
      void current?.done().then(() => { if (!current.failed && stream.current === current) setState("idle") })
    }
  }, [enabled, last, askedId, replies, outline, savedSettings, voiceId])

  useEffect(() => () => controllerRef.current?.abort(), [])

  const warm = useCallback(() => warmSpeechVoice(voiceId), [voiceId])

  return { state, error, stop, warm }
}

/**
 * Unit menu settings for reading new replies aloud and stopping playback.
 */
export function ReadRepliesToggle({
  enabled,
  onChange,
  reader,
}: {
  enabled: boolean
  onChange: (enabled: boolean) => void
  reader: { state: ReplyReaderState; error: string; stop: () => void; warm: () => void }
}) {
  const speech = useSpeech()
  const reading = reader.state === "loading" || reader.state === "playing"
  if (!speech.speak) return null
  return (
    <>
      <DropdownMenuSwitchItem
        checked={enabled}
        onCheckedChange={(checked) => {
          if (checked)
            return speech.whenReady(() => {
              onChange(true)
              reader.warm()
            })
          reader.stop()
          onChange(false)
        }}
        title={reader.state === "error" ? reader.error : undefined}
        className="min-h-11"
      >
        Read replies aloud
      </DropdownMenuSwitchItem>
      {reading ? (
        <DropdownMenuItem
          onSelect={reader.stop}
          className="min-h-11"
        >
          Stop reading
          {reader.state === "loading" ? (
            <LoadingIcon className="ml-auto size-4 animate-spin motion-reduce:animate-none" />
          ) : (
            <HugeiconsIcon icon={StopIcon} size={16} aria-hidden="true" className="ml-auto" />
          )}
        </DropdownMenuItem>
      ) : null}
    </>
  )
}

/** What dictation is doing. */
export type DictationState = "idle" | "starting" | "listening" | "transcribing"

/** One dictation session's state and controls, from {@link useDictation}. */
export interface Dictation {
  state: DictationState
  error: string
  toggle: () => void
  /** Turns the mic off and drops any words still on their way, e.g. once the question is sent. */
  cancel: () => void
}

/** Turns a recording failure into copy the learner can act on. */
function dictationError(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError")
      return "Blitz can't use the microphone. Allow it in System Settings › Privacy & Security › Microphone, then try again."
    if (error.name === "NotFoundError") return "No microphone was found."
  }
  return error instanceof Error && error.message
    ? error.message
    : "Your question could not be recorded. Try again."
}

/**
 * Records a spoken question and hands its text over as it is spoken.
 *
 * `toggle` starts listening and, pressed again, stops and finishes the transcript. The microphone opens
 * at once, and what it hears while the model loads is written down as soon as it's ready. Words arrive
 * about once a second while the learner talks, each time as the whole dictation so far, so the caller
 * can replace rather than append.
 *
 * @param onText - Receives the dictation so far; `final` is true once, for the finished transcript.
 */
export function useDictation(onText: (text: string, final: boolean) => void): Dictation {
  const [state, setState] = useState<DictationState>("idle")
  const [error, setError] = useState("")
  const connection = useRef<VoiceConnection | undefined>(undefined)
  const mounted = useRef(true)
  const callback = useRef(onText)
  useEffect(() => { callback.current = onText })
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; connection.current?.close() }
  }, [])

  const toggle = useCallback(() => {
    if (state === "starting") { connection.current?.close(); return }
    if (state === "transcribing") return
    if (state === "listening") {
      setState("transcribing")
      connection.current?.finish()
      return
    }
    setError("")
    setState("starting")
    const current = new VoiceConnection(event => {
      if (!mounted.current || connection.current !== current) return
      if (event.type === "caption" && event.text?.trim()) callback.current(event.text.trim(), false)
      if (event.type === "user") {
        if (event.text?.trim()) callback.current(event.text.trim(), true)
        else setError("Nothing was heard. Try again closer to the mic.")
        current.close()
      }
      if (event.type === "error") { setError(event.message || "Dictation failed."); current.close() }
      if (event.type === "closed") { connection.current = undefined; setState("idle") }
    })
    connection.current = current
    void current.start("dictate").then(() => {
      if (mounted.current && connection.current === current) setState("listening")
    }).catch(caught => {
      if (!mounted.current || connection.current !== current) return
      setError(dictationError(caught)); current.close()
    })
  }, [state])

  const cancel = useCallback(() => {
    const current = connection.current
    if (!current) return
    // Forgotten first, so a transcript that lands after this is ignored rather than refilling the box.
    connection.current = undefined
    current.close()
    setState("idle")
  }, [])

  return { state, error, toggle, cancel }
}

/** The mic button beside the question box; nothing where the computer running Blitz can't hear. */
export function DictationButton({
  dictation,
  disabled,
}: {
  dictation: Dictation
  disabled: boolean
}) {
  const speech = useSpeech()
  const listening = dictation.state === "listening"
  const busy = dictation.state === "starting" || dictation.state === "transcribing"
  if (!speech.listen) return null
  return (
    <Button
      type="button"
      size="icon-pill"
      variant="ghost"
      aria-pressed={listening}
      aria-label={dictation.state === "starting" ? "Cancel microphone" : listening ? "Stop and transcribe" : "Speak your question"}
      disabled={(disabled && !listening && dictation.state !== "starting") || dictation.state === "transcribing"}
      onClick={() => speech.whenReady(dictation.toggle)}
      className={cn(
        "hover:bg-foreground/10 dark:hover:bg-foreground/10",
        listening &&
          "bg-destructive text-white hover:bg-destructive/90 hover:text-white dark:hover:bg-destructive/90"
      )}
    >
      {busy ? (
        <LoadingIcon className="animate-spin motion-reduce:animate-none" />
      ) : (
        <HugeiconsIcon icon={listening ? StopIcon : Mic01Icon} aria-hidden="true" />
      )}
    </Button>
  )
}

/** The line under the question box while dictating, or its last error. */
export function DictationStatus({ dictation }: { dictation: Dictation }) {
  const text =
    dictation.state === "listening"
      ? "Listening… tap stop when you're done, then send or edit"
      : dictation.state === "transcribing"
        ? "Finishing the last words…"
        : dictation.state === "starting"
          ? "Opening the microphone…"
          : ""
  if (dictation.error)
    return (
      <p role="alert" className="mt-2 text-sm text-destructive">
        {dictation.error}
      </p>
    )
  return text ? (
    <p role="status" className="mt-2 text-sm text-muted-foreground">
      {text}
    </p>
  ) : null
}
