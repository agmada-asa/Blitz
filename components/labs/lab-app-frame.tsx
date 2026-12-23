"use client"

/**
 * Shows an app lab: starts it, frames it, and passes messages between it and Blitz.
 *
 * The lab is a separate site on a port of its own, so it is framed by address
 * and spoken to by message (`LAB_BRIDGE` in `lib/server/labs/app-gateway.ts`).
 */
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react"

import { EmptyPage } from "@/components/page-container"
import { Button } from "@/components/ui/button"
import { LoadingIcon } from "@/components/ui/icon"
import { openLabApp, type OpenedLab } from "@/lib/client/labs"
import { subscribeToThemeAttributes } from "@/lib/client/theme-attributes"

/** What a page can ask of a lab on screen. */
export type LabAppHandle = {
  /** Returns the text the lab is showing, or nothing if it doesn't answer. */
  describe: () => Promise<string>
}

/** Longest to wait for a lab to say what it is showing. */
const DESCRIBE_TIMEOUT_MS = 800

/** Reads the app's light or dark theme and accent. */
function readTheme(): { dark: boolean; accent: string } {
  const root = document.documentElement
  return { dark: root.classList.contains("dark"), accent: root.dataset.accent ?? "" }
}

/** The address that lets this browser into a lab and shows it. */
function labAddress(port: number, key: string): string {
  const theme = readTheme()
  const query = new URLSearchParams({
    key,
    theme: `${theme.dark ? "dark" : "light"}.${theme.accent}`,
    // Only this page may show the lab and hear from it.
    from: window.location.origin,
  })
  return `http://${window.location.hostname}:${port}/__blitz/open?${query}`
}

/** Props for `LabAppFrame`. */
type LabAppFrameProps = {
  /** The lab. Change the component's `key` to start it again. */
  labId: string
  title: string
  /** Whether an agent is already working on it, so a second one isn't asked for. */
  fixing: boolean
  /** Called when the lab asks to open Ask Blitz with a question. */
  onAsk: (question: string) => void
  /** Called with the end of the lab's output when the learner wants it fixed. */
  onFix: (log: string) => void
  ref?: Ref<LabAppHandle>
}

/** Renders an app lab filling its container, or why it isn't running. */
export function LabAppFrame({ labId, title, fixing, onAsk, onFix, ref }: LabAppFrameProps) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [opened, setOpened] = useState<(OpenedLab & { src?: string }) | null>(null)
  /** Goes up each time the lab has to be opened again. */
  const [attempt, setAttempt] = useState(0)
  const waiting = useRef<Map<string, (text: string) => void>>(new Map())
  const ask = useRef(onAsk)
  useEffect(() => {
    ask.current = onAsk
  })

  useEffect(() => {
    let active = true
    void openLabApp(labId).then((result) => {
      if (active) setOpened("port" in result ? { ...result, src: labAddress(result.port, result.key) } : result)
    })
    return () => {
      active = false
    }
  }, [labId, attempt])

  /** Opens the lab again, showing that it is starting. */
  const reopen = useCallback(() => {
    setOpened(null)
    setAttempt((value) => value + 1)
  }, [])

  /** Whether the lab stopped answering and is being found again. The ref also ignores more news of that. */
  const [rejoining, setRejoining] = useState(false)
  const finding = useRef(false)

  /**
   * Finds a lab that stopped answering, starting it if it was stopped. What is
   * on screen stays until there is something to replace it with: after a gap in
   * the network the lab is still there, with what was typed in it.
   */
  const rejoin = useCallback(async () => {
    if (finding.current) return
    finding.current = true
    setRejoining(true)
    const result = await openLabApp(labId)
    finding.current = false
    setRejoining(false)
    setOpened((current) => {
      if (!current || "error" in current) return current
      if ("error" in result) return result.offline ? current : result
      const same = result.port === current.port && result.key === current.key
      return same ? current : { ...result, src: labAddress(result.port, result.key) }
    })
  }, [labId])

  // A fix can leave the code as it was, such as installing a package, so nothing else would try the lab again.
  const failed = opened !== null && "error" in opened
  const wasFixing = useRef(fixing)
  useEffect(() => {
    if (wasFixing.current && !fixing && failed) reopen()
    wasFixing.current = fixing
  }, [fixing, failed, reopen])

  const origin = opened && "port" in opened && opened.src ? new URL(opened.src).origin : undefined

  /** Sends the lab a message, once it is open. */
  const tell = useCallback(
    (message: object) => {
      if (origin) frame.current?.contentWindow?.postMessage(message, origin)
    },
    [origin]
  )

  useEffect(() => {
    if (!origin) return
    /** Takes messages from this lab and no other page. */
    function receive(event: MessageEvent) {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow) return
      const message = event.data as { type?: unknown; id?: unknown; text?: unknown; question?: unknown } | null
      if (message?.type === "blitz:ready") tell({ type: "blitz:theme", ...readTheme() })
      else if (message?.type === "blitz:screen" && typeof message.text === "string")
        waiting.current.get(String(message.id))?.(message.text)
      else if (message?.type === "blitz:ask" && typeof message.question === "string")
        ask.current(message.question.trim().slice(0, 500))
      // It was stopped for being idle, or crashed, or the network went.
      else if (message?.type === "blitz:gone") void rejoin()
    }
    window.addEventListener("message", receive)
    const stop = subscribeToThemeAttributes(() => tell({ type: "blitz:theme", ...readTheme() }))
    return () => {
      window.removeEventListener("message", receive)
      stop()
    }
  }, [origin, rejoin, tell])

  useImperativeHandle(
    ref,
    () => ({
      describe: () =>
        new Promise((resolve) => {
          const id = Math.random().toString(36).slice(2)
          const timer = window.setTimeout(() => finish(""), DESCRIBE_TIMEOUT_MS)
          /** Settles with the first answer, or nothing once the time is up. */
          function finish(text: string) {
            window.clearTimeout(timer)
            waiting.current.delete(id)
            resolve(text)
          }
          waiting.current.set(id, finish)
          tell({ type: "blitz:describe", id })
        }),
    }),
    [tell]
  )

  if (!opened)
    return (
      <div role="status" className="flex size-full items-center justify-center gap-2.5 text-[15px] text-muted-foreground">
        <LoadingIcon aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
        Starting the lab…
      </div>
    )

  if ("error" in opened)
    return (
      <EmptyPage
        headingLevel="h2"
        title={opened.offline ? "Blitz didn't answer" : "This lab didn't start"}
        detail={
          <>
            <p>{opened.error}</p>
            {opened.log ? (
              <pre className="mt-3 max-h-48 max-w-full overflow-auto rounded-xl bg-muted p-3 text-left font-mono text-xs break-words whitespace-pre-wrap">
                {opened.log.trim().slice(-2_000)}
              </pre>
            ) : null}
          </>
        }
      >
        {/* There is nothing to fix in a lab that was never reached. */}
        {opened.offline ? null : (
          <Button variant="brand" size="pill" disabled={fixing} onClick={() => onFix(`${opened.error}\n${opened.log}`)}>
            {fixing ? "Fixing…" : "Fix it"}
          </Button>
        )}
        <Button variant={opened.offline ? "brand" : "secondary"} size="pill" onClick={reopen}>
          Try again
        </Button>
      </EmptyPage>
    )

  return (
    <>
      <iframe
        ref={frame}
        title={title}
        src={opened.src}
        onLoad={() => tell({ type: "blitz:hello" })}
        allow="clipboard-write; fullscreen"
        // Nothing done now would be saved. What is already typed is still there if it was only the network.
        inert={rejoining}
        className="block size-full border-0 bg-background inert:opacity-50"
      />
      {rejoining ? (
        <p
          role="status"
          className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-full bg-muted px-4 py-2 text-[15px]"
        >
          Reconnecting…
        </p>
      ) : null}
    </>
  )
}
