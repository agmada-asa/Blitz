"use client"

/**
 * Shows a PDF. Pages are drawn as they come near the window, and again once a
 * zoom is over, so they are as sharp as they are large. Close up, only the part
 * in the window is drawn that sharply: a whole page at six times its size would
 * take more memory than a phone has. Its words lie invisibly over each page, so
 * they can be selected, copied and read aloud.
 *
 * `lib/client/pdf-source.ts` decides how the file arrives.
 */

import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react"
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy, TextItem } from "pdfjs-dist/types/src/display/api"

import { PageStageView } from "@/components/viewer/page-stage"
import { ViewerFailed, ViewerLoading } from "@/components/viewer/viewer-notes"
import { useViewerRoom } from "@/components/viewer/viewer-context"
import { pdfHighlightItems } from "@/lib/citations"
import { DrawQueue } from "@/lib/client/draw-queue"
import type { PageStage } from "@/lib/client/page-stage"
import { openPdfSource, PDF_DROPPED_MESSAGE } from "@/lib/client/pdf-source"
import { PDF_WORDS_COLOUR, pdfTextBox, pdfWordBoxes, type PdfBox } from "@/lib/client/pdf-words"
import { openPdf, pdfWorkerFree, queueTaskDestroy } from "@/lib/client/pdf-worker"
import { linkedWordsMatcher } from "@/lib/search"

/** Most canvas pixels given to a whole page, and to the part of one in the window. */
const PAGE_PIXELS = 6_000_000
const PART_PIXELS = 12_000_000

/** How wide a page is drawn while the pages are still moving, in canvas pixels. */
const QUICK_WIDTH = 480

/** The colour of a cited passage. */
const QUOTE_COLOUR = "rgba(255, 210, 60, 0.30)"

/** The loaded PDF.js library. */
type Pdfjs = typeof import("pdfjs-dist/legacy/webpack.mjs")

/** An open document. */
type OpenPdf = {
  pdfjs: Pdfjs
  document: PDFDocumentProxy
  /** Height over width of the page it opens at, which the others are taken to have until they are read. */
  aspect: number
  /** Tells the loader that a page is on screen. */
  drawn: () => void
  queue: DrawQueue
}

/**
 * Renders a PDF.
 * @param url The route serving it.
 */
export function PdfView({ url }: { url: string }) {
  const { place } = useViewerRoom()
  const [attempt, setAttempt] = useState(0)
  const key = `${attempt}:${url}`
  const [loaded, setLoaded] = useState<{ key: string; pdf?: OpenPdf; error?: string }>()
  const pdf = loaded?.key === key ? loaded.pdf : undefined
  const error = loaded?.key === key ? loaded.error : undefined
  /** The page to size the others from, without opening the file again when it changes. */
  const firstPage = useEffectEvent((pages: number) => Math.min(Math.max(place.page ?? 1, 1), pages))

  useEffect(() => {
    let live = true
    let task: PDFDocumentLoadingTask | undefined
    const requests = new AbortController()
    /** Gives up, saying why. */
    const fail = (reason: string) => {
      if (!live) return
      live = false
      requests.abort()
      setLoaded({ key, error: reason })
      void queueTaskDestroy(task)
    }
    /** Opens the document, waiting for the last one to finish closing. */
    async function open(): Promise<void> {
      const pdfjs = await import("pdfjs-dist/legacy/webpack.mjs")
      const { source, drawn } = await openPdfSource(pdfjs, url, {
        signal: requests.signal,
        onDropped: () => fail(PDF_DROPPED_MESSAGE),
      })
      await pdfWorkerFree()
      if (!live) return
      task = openPdf(pdfjs, source)
      const document = await task.promise
      const page = await document.getPage(firstPage(document.numPages))
      if (!live) return
      const { width, height } = page.getViewport({ scale: 1 })
      setLoaded({ key, pdf: { pdfjs, document, aspect: height / width, drawn, queue: new DrawQueue(2) } })
    }
    open().catch((reason: unknown) => fail(messageFor(reason)))
    return () => {
      if (!live) return
      live = false
      requests.abort()
      void queueTaskDestroy(task)
    }
  }, [url, key])

  if (error) return <ViewerFailed message={error} retry="Reload PDF" onRetry={() => setAttempt((count) => count + 1)} />
  if (!pdf) return <ViewerLoading />
  return <PdfPages key={key} pdf={pdf} />
}

/** Says why a PDF didn't open. */
function messageFor(reason: unknown): string {
  const { name, message } = reason instanceof Error ? reason : { name: "", message: "" }
  if (name === "PasswordException") return "This PDF is locked with a password."
  return message || "PDF could not be loaded. Try again."
}

/** Puts an open document's pages on the stage. */
function PdfPages({ pdf }: { pdf: OpenPdf }) {
  const { place, onQuote } = useViewerRoom()
  const [aspects] = useState(() => new Array<number>(pdf.document.numPages).fill(pdf.aspect))
  const { quote = "", words = "" } = place
  const opened = Math.min(place.page ?? 1, aspects.length)
  const draw = useCallback(
    (page: number, stage: PageStage) => (
      <PdfPage
        pdf={pdf}
        page={page}
        stage={stage}
        quote={quote}
        words={words}
        opened={page + 1 === opened}
        onQuote={onQuote}
      />
    ),
    [pdf, quote, words, opened, onQuote]
  )
  return <PageStageView aspects={aspects}>{draw}</PageStageView>
}

/** A marked box, as shares of the page so it grows with it. */
type Mark = { left: string; top: string; width: string; height: string; colour: string }

/** Turns a box on a page into shares of it. */
function markFor(box: PdfBox, page: { width: number; height: number }, colour: string): Mark {
  const share = (value: number, of: number) => `${((value / of) * 100).toFixed(3)}%`
  return {
    left: share(box.left, page.width),
    top: share(box.top, page.height),
    width: share(box.width, page.width),
    height: share(box.height, page.height),
    colour,
  }
}

/** An area of a page, from 0 to 1 each way. */
type PageArea = { left: number; top: number; right: number; bottom: number }

/** An area drawn sharper than the rest, with how wide the whole page would be at that size. */
type PagePart = PageArea & { width: number }

/** Whether a drawing of a part will do for what is in the window, at the size it is now. */
function partFits(part: PagePart | undefined, width: number, seen: PageArea): boolean {
  return (
    part !== undefined &&
    Math.abs(part.width - width) < width * 0.02 &&
    part.left <= seen.left && part.top <= seen.top && part.right >= seen.right && part.bottom >= seen.bottom
  )
}

/** Whether a page stopped drawing because it was told to. */
function wasCancelled(error: unknown): boolean {
  return error instanceof Error && /Cancell?ed|Abort/i.test(`${error.name} ${error.message}`)
}

/**
 * Draws one page, its words, and what is marked on it.
 * @param props.opened Whether the file opened at this page, which is where a quote is looked for hardest.
 */
function PdfPage({
  pdf,
  page,
  stage,
  quote,
  words,
  opened,
  onQuote,
}: {
  pdf: OpenPdf
  page: number
  stage: PageStage
  quote: string
  words: string
  opened: boolean
  onQuote: (found: boolean) => void
}) {
  const paperRef = useRef<HTMLDivElement>(null)
  const wordsRef = useRef<HTMLDivElement>(null)
  const [marks, setMarks] = useState<Mark[]>([])
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const paper = paperRef.current
    const layer = wordsRef.current
    if (!paper || !layer) return
    let live = true
    let proxy: PDFPageProxy | undefined
    /** The whole page as it was last drawn, and how wide that was. */
    let whole: HTMLCanvasElement | undefined
    let drawn = 0
    /** The part of it drawn sharper, how wide the whole page would be, and where it is. */
    let part: (PagePart & { canvas: HTMLCanvasElement }) | undefined
    /** What is being drawn now, so coming to rest again doesn't start the same drawing over. */
    let drawing: { width: number } | undefined
    let sharpening: PagePart | undefined
    let cancelWhole: () => void = () => undefined
    let cancelPart: () => void = () => undefined
    let layerStarted = false

    /** Draws the page, or a part of it, on a canvas of its own. */
    async function draw(
      width: number,
      area: PageArea,
      onTask: (cancel: () => void) => void
    ): Promise<HTMLCanvasElement | null> {
      if (!live || !proxy) return null
      const natural = proxy.getViewport({ scale: 1 })
      const viewport = proxy.getViewport({ scale: width / natural.width })
      const canvas = document.createElement("canvas")
      canvas.width = Math.max(1, Math.round((area.right - area.left) * viewport.width))
      canvas.height = Math.max(1, Math.round((area.bottom - area.top) * viewport.height))
      const context = canvas.getContext("2d")
      if (!context) throw new Error("This page couldn’t be drawn.")
      const task = proxy.render({
        canvas,
        canvasContext: context,
        viewport,
        transform: [1, 0, 0, 1, -area.left * viewport.width, -area.top * viewport.height],
      })
      onTask(() => task.cancel())
      await task.promise
      return live ? canvas : null
    }

    /** Queues a drawing. Returns how to call it off, whether or not it has begun. */
    function queue(run: (onTask: (cancel: () => void) => void) => Promise<void>): () => void {
      let stop: () => void = () => undefined
      const leave = pdf.queue.add(
        () =>
          run((cancel) => {
            stop = cancel
          }).catch((error: unknown) => {
            if (live && !wasCancelled(error) && !whole) setFailed(true)
          }),
        () => stage.awayFrom(page)
      )
      return () => {
        leave()
        stop()
      }
    }

    /** Draws whatever the page needs at the size it is now. */
    function update(): void {
      if (!live || !proxy || !paper) return
      const { width: across, height: down } = proxy.getViewport({ scale: 1 })
      const sharp = stage.widthOf(page) * (window.devicePixelRatio || 1)
      const most = Math.sqrt(PAGE_PIXELS / (down / across))
      const wanted = Math.min(sharp, most)
      const width = stage.moving ? Math.min(wanted, QUICK_WIDTH) : wanted
      /** Whether a drawing this wide will do. While the pages move, any will. */
      const enough = (size: number) => size > 0 && (stage.moving || (size >= width * 0.98 && size <= width * 2.2))
      if (enough(drawn)) {
        cancelWhole()
        drawing = undefined
      } else if (!drawing || !enough(drawing.width)) {
        cancelWhole()
        const mine = { width }
        drawing = mine
        cancelWhole = queue(async (onTask) => {
          try {
            const canvas = await draw(width, { left: 0, top: 0, right: 1, bottom: 1 }, onTask)
            if (!canvas) return
            canvas.className = "absolute inset-0 size-full"
            // The old drawing stays until there is one to take its place.
            if (whole) {
              whole.replaceWith(canvas)
              whole.width = 0
            } else paper.prepend(canvas)
            whole = canvas
            drawn = width
            setFailed(false)
            pdf.drawn()
          } finally {
            if (drawing === mine) drawing = undefined
          }
        })
      }
      if (stage.moving) return
      sharpen(sharp, wanted)
      if (!stage.all && !layerStarted) {
        layerStarted = true
        void layWords().catch(() => undefined)
      }
    }

    /** Draws the part in the window again when the whole page can't be as sharp as the screen. */
    function sharpen(sharp: number, wanted: number): void {
      const seen = stage.partInView(page)
      if (sharp <= wanted * 1.05 || !seen || !proxy) {
        cancelPart()
        sharpening = undefined
        if (part) {
          part.canvas.remove()
          part.canvas.width = 0
          part = undefined
        }
        return
      }
      if (partFits(part, sharp, seen)) {
        cancelPart()
        sharpening = undefined
        return
      }
      if (partFits(sharpening, sharp, seen)) return
      // A little more than is in the window, so a short scroll is sharp already.
      const more = { x: (seen.right - seen.left) * 0.12, y: (seen.bottom - seen.top) * 0.12 }
      const area = {
        left: Math.max(0, seen.left - more.x),
        top: Math.max(0, seen.top - more.y),
        right: Math.min(1, seen.right + more.x),
        bottom: Math.min(1, seen.bottom + more.y),
      }
      const natural = proxy.getViewport({ scale: 1 })
      const pixels = (area.right - area.left) * (area.bottom - area.top) * sharp * sharp * (natural.height / natural.width)
      const width = sharp * Math.min(1, Math.sqrt(PART_PIXELS / pixels))
      cancelPart()
      const mine = { width: sharp, ...area }
      sharpening = mine
      cancelPart = queue(async (onTask) => {
        try {
          const canvas = await draw(width, area, onTask)
          if (!canvas || !paper) return
          canvas.className = "absolute"
          Object.assign(canvas.style, {
            left: `${area.left * 100}%`,
            top: `${area.top * 100}%`,
            width: `${(area.right - area.left) * 100}%`,
            height: `${(area.bottom - area.top) * 100}%`,
          })
          // It can be ready before the whole page, which then goes in under it.
          if (whole) whole.after(canvas)
          else paper.prepend(canvas)
          if (part) {
            part.canvas.remove()
            part.canvas.width = 0
          }
          part = { canvas, ...mine }
        } finally {
          if (sharpening === mine) sharpening = undefined
        }
      })
    }

    /** Lays the page's words over it. */
    async function layWords(): Promise<void> {
      if (!proxy || !layer) return
      const content = await proxy.getTextContent()
      if (!live) return
      const viewport = proxy.getViewport({ scale: 1 })
      layer.style.setProperty("--natural-width", String(viewport.width))
      await new pdf.pdfjs.TextLayer({ textContentSource: content, container: layer, viewport }).render()
      // Keeps a selection that runs past the last word from taking the whole page.
      const end = document.createElement("div")
      end.className = "viewer-words-end"
      layer.append(end)
    }

    /** Finds what to mark, and goes to it on the page the file opened at. */
    async function findMarks(): Promise<void> {
      const matcher = linkedWordsMatcher(words)
      if (!proxy || (!quote.trim() && !matcher)) return
      const content = await proxy.getTextContent()
      if (!live) return
      const viewport = proxy.getViewport({ scale: 1 })
      const items = content.items.filter((item): item is TextItem => "str" in item)
      // Matching sentence by sentence is only for the cited page, where a running
      // header repeated on every page can't be taken for the passage.
      const quoted = quote.trim()
        ? [...pdfHighlightItems(items.map((item) => item.str), quote, { fragments: opened })]
        : []
      const quoteBoxes = quoted
        .filter((index) => items[index].str.trim())
        .map((index) => pdfTextBox(pdf.pdfjs, viewport, items[index]))
      const context = matcher ? document.createElement("canvas").getContext("2d") : null
      const found =
        matcher && context ? pdfWordBoxes({ pdfjs: pdf.pdfjs, context, content, viewport, matcher }) : { boxes: [], best: null }
      setMarks([
        ...quoteBoxes.map((box) => markFor(box, viewport, QUOTE_COLOUR)),
        ...found.boxes.map((box) => markFor(box, viewport, PDF_WORDS_COLOUR)),
      ])
      if (!opened) return
      if (quote.trim()) onQuote(quoteBoxes.length > 0)
      const top = quoteBoxes.length ? Math.min(...quoteBoxes.map((box) => box.top)) : found.best
      if (top !== null) stage.show(page, top / viewport.height)
    }

    pdf.document
      .getPage(page + 1)
      .then(async (read) => {
        if (!live) return
        proxy = read
        const { width, height } = read.getViewport({ scale: 1 })
        stage.setAspect(page, height / width)
        update()
        // The page is still worth showing when its words can't be read.
        await findMarks().catch(() => undefined)
      })
      .catch((error: unknown) => {
        if (live && !wasCancelled(error)) setFailed(true)
      })
    const leaveRest = stage.onRest(update)
    return () => {
      live = false
      leaveRest()
      cancelWhole()
      cancelPart()
      // Gives the memory back at once, which Safari otherwise keeps for a while.
      for (const canvas of paper.querySelectorAll("canvas")) {
        canvas.width = 0
        canvas.remove()
      }
      layer.replaceChildren()
      proxy?.cleanup()
    }
  }, [pdf, page, stage, quote, words, opened, onQuote])

  return (
    <>
      <div ref={paperRef} className="viewer-paper">
        {marks.map(({ colour, ...box }, index) => (
          <span key={index} aria-hidden="true" className="absolute rounded-[1px] mix-blend-multiply" style={{ ...box, background: colour }} />
        ))}
        {failed ? (
          <p className="absolute inset-0 grid place-items-center p-5 text-center text-[15px] text-neutral-600">
            This page couldn’t be drawn.
          </p>
        ) : null}
      </div>
      <div
        ref={wordsRef}
        data-words=""
        className="viewer-words"
        onPointerDown={(event) => {
          const { currentTarget: layer } = event
          layer.dataset.selecting = "true"
          window.addEventListener("pointerup", () => delete layer.dataset.selecting, { once: true })
        }}
      />
    </>
  )
}
