"use client"

/**
 * Runs one interactive page's HTML in its sandboxed frame.
 *
 * The HTML runs only inside iframes with `sandbox="allow-scripts"` (never `allow-same-origin`), so it
 * has an opaque origin with no access to the app, its cookies or storage. `buildVizDocument` adds the
 * policy that blocks all network access, the app's look, any libraries the page asks for and the
 * `blitz` object it talks through. Messages are trusted only when they come from this frame's own
 * window, and callers check what they carry. The theme, the learner's progress and full screen are
 * posted into the running frame, so nothing the learner did is lost when they change.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { useTheme } from "next-themes"
import { Skeleton } from "@/components/ui/skeleton"
import { subscribeToThemeAttributes } from "@/lib/client/theme-attributes"
import { cn } from "@/lib/utils"
import {
  buildVizDocument,
  VIZ_MESSAGE,
  VIZ_TOKENS,
  vizLibraries,
  vizThemeDeclarations,
  type VizLibrary,
  type VizStart,
  type VizTheme,
} from "@/lib/viz-document"

/** Frame height bounds in CSS pixels in a reply; taller pages scroll inside the frame. */
const MIN_HEIGHT = 48
const MAX_HEIGHT = 1400
/** Height while the page loads. */
const LOADING_HEIGHT = 160
/** Height used if the page never reports one, for example when it replaced its own document. */
const FALLBACK_HEIGHT = 320
/** How long to wait for the first height report before showing the frame at the fallback height. */
const HEIGHT_TIMEOUT_MS = 4000

/** The app font as a data URL, loaded once on first use so its 40 KB stay out of the main bundle. */
let vizFontLoad: Promise<string> | undefined
/** Each library's code, loaded the first time a page asks for it. */
const libraryLoads = new Map<VizLibrary, Promise<string>>()

/**
 * Loads one library's code.
 * @returns The code, or an empty string if it could not load, in which case the next page tries again.
 */
function loadLibrary(name: VizLibrary): Promise<string> {
  const loading =
    libraryLoads.get(name) ??
    fetch(`/viz/${name}.js`)
      .then((response) => {
        if (!response.ok) throw new Error(`Could not load ${name}`)
        return response.text()
      })
      .catch(() => {
        libraryLoads.delete(name)
        return ""
      })
  libraryLoads.set(name, loading)
  return loading
}

/** What a frame's document is built from besides the page itself. */
type VizAssets = { html: string; font: string; libraries: Partial<Record<VizLibrary, string>> }

/**
 * Loads the font and libraries a page needs, so its frame is built once they are ready.
 * @returns The assets, or undefined while loading. One that failed to load is left empty.
 */
function useVizAssets(html: string): VizAssets | undefined {
  const [assets, setAssets] = useState<VizAssets>()
  useEffect(() => {
    let active = true
    vizFontLoad ??= import("@/lib/viz-font").then(
      (module) => module.VIZ_FONT_DATA_URL,
      () => ""
    )
    const names = vizLibraries(html)
    void Promise.all([vizFontLoad, ...names.map(loadLibrary)]).then(([font, ...code]) => {
      if (!active) return
      setAssets({
        html,
        font,
        libraries: Object.fromEntries(names.map((name, index) => [name, code[index]])),
      })
    })
    return () => {
      active = false
    }
  }, [html])
  return assets?.html === html ? assets : undefined
}

/**
 * Reads the resolved app palette and font as a string snapshot so React can compare it cheaply.
 * @returns JSON of the theme values other than `dark`.
 */
function readThemeSnapshot(): string {
  const root = getComputedStyle(document.documentElement)
  return JSON.stringify({
    tokens: Object.fromEntries(
      Object.keys(VIZ_TOKENS).map((name) => [name, root.getPropertyValue(name).trim()])
    ),
    fontFamily: getComputedStyle(document.body).fontFamily,
  } satisfies Omit<VizTheme, "dark">)
}

/** Returns an empty snapshot on the server and during hydration, so the frame is created only on the client. */
function readServerThemeSnapshot(): string {
  return ""
}

/**
 * Tracks the current app theme for frames.
 * @returns The resolved theme, or undefined before the client has mounted.
 */
function useVizTheme(): VizTheme | undefined {
  const { resolvedTheme } = useTheme()
  const snapshot = useSyncExternalStore(
    subscribeToThemeAttributes,
    readThemeSnapshot,
    readServerThemeSnapshot
  )
  return useMemo(
    () =>
      snapshot
        ? {
            dark: resolvedTheme === "dark",
            ...(JSON.parse(snapshot) as Omit<VizTheme, "dark">),
          }
        : undefined,
    [resolvedTheme, snapshot]
  )
}

/** Something a page asked for or reported, other than its height. Its values are unchecked. */
export type VizFrameMessage = {
  type: "save" | "offer" | "error" | "escape"
  data: Record<string, unknown>
  /** Whether the learner has used the page, for a save. The page can't make this up. */
  used?: boolean
}

/** Makes a key for one frame. `randomUUID` is missing when a phone opens the app over plain HTTP. */
function newKey(): string {
  return crypto.getRandomValues(new Uint32Array(4)).join("-")
}

/** Message types passed on to the frame's owner. */
const PASSED_ON = new Set<string>(["save", "offer", "error", "escape"])

/**
 * Renders a page's frame, sized to its content or, in full screen, filling its container.
 * @param html The page's HTML.
 * @param title Accessible name of the frame.
 * @param start What the page opens with; read when the frame is built, except `study`, which is kept
 *   up to date. Undefined while it loads, when the frame waits.
 * @param full Whether the page fills the screen.
 * @param onMessage Called with each message from the page.
 */
export function VizFrame({
  html,
  title,
  start,
  full,
  onMessage,
}: {
  html: string
  title: string
  start: VizStart | undefined
  full: boolean
  onMessage: (message: VizFrameMessage) => void
}) {
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const theme = useVizTheme()
  const assets = useVizAssets(html)
  const [frame, setFrame] = useState<{ html: string; srcdoc: string; key: string }>()
  /** The document whose page tried to go to another address, which leaves its frame blank. */
  const [left, setLeft] = useState<string>()
  const [measured, setMeasured] = useState<{ srcdoc: string; height: number }>()
  const themeCss = theme ? vizThemeDeclarations(theme) : ""
  const study = start?.study === undefined ? undefined : JSON.stringify(start.study)

  // Built once for each version of the HTML; later changes are posted into the running frame.
  if (theme && assets && start && frame?.html !== html) {
    const key = newKey()
    setFrame({
      html,
      key,
      srcdoc: buildVizDocument(html, {
        theme,
        fontDataUrl: assets.font,
        libraries: assets.libraries,
        start: { ...start, key },
      }),
    })
  }
  const srcdoc = frame?.html === html ? frame.srcdoc : undefined
  const key = frame?.key
  const height = measured?.srcdoc === srcdoc ? measured?.height : undefined

  const post = useCallback((type: string, data: Record<string, unknown>): void => {
    iframeRef.current?.contentWindow?.postMessage({ ...data, type: `${VIZ_MESSAGE}${type}` }, "*")
  }, [])
  useEffect(() => {
    if (themeCss) post("theme", { css: themeCss })
  }, [post, themeCss])
  useEffect(() => {
    if (study !== undefined) post("study", { study: JSON.parse(study) })
  }, [post, study])
  useEffect(() => post("full", { full }), [post, full])

  /** Sends what may have changed while the frame was loading. */
  function syncOnLoad(): void {
    if (themeCss) post("theme", { css: themeCss })
    if (study !== undefined) post("study", { study: JSON.parse(study) })
    if (full) post("full", { full })
  }

  const onMessageRef = useRef(onMessage)
  useEffect(() => {
    onMessageRef.current = onMessage
  })
  useEffect(() => {
    if (!srcdoc) return
    /** Keeps a height for this document, within the bounds. */
    const setHeight = (next: number): void =>
      setMeasured((current) =>
        current?.srcdoc === srcdoc && current.height === next
          ? current
          : { srcdoc, height: next }
      )
    /** Accepts messages only from this frame's window. */
    const receive = (event: MessageEvent<unknown>): void => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return
      const data = event.data as Record<string, unknown> | null
      if (!data || typeof data !== "object" || typeof data.type !== "string") return
      if (!data.type.startsWith(VIZ_MESSAGE)) return
      const type = data.type.slice(VIZ_MESSAGE.length)
      if (type === "height") {
        if (typeof data.height === "number" && Number.isFinite(data.height))
          setHeight(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.ceil(data.height))))
      } else if (type === "left") {
        setLeft(srcdoc)
        onMessageRef.current({
          type: "error",
          data: { message: "The page tried to open another address, which isn't possible here." },
        })
      } else if (PASSED_ON.has(type))
        onMessageRef.current({
          type: type as VizFrameMessage["type"],
          data,
          // Only the bridge has the key, and it sends it once the learner has done something.
          used: data.key === key,
        })
    }
    window.addEventListener("message", receive)
    const timeout = window.setTimeout(
      () =>
        setMeasured((current) =>
          current?.srcdoc === srcdoc ? current : { srcdoc, height: FALLBACK_HEIGHT }
        ),
      HEIGHT_TIMEOUT_MS
    )
    return () => {
      window.removeEventListener("message", receive)
      window.clearTimeout(timeout)
    }
  }, [srcdoc, key])

  if (srcdoc && left === srcdoc) return null
  return (
    <div
      // The page has a little room around it for focus rings, so this lines it up with the title.
      className={cn("relative -mx-1 overflow-hidden", full && "min-h-0 flex-1")}
      style={full ? undefined : { height: height ?? LOADING_HEIGHT }}
    >
      {srcdoc ? (
        <iframe
          ref={iframeRef}
          title={title}
          srcDoc={srcdoc}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          onLoad={syncOnLoad}
          className="block size-full border-0"
        />
      ) : null}
      {height === undefined ? (
        <div className="absolute inset-0 space-y-3 bg-card px-1 pt-1" role="status">
          <span className="sr-only">Loading {title}</span>
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : null}
    </div>
  )
}
