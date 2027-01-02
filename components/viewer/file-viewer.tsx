"use client"

/**
 * Shows a file of any kind, filling whatever it is put in. A pinch zooms it, and
 * pinching out past the whole page lays out every page. The file's own page and
 * the reader beside a chat or a lesson both use it, so files open and move the
 * same way everywhere.
 *
 * Each kind of file has a view of its own, loaded only when one is opened.
 */

import dynamic from "next/dynamic"
import { useEffect, useEffectEvent, useMemo, useRef, type CSSProperties, type ReactNode } from "react"

import { MarkdownView, PlainView } from "@/components/viewer/prose-views"
import {
  ViewerRoomContext,
  usePhone,
  type ViewerControls,
  type ViewerPlace,
} from "@/components/viewer/viewer-context"
import { ViewerLoading, ViewerNote } from "@/components/viewer/viewer-notes"
import { passWheel } from "@/lib/client/gestures"
import type { FileView } from "@/lib/source-viewers"
import { cn } from "@/lib/utils"

const PdfView = dynamic(() => import("@/components/viewer/pdf-view").then((mod) => mod.PdfView), {
  ssr: false,
  loading: ViewerLoading,
})
const SlidesView = dynamic(() => import("@/components/viewer/slides-view").then((mod) => mod.SlidesView), {
  ssr: false,
  loading: ViewerLoading,
})
const WordView = dynamic(() => import("@/components/viewer/word-view").then((mod) => mod.WordView), {
  ssr: false,
  loading: ViewerLoading,
})
const PictureView = dynamic(() => import("@/components/viewer/picture-view").then((mod) => mod.PictureView), {
  ssr: false,
  loading: ViewerLoading,
})
const NotebookView = dynamic(() => import("@/components/viewer/notebook-view").then((mod) => mod.NotebookView), {
  ssr: false,
  loading: ViewerLoading,
})
const WorkbookView = dynamic(() => import("@/components/viewer/table-view").then((mod) => mod.WorkbookView), {
  ssr: false,
  loading: ViewerLoading,
})
const SeparatedView = dynamic(() => import("@/components/viewer/table-view").then((mod) => mod.SeparatedView), {
  ssr: false,
  loading: ViewerLoading,
})
const WebView = dynamic(() => import("@/components/viewer/text-views").then((mod) => mod.WebView), {
  ssr: false,
  loading: ViewerLoading,
})
const CaptionsView = dynamic(() => import("@/components/viewer/text-views").then((mod) => mod.CaptionsView), {
  ssr: false,
  loading: ViewerLoading,
})
const CodeView = dynamic(() => import("@/components/viewer/text-views").then((mod) => mod.CodeView), {
  ssr: false,
  loading: ViewerLoading,
})

/** Nothing to do. */
function nothing(): void {}

/** Where in a file to open when nobody said. The same object each time, so nothing is drawn again for it. */
const ANYWHERE: ViewerPlace = {}

/** What the frame around a file takes. */
type ViewerFrameProps = {
  controls: ViewerControls
  place?: ViewerPlace
  /** What lies over the top and bottom of the file, in pixels. The file passes behind it. */
  top?: number
  bottom?: number
  /** Whether it is beside something else. */
  narrow?: boolean
  onTap?: () => void
  onQuote?: (found: boolean) => void
  className?: string
}

/** Reads a key as a way to zoom. */
function zoomKey(event: KeyboardEvent): 1 | -1 | 0 | null {
  if (event.altKey) return null
  if (event.key === "+" || event.key === "=") return 1
  if (event.key === "-" || event.key === "_") return -1
  return event.key === "0" ? 0 : null
}

/** Whatever can be open over a page and take its keys. */
const OVER_THE_PAGE = ":is([role='dialog'], [role='alertdialog'], [role='menu'], [role='listbox'])[data-state='open']"

/**
 * Whether a key is for a file. The keyboard has to be in the pane the file is
 * in, or anywhere when it has the page to itself, and not in something typed in
 * or open over it.
 */
function keyIsFor(frame: HTMLElement | null, target: EventTarget | null): boolean {
  // The tab that isn't showing has no size.
  if (!frame?.clientWidth || !(target instanceof HTMLElement)) return false
  if (target.isContentEditable || target.closest("input, textarea, select")) return false
  if ([...document.querySelectorAll(OVER_THE_PAGE)].some((open) => !open.contains(frame))) return false
  const pane = frame.closest("aside, [role='complementary'], [role='dialog']") ?? document.body
  return pane.contains(target)
}

/** Gives a view its surroundings, zooms it from the keyboard, and leaves all its pages with Escape. */
export function ViewerFrame({
  controls,
  place = ANYWHERE,
  top = 0,
  bottom = 0,
  narrow = false,
  onTap = nothing,
  onQuote = nothing,
  className,
  children,
}: ViewerFrameProps & { children: ReactNode }) {
  const phone = usePhone()
  const ref = useRef<HTMLDivElement>(null)
  const { page, quote, words, visit } = place
  // Kept the same while the learner taps and scrolls, or every page would be drawn again.
  const tapped = useRef(onTap)
  const quoted = useRef(onQuote)
  useEffect(() => {
    tapped.current = onTap
    quoted.current = onQuote
  })
  const room = useMemo(
    () => ({
      controls,
      place: { page, quote, words, visit },
      top,
      bottom,
      narrow,
      phone,
      onTap: () => tapped.current(),
      onQuote: (found: boolean) => quoted.current(found),
    }),
    [controls, page, quote, words, visit, top, bottom, narrow, phone]
  )

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const way = zoomKey(event)
    if ((way === null && event.key !== "Escape") || event.defaultPrevented || !keyIsFor(ref.current, event.target)) return
    if (way === null) {
      if (controls.back()) {
        event.preventDefault()
        event.stopPropagation()
      }
      return
    }
    // While there is nothing to zoom, the keys do what they always did.
    if (!controls.read().ready) return
    // With ⌘ or Ctrl the browser would zoom the whole app.
    event.preventDefault()
    controls.zoom(way)
  })
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event)
    // On the way down, so Escape leaves all the pages before the pane around them takes it to close.
    window.addEventListener("keydown", listener, true)
    return () => window.removeEventListener("keydown", listener, true)
  }, [])
  useEffect(() => {
    const frame = ref.current
    return frame ? passWheel(frame, () => frame.querySelector<HTMLElement>(".viewer-scroller")) : undefined
  }, [])

  return (
    <ViewerRoomContext value={room}>
      <div
        ref={ref}
        data-viewer=""
        data-narrow={narrow || undefined}
        className={cn("relative min-h-0 flex-1 overflow-clip", className)}
        style={{ "--viewer-top": `${top}px`, "--viewer-bottom": `${bottom}px` } as CSSProperties}
      >
        {children}
      </div>
    </ViewerRoomContext>
  )
}

/** A file to show. */
export type ViewedFile = {
  view: FileView
  filename: string
  /** The route serving the original, when it was kept. */
  url?: string
  /** What Blitz read in it. */
  text: string
}

/**
 * Renders a file.
 * @param file The file, and how to show it (`fileView` in `lib/source-viewers.ts`).
 * @param actions Buttons for a file that can't be shown, such as one to download it.
 */
export function FileViewer({ file, actions, ...frame }: ViewerFrameProps & { file: ViewedFile; actions?: ReactNode }) {
  return (
    <ViewerFrame {...frame}>
      <FileContents file={file} actions={actions} />
    </ViewerFrame>
  )
}

/** Picks the view for a file. */
function FileContents({ file: { view, filename, url, text }, actions }: { file: ViewedFile; actions?: ReactNode }) {
  if (view === "table") return <SeparatedView url={url} text={text} />
  if (view === "code") return <CodeView url={url} text={text} filename={filename} />
  if (view === "markdown") return <MarkdownView text={text} />
  if (view === "text") return <PlainView text={text} />
  if (url) {
    if (view === "pdf") return <PdfView url={url} />
    if (view === "slides") return <SlidesView url={url} />
    if (view === "document") return <WordView url={url} />
    if (view === "picture") return <PictureView url={url} filename={filename} />
    if (view === "workbook") return <WorkbookView url={url} />
    if (view === "notebook") return <NotebookView url={url} />
    if (view === "captions") return <CaptionsView url={url} text={text} />
    if (view === "web") return <WebView url={url} />
  }
  return view === "link" ? (
    <ViewerNote title="This source is a link">{actions}</ViewerNote>
  ) : (
    <ViewerNote title="Blitz can’t show this file" detail={adviceFor(filename)}>
      {actions}
    </ViewerNote>
  )
}

/** Programs whose files only they can open, and how to get a copy anything can. */
const ADVICE: Readonly<Record<string, string>> = {
  key: "Export it from Keynote as a PDF and add that, and lessons can use it too.",
  pages: "Export it from Pages as a PDF and add that, and lessons can use it too.",
  numbers: "Export it from Numbers as an Excel file, which Blitz can show.",
  ppt: "Save it from PowerPoint as a .pptx file and add that, and lessons can use it too.",
  doc: "Save it from Word as a .docx file and add that, and lessons can use it too.",
  xls: "Save it from Excel as an .xlsx file, which Blitz can show.",
}

/** Says what to do about a file that can't be shown. */
function adviceFor(filename: string): string {
  const extension = /\.([a-z0-9]+)$/i.exec(filename)?.[1]?.toLowerCase() ?? ""
  return Object.hasOwn(ADVICE, extension) ? ADVICE[extension] : "You can still open it in another app."
}
