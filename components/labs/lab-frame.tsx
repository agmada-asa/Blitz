"use client"

/**
 * Runs one lab in its sandbox and passes on what it asks for.
 *
 * The lab's code reaches Blitz only through messages, which are taken from
 * this frame alone and checked by `parseLabMessage`. `lib/labs/document.ts`
 * explains the two nested frames and their policy.
 */
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react"

import { subscribeToThemeAttributes } from "@/lib/client/theme-attributes"
import { buildLabDocument, usesDatabase, type LabKit } from "@/lib/labs/document"
import { LAB_CHANNEL, parseLabMessage, type LabBoot, type LabMessage, type LabTheme } from "@/lib/labs/protocol"
import { cn } from "@/lib/utils"

/** Loads a text file once for the life of the page; a failed load can be tried again. */
const texts = new Map<string, Promise<string>>()
function loadText(url: string): Promise<string> {
  let text = texts.get(url)
  if (!text) {
    text = fetch(url).then((response) => {
      if (!response.ok) throw new Error(`${url} returned ${response.status}`)
      return response.text()
    })
    texts.set(url, text)
    text.catch(() => texts.delete(url))
  }
  return text
}

/** Loads what a lab's document needs. */
async function loadKit(compiled: string): Promise<LabKit> {
  const [script, styles, sqlite, font] = await Promise.all([
    loadText("/labs/kit.js"),
    loadText("/labs/kit.css"),
    usesDatabase(compiled) ? loadText("/api/labs/sqlite") : undefined,
    // Without the font the frame uses the system's.
    import("@/lib/viz-font").then(
      (module) => module.VIZ_FONT_DATA_URL,
      () => undefined
    ),
  ])
  return { script, styles, font, sqlite }
}

/** Reads the app's light or dark theme and accent. */
function readTheme(): LabTheme {
  const root = document.documentElement
  return { dark: root.classList.contains("dark"), accent: root.dataset.accent ?? "blue" }
}

/** What a page can ask of a lab on screen. */
export type LabFrameHandle = {
  /** Returns the text the lab is showing, or nothing if it doesn't answer. */
  describe: () => Promise<string>
}

/** Longest to wait for a lab to say what it is showing. */
const DESCRIBE_TIMEOUT_MS = 800

/** What a learner has already done in a lab when its frame starts. */
export type LabStart = Pick<LabBoot, "saved" | "attempts">

/** Starts a lab nothing is kept for, such as an example. */
const beginEmpty = async (): Promise<LabStart> => ({ saved: {}, attempts: [] })

/** Props for `LabFrame`. */
type LabFrameProps = {
  /** The lab's script. Change the component's `key` to start the lab again. */
  compiled: string
  title: string
  mode?: LabBoot["mode"]
  /** Reads what the lab starts from. Asked each time a frame starts, so it is never out of date. */
  begin?: () => Promise<LabStart>
  onMessage: (message: LabMessage) => void
  /** Called when the kit or the learner's progress can't be loaded, so the lab can't start. */
  onLoadError?: () => void
  ref?: Ref<LabFrameHandle>
  className?: string
}

/** Renders a lab that fills its container. It starts from the props it first got. */
export function LabFrame({
  compiled,
  title,
  mode = "use",
  begin = beginEmpty,
  onMessage,
  onLoadError,
  ref,
  className,
}: LabFrameProps) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [html, setHtml] = useState<string>()
  const [start] = useState({ compiled, mode, begin })
  const waiting = useRef<((text: string) => void) | null>(null)
  const handlers = useRef({ onMessage, onLoadError })
  useEffect(() => {
    handlers.current = { onMessage, onLoadError }
  })

  useEffect(() => {
    let active = true
    Promise.all([loadKit(start.compiled), start.begin()]).then(
      ([kit, begun]) => {
        if (active) setHtml(buildLabDocument(start.compiled, { ...begun, mode: start.mode, theme: readTheme() }, kit))
      },
      () => active && handlers.current.onLoadError?.()
    )
    return () => {
      active = false
    }
  }, [start])

  useEffect(() => {
    /** Takes this frame's messages and no others. */
    function receive(event: MessageEvent) {
      if (!frame.current || event.source !== frame.current.contentWindow) return
      const message = parseLabMessage(event.data)
      if (!message) return
      if (message.type === "screen") waiting.current?.(message.text)
      else handlers.current.onMessage(message)
    }
    window.addEventListener("message", receive)
    // The theme is sent in rather than reloading, so switching it keeps the lab as it is.
    const stop = subscribeToThemeAttributes(() =>
      frame.current?.contentWindow?.postMessage({ channel: LAB_CHANNEL, type: "theme", theme: readTheme() }, "*")
    )
    return () => {
      window.removeEventListener("message", receive)
      stop()
    }
  }, [])

  useImperativeHandle(
    ref,
    () => ({
      describe: () =>
        new Promise((resolve) => {
          const timer = window.setTimeout(() => finish(""), DESCRIBE_TIMEOUT_MS)
          /** Settles with the first answer, or nothing once the time is up. */
          function finish(text: string) {
            window.clearTimeout(timer)
            waiting.current = null
            resolve(text)
          }
          waiting.current = finish
          frame.current?.contentWindow?.postMessage({ channel: LAB_CHANNEL, type: "describe" }, "*")
        }),
    }),
    []
  )

  return html ? (
    <iframe
      ref={frame}
      title={title}
      srcDoc={html}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      className={cn("block size-full border-0 bg-background", className)}
    />
  ) : null
}
