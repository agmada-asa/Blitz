"use client"

/**
 * Tells every voice control what the computer running Blitz can do, and offers to set speech up when
 * it could work but isn't installed. Controls that can't work there are left out by the control itself.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react"

import { useBackgroundNotice } from "@/components/background-notices"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { LoadingIcon } from "@/components/ui/icon"
import type { SpeechSetupStage, SpeechStatus } from "@/lib/speech-status"

/** Where the status is read, and setup started. */
const SETUP_URL = "/api/audio/setup"
/** How often to look while setup runs, or until the first answer arrives. */
const POLL_MS = 2_000

/** What the dialog says is happening. */
const STAGE_LABELS: Record<SpeechSetupStage, string> = {
  software: "Downloading the speech software…",
  voices: "Downloading the voices…",
  recognition: "Downloading speech recognition…",
}

/** What voice controls need to know. */
type Speech = {
  /** Whether read aloud, podcasts and audiobooks can work. */
  speak: boolean
  /** Whether dictation, Talk and voice lessons can work. */
  listen: boolean
  /** Whether speech is known to be installed, for anything that speaks without being asked. */
  ready: boolean
  /** Does something that needs speech, or offers to set it up if it isn't installed. */
  whenReady: (action: () => void) => void
}

/**
 * Before the first answer, every control shows and does what it's asked: most computers can, and
 * controls that appeared a moment late would move the ones beside them.
 */
const UNKNOWN: Speech = {
  speak: true,
  listen: true,
  ready: false,
  whenReady: (action) => action(),
}

const SpeechContext = createContext<Speech>(UNKNOWN)

/** Returns what speech can do here, and the way to offer its setup. */
export function useSpeech(): Speech {
  return useContext(SpeechContext)
}

/** Asks the server where speech stands, or to start setting it up. Undefined if it didn't answer. */
async function askServer(method: "GET" | "POST"): Promise<SpeechStatus | undefined> {
  try {
    const reply = await fetch(SETUP_URL, { method })
    return reply.ok ? ((await reply.json()) as SpeechStatus) : undefined
  } catch {
    return undefined
  }
}

/** Shares the speech status with every control, and holds the one setup dialog. */
export function SpeechProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SpeechStatus | undefined>()
  const [open, setOpen] = useState(false)
  /** This page started the setup, so it says when it's done. */
  const [awaiting, setAwaiting] = useState(false)
  const notify = useBackgroundNotice()

  const settled = status !== undefined && status.setup !== "installing"
  useEffect(() => {
    if (settled) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    /** Reads the status, then again shortly while it can still change. */
    async function look() {
      const next = await askServer("GET")
      if (stopped) return
      if (next && awaiting && next.setup !== "installing") {
        setAwaiting(false)
        // Blitz forgets a setup it was closed during, so there's no reason to give.
        const error =
          next.error ??
          (next.setup === "missing" ? "Speech setup stopped before it finished. Try again." : undefined)
        setStatus({ ...next, error })
        if (!open) notify(error ?? "Speech is ready to use.", undefined, undefined, "speech-setup")
      } else if (next) setStatus(next)
      timer = setTimeout(() => void look(), POLL_MS)
    }
    void look()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [settled, awaiting, open, notify])

  /** Starts the setup, or says that Blitz couldn't be reached. */
  async function start() {
    const next = await askServer("POST")
    if (next) setAwaiting(true)
    setStatus((current) =>
      next ?? (current && { ...current, error: "Blitz didn't answer. Try again in a moment." })
    )
  }

  const known = status !== undefined
  const speak = status?.speak ?? true
  const listen = status?.listen ?? true
  const ready = status?.setup === "ready"
  const whenReady = useCallback(
    (action: () => void) => {
      if (ready || !known) return action()
      setOpen(true)
      // Another page may have set it up since.
      void askServer("GET").then((next) => next && setStatus(next))
    },
    [ready, known]
  )
  const speech = useMemo(
    () => ({ speak, listen, ready, whenReady }),
    [speak, listen, ready, whenReady]
  )

  return (
    <SpeechContext.Provider value={speech}>
      {children}
      {status ? (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent>
            <SetupContent status={status} onStart={start} onClose={() => setOpen(false)} />
          </DialogContent>
        </Dialog>
      ) : null}
    </SpeechContext.Provider>
  )
}

/** The dialog's body: the offer, then how the setup is going, then that it's done. */
function SetupContent({
  status,
  onStart,
  onClose,
}: {
  status: SpeechStatus
  onStart: () => Promise<void>
  onClose: () => void
}) {
  const [starting, setStarting] = useState(false)
  const done = status.setup === "ready" && !status.error
  const installing = status.setup === "installing"

  /** Asks for the setup once, however many times the button is pressed. */
  async function begin() {
    setStarting(true)
    await onStart()
    setStarting(false)
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {done ? "Speech is ready" : installing ? "Setting up speech" : "Set up speech"}
        </DialogTitle>
        <DialogDescription>
          {done
            ? "Close this, then press the button again."
            : installing
              ? "You can close this and keep studying. Blitz has to stay open."
              : status.listen
                ? "Lets you talk to Blitz, and lets it read aloud and make podcasts. It downloads about 3 GB to the computer running Blitz, once. Your voice never leaves that computer."
                : "Lets Blitz read aloud and make podcasts. It downloads about 500 MB to the computer running Blitz, once."}
        </DialogDescription>
      </DialogHeader>
      {installing && status.stage ? (
        <p role="status" className="flex items-center gap-2.5">
          <LoadingIcon className="size-4.5 animate-spin motion-reduce:animate-none" />
          {STAGE_LABELS[status.stage]}
        </p>
      ) : null}
      {status.error && !installing ? (
        <p role="alert" className="text-destructive">
          {status.error}
        </p>
      ) : null}
      <DialogFooter>
        {done || installing ? (
          <Button type="button" variant="secondary" size="pill" onClick={onClose}>
            Close
          </Button>
        ) : (
          <>
            <Button type="button" variant="ghost" size="pill" onClick={onClose}>
              Not now
            </Button>
            <Button type="button" variant="brand" size="pill" disabled={starting} onClick={() => void begin()}>
              {status.error ? "Try again" : "Set up"}
            </Button>
          </>
        )}
      </DialogFooter>
    </>
  )
}
