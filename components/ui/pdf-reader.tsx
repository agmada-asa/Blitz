"use client"

/**
 * Renders a continuous, lazy-loaded PDF with navigation and citation highlights.
 *
 * Only pages near the viewport are read and drawn: the others hold the opened
 * page's shape until they come near. `openPdfSource` decides how bytes arrive.
 *
 * Manages PDF.js document and worker lifecycles safely, ensuring loading task destruction
 * is properly awaited across remounts and tab switches to prevent worker race conditions.
 */
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  RenderTask,
  TextItem,
} from "pdfjs-dist/types/src/display/api"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { pdfHighlightItems } from "@/lib/citations"
import { openPdfSource, PDF_DROPPED_MESSAGE } from "@/lib/client/pdf-source"
import { showPlace } from "@/lib/client/find-text"
import { markPdfWords } from "@/lib/client/pdf-words"
import { linkedWordsMatcher } from "@/lib/search"

/**
 * Serializes PDF document loading task destruction across instances to avoid
 * race conditions where a new PDFWorker or getDocument call begins while an existing
 * worker is in the process of tearing down.
 */
let pendingDestroy: Promise<void> = Promise.resolve()

/** Resolves once every document closed so far is, which has to be before another is opened. */
export function pdfWorkerFree(): Promise<void> {
  return pendingDestroy
}

/**
 * Enqueues a loading task's destroy call onto the global destruction queue and returns the promise.
 *
 * @param task - The active PDFDocumentLoadingTask to destroy.
 * @returns A promise that resolves when the task's destruction has completed.
 */
export function queueTaskDestroy(
  task: { destroy: () => Promise<void> } | undefined
): Promise<void> {
  if (!task) return Promise.resolve()
  const next = pendingDestroy
    .catch(() => undefined)
    .then(() => task.destroy())
    .catch(() => undefined)
  pendingDestroy = next
  return next
}

/** A page and how far its top is below the top of the scroll area, in pixels. */
type ReadingAnchor = { number: number; offset: number }

/**
 * Finds the page being read, to hold it still while others change height. That
 * is the first page to start inside the viewport, so a page coming in from above
 * grows upwards; or, when one page fills the viewport, that page.
 *
 * @param scroller - The scroll area.
 * @param pages - Every page's box, by page number.
 * @returns The page, or null when none is in view.
 */
function readingAnchor(
  scroller: HTMLElement,
  pages: ReadonlyMap<number, HTMLElement>
): ReadingAnchor | null {
  const view = scroller.getBoundingClientRect()
  let anchor: ReadingAnchor | null = null
  for (let number = 1; number <= pages.size; number += 1) {
    const bounds = pages.get(number)?.getBoundingClientRect()
    if (!bounds || bounds.bottom <= view.top + 1) continue
    const startsInside = bounds.top >= view.top - 1
    // A later page that starts in view is a better anchor than one cut off.
    if (!anchor || (startsInside && bounds.top < view.bottom))
      anchor = { number, offset: bounds.top - view.top }
    if (startsInside) break
  }
  return anchor
}

/**
 * Displays original PDF pages through the existing PDF.js runtime; text remains available in the parent reader.
 *
 * Decouples document loading from page rendering so navigation and resizing do not reload the PDF.
 *
 * @param props.quote - Cited passage to mark on its page, or nothing.
 * @param props.words - What was searched for, marked wherever it is.
 */
export function PdfReader({
  url,
  initialPage,
  quote,
  words = "",
}: {
  url: string
  initialPage: number
  quote: string
  words?: string
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const canvasRefs = useRef(new Map<number, HTMLCanvasElement>())
  const pageRefs = useRef(new Map<number, HTMLDivElement>())
  const renderTasksRef = useRef(new Map<number, RenderTask>())
  const renderSettingsRef = useRef("")
  /** Where the page being read sat before the pages changed height. */
  const anchorRef = useRef<ReadingAnchor | null>(null)
  /** The neighbouring page being slid to, and when the slide is surely over. */
  const glideRef = useRef<{ page: number; until: number } | null>(null)
  /** Tells the loader that a page is on screen. */
  const drawnRef = useRef<() => void>(() => undefined)
  /** The words searched for that the reader has already been taken to. */
  const shownWordsRef = useRef("")

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null)
  const [prevInitialPage, setPrevInitialPage] = useState(initialPage)
  const [prevUrl, setPrevUrl] = useState(url)
  const [pageInput, setPageInput] = useState(String(initialPage))
  const [count, setCount] = useState<number>()
  /** Height over width of the opened page, held by pages not yet read. */
  const [openedAspect, setOpenedAspect] = useState<number>()
  /** Pages whose shape turned out to differ from `openedAspect`. */
  const [pageSizes, setPageSizes] = useState<Record<number, number>>({})
  const [visiblePages, setVisiblePages] = useState<number[]>([])
  const [activePage, setActivePage] = useState(initialPage)
  const [status, setStatus] = useState("Loading PDF…")
  const [attempt, setAttempt] = useState(0)
  const [width, setWidth] = useState(400)
  const [zoom, setZoom] = useState(1)
  /** The page being read when a reload was asked for. */
  const [resumePage, setResumePage] = useState<number>()
  /** Where the document opens. */
  const startPage = resumePage ?? initialPage

  // Synchronize internal page state when the document or its first page changes without an extra effect cycle
  if (prevInitialPage !== initialPage || prevUrl !== url) {
    setResumePage(undefined)
    setPrevUrl(url)
    setPrevInitialPage(initialPage)
    setPageInput(String(initialPage))
    setActivePage(initialPage)
  }

  // Track container width while ignoring 0-width rects when hidden in inactive tabs
  useLayoutEffect(() => {
    const node = containerRef.current
    if (!node) return
    // Read at once: a cached page can open before the observer's first report,
    // and the pages would then grow after the reader had scrolled to one.
    let shown = node.clientWidth
    if (shown > 0) setWidth(shown)
    const observer = new ResizeObserver(([entry]) => {
      const nextWidth = Math.floor(entry.contentRect.width)
      if (nextWidth <= 0 || nextWidth === shown) return
      // Every page is about to change height. That also happens just after a
      // document opens, when its pages give the pane around it a scroll bar.
      const anchor =
        scrollRef.current && readingAnchor(scrollRef.current, pageRefs.current)
      // The part of a page already scrolled past grows or shrinks with it.
      if (anchor && anchor.offset < 0 && shown) anchor.offset *= nextWidth / shown
      anchorRef.current = anchor
      shown = nextWidth
      setWidth(nextWidth)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  /** The page to size the placeholders from, without reloading when it changes. */
  const openedPage = useEffectEvent((pages: number) =>
    Math.min(Math.max(startPage, 1), pages)
  )

  // Loads the PDF document asynchronously, awaiting any pending worker destruction before starting
  useEffect(() => {
    let cancelled = false
    let dropped = false
    let loadingTask: PDFDocumentLoadingTask | undefined
    const requests = new AbortController()

    /** Gives up on a document whose later ranges cannot be fetched, offering a reload. */
    function drop() {
      if (cancelled || dropped) return
      dropped = true
      requests.abort()
      setPdfDoc(null)
      setStatus(PDF_DROPPED_MESSAGE)
      void queueTaskDestroy(loadingTask)
    }

    /** Loads and initializes the PDF document for the given URL. */
    async function loadDocument() {
      setStatus("Loading PDF…")
      setOpenedAspect(undefined)
      setPageSizes({})
      setVisiblePages([])
      try {
        const pdfjs = await import("pdfjs-dist/legacy/webpack.mjs")
        const { source, drawn } = await openPdfSource(pdfjs, url, {
          signal: requests.signal,
          onDropped: drop,
        })
        // Await any pending loading task destruction to avoid worker destruction collisions
        await pendingDestroy
        if (cancelled) return
        drawnRef.current = drawn

        const task = pdfjs.getDocument(source)
        loadingTask = task
        const document = await task.promise
        const page = await document.getPage(openedPage(document.numPages))
        if (cancelled) {
          void queueTaskDestroy(task)
          return
        }

        const viewport = page.getViewport({ scale: 1 })
        setPdfDoc(document)
        setCount(document.numPages)
        setOpenedAspect(viewport.height / viewport.width)
        setStatus("")
      } catch (error) {
        if (!cancelled && !dropped) {
          setPdfDoc(null)
          setStatus(
            error instanceof Error
              ? error.message
              : "PDF could not be loaded. Read the Passage tab or try again."
          )
        }
      }
    }

    void loadDocument()

    return () => {
      cancelled = true
      requests.abort()
      if (loadingTask) {
        void queueTaskDestroy(loadingTask)
      }
    }
  }, [url, attempt])

  // Starts cited source views at the referenced page after all page placeholders exist,
  // before the width observer can next report and take page 1 for the page being read.
  useLayoutEffect(() => {
    const target = pageRefs.current.get(startPage)
    const scroller = scrollRef.current
    if (!target || !scroller || !openedAspect) return
    scroller.scrollTop +=
      target.getBoundingClientRect().top - scroller.getBoundingClientRect().top
  }, [startPage, openedAspect])

  // Keeps the reading position still when a page above it takes its real shape,
  // or all of them follow the reader's width.
  useLayoutEffect(() => {
    const anchor = anchorRef.current
    anchorRef.current = null
    const scroller = scrollRef.current
    const node = anchor && pageRefs.current.get(anchor.number)
    if (!scroller || !node) return
    const moved =
      node.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top -
      anchor.offset
    // Setting the position at all would stop a slide in progress.
    if (Math.abs(moved) < 0.5) return
    scroller.scrollTop += moved
    const glide = glideRef.current
    if (glide && performance.now() < glide.until)
      pageRefs.current
        .get(glide.page)
        ?.scrollIntoView({ behavior: "smooth", block: "start" })
  }, [pageSizes, width])

  // Tracks pages near the scroll viewport so only nearby canvases need rendering.
  useEffect(() => {
    const root = scrollRef.current
    if (!root || !count || !openedAspect) return
    const observer = new IntersectionObserver(
      (entries) => {
        setVisiblePages((current) => {
          const next = new Set(current)
          for (const entry of entries) {
            const number = Number((entry.target as HTMLElement).dataset.page)
            if (entry.isIntersecting) next.add(number)
            else next.delete(number)
          }
          const updated = [...next].sort((a, b) => a - b)
          return updated.length === current.length &&
            updated.every((number, index) => number === current[index])
            ? current
            : updated
        })
      },
      { root, rootMargin: "300px 0px", threshold: [0, 0.25, 0.5, 0.75] }
    )
    for (const node of pageRefs.current.values()) observer.observe(node)
    return () => observer.disconnect()
  }, [count, openedAspect])

  // Renders only pages near the viewport, keeping long PDFs from allocating every canvas at once.
  useEffect(() => {
    let cancelled = false
    const renderSettings = `${width}:${zoom}:${window.devicePixelRatio || 1}:${quote}:${words}`
    const matcher = linkedWordsMatcher(words)
    if (renderSettingsRef.current !== renderSettings) {
      for (const canvas of canvasRefs.current.values()) {
        delete canvas.dataset.renderSettings
      }
      renderSettingsRef.current = renderSettings
    }

    /**
     * Gives a page's box its real shape, first noting where the page being read
     * sits so the layout effect can hold it there.
     */
    function reservePageSize(number: number, aspect: number) {
      const node = pageRefs.current.get(number)
      const scroller = scrollRef.current
      if (!node || !scroller) return
      if (
        node.offsetWidth &&
        Math.abs(node.offsetHeight - node.offsetWidth * aspect) <= 1
      )
        return
      anchorRef.current ??= readingAnchor(scroller, pageRefs.current)
      setPageSizes((sizes) => ({ ...sizes, [number]: aspect }))
    }

    /** Renders a visible page and overlays matching citation text when present. */
    async function renderPage(number: number) {
      const canvas = canvasRefs.current.get(number)
      if (!pdfDoc || !canvas || width <= 0) return
      try {
        const pdfjs = await import("pdfjs-dist/legacy/webpack.mjs")
        if (cancelled) return
        const pdfPage = await pdfDoc.getPage(number)
        if (cancelled) {
          pdfPage.cleanup()
          return
        }

        const rawViewport = pdfPage.getViewport({ scale: 1 })
        reservePageSize(number, rawViewport.height / rawViewport.width)
        const scale = (width / rawViewport.width) * zoom
        const viewport = pdfPage.getViewport({ scale })

        const ratio = window.devicePixelRatio || 1
        canvas.width = Math.floor(viewport.width * ratio)
        canvas.height = Math.floor(viewport.height * ratio)
        canvas.style.width = `${viewport.width}px`
        canvas.style.height = `${viewport.height}px`

        const context = canvas.getContext("2d")
        if (!context) {
          pdfPage.cleanup()
          throw new Error("PDF preview is unavailable.")
        }

        const renderTask = pdfPage.render({
          canvas,
          canvasContext: context,
          viewport,
          transform: [ratio, 0, 0, ratio, 0, 0],
        })
        renderTasksRef.current.set(number, renderTask)

        await renderTask.promise
        renderTasksRef.current.delete(number)
        drawnRef.current()
        if (cancelled) {
          pdfPage.cleanup()
          return
        }

        // Highlight matching citation text if present on this page
        const content = await pdfPage.getTextContent()
        if (cancelled) {
          pdfPage.cleanup()
          return
        }

        const items = content.items.filter(
          (item): item is TextItem => "str" in item
        )
        // Sentence-level matching runs only on the cited page, where a
        // running header repeated on every page cannot cause a false match.
        const highlighted = quote.trim()
          ? pdfHighlightItems(
              items.map((item) => item.str),
              quote,
              { fragments: number === initialPage }
            )
          : new Set<number>()

        if (highlighted.size) {
          context.save()
          context.scale(ratio, ratio)
          context.fillStyle = "rgba(255, 210, 60, 0.30)"
          items.forEach((item, index) => {
            if (!highlighted.has(index)) return
            const transform = pdfjs.Util.transform(
              viewport.transform,
              item.transform
            )
            const height = Math.hypot(transform[2], transform[3])
            context.fillRect(
              transform[4],
              transform[5] - height,
              item.width * viewport.scale,
              height * 1.2
            )
          })
          context.restore()
        }
        const wordsAt = matcher ? markPdfWords({ pdfjs, context, content, viewport, ratio, matcher }) : null
        // Only on the way in: the page is drawn again as it is zoomed or scrolled back to.
        if (number === initialPage && wordsAt !== null && shownWordsRef.current !== words) {
          shownWordsRef.current = words
          showPlace(canvas, wordsAt)
        }

        if (number === initialPage) {
          setStatus(
            quote.trim() && !highlighted.size
              ? "Read the Passage tab for the exact cited text."
              : ""
          )
        }
        canvas.dataset.renderSettings = renderSettings
        pdfPage.cleanup()
      } catch (error) {
        if (
          error &&
          typeof error === "object" &&
          "name" in error &&
          (error as { name: string }).name === "RenderingCancelledException"
        ) {
          return
        }
        if (!cancelled) {
          const message =
            error instanceof Error
              ? error.message
              : "PDF page could not be rendered."
          // A dropped connection also fails the draws in flight; keep its message.
          setStatus((current) =>
            current === PDF_DROPPED_MESSAGE ? current : message
          )
        }
      }
    }

    const renderTasks = renderTasksRef.current
    for (const task of renderTasks.values()) {
      try {
        task.cancel()
      } catch {
        /* Ignore cancellation errors. */
      }
    }
    renderTasks.clear()
    const keepFrom = visiblePages.length ? Math.max(1, visiblePages[0] - 2) : 1
    const keepThrough = visiblePages.length
      ? visiblePages[visiblePages.length - 1] + 2
      : 0
    for (const [number, canvas] of canvasRefs.current) {
      if (number < keepFrom || number > keepThrough) {
        canvas.width = 0
        canvas.height = 0
        delete canvas.dataset.renderSettings
      }
    }
    const pagesToRender = visiblePages.filter(
      (number) =>
        canvasRefs.current.get(number)?.dataset.renderSettings !==
        renderSettings
    )
    // The opened page is drawn before its neighbours, so they do not slow it.
    const opened = pagesToRender.find((number) => number === startPage)
    const first = opened ? renderPage(opened) : Promise.resolve()
    void first.then(() => {
      if (cancelled) return
      for (const number of pagesToRender) {
        if (number !== opened) void renderPage(number)
      }
    })

    return () => {
      cancelled = true
      for (const task of renderTasks.values()) {
        try {
          task.cancel()
        } catch {
          /* Ignore cancellation errors. */
        }
      }
      renderTasks.clear()
    }
  }, [pdfDoc, visiblePages, width, zoom, quote, words, initialPage, startPage])

  /** Navigates to a known page and keeps the editable page control synchronized. */
  function navigate(value: number) {
    setActivePage(value)
    setPageInput(String(value))
    // Only a neighbour is slid to: a longer slide would read every page passed.
    const slide = Math.abs(value - activePage) <= 1
    glideRef.current = slide
      ? { page: value, until: performance.now() + 1000 }
      : null
    pageRefs.current
      .get(value)
      ?.scrollIntoView({ behavior: slide ? "smooth" : "auto", block: "start" })
  }

  /** Keeps page navigation synchronized with the page at the viewer's vertical midpoint. */
  function updateActivePage() {
    const scroller = scrollRef.current
    if (!scroller) return
    const midpoint =
      scroller.getBoundingClientRect().top + scroller.clientHeight / 2
    let closestPage = activePage
    let closestDistance = Number.POSITIVE_INFINITY
    for (const [number, node] of pageRefs.current) {
      const bounds = node.getBoundingClientRect()
      if (bounds.top <= midpoint && bounds.bottom >= midpoint) {
        closestPage = number
        break
      }
      const distance = Math.min(
        Math.abs(bounds.top - midpoint),
        Math.abs(bounds.bottom - midpoint)
      )
      if (distance < closestDistance) {
        closestDistance = distance
        closestPage = number
      }
    }
    if (closestPage !== activePage) {
      setActivePage(closestPage)
      setPageInput(String(closestPage))
    }
  }

  return (
    <div ref={containerRef} className="min-w-0 space-y-3">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          const value = Number(pageInput)
          if (
            Number.isInteger(value) &&
            value >= 1 &&
            (!count || value <= count)
          )
            navigate(value)
        }}
      >
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-lg"
            className="size-10 text-2xl"
            disabled={activePage <= 1}
            onClick={() => navigate(activePage - 1)}
            aria-label="Previous PDF page"
          >
            ‹
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-lg"
            className="size-10 text-2xl"
            disabled={!count || activePage >= count}
            onClick={() => navigate(activePage + 1)}
            aria-label="Next PDF page"
          >
            ›
          </Button>
        </div>
        <label className="flex items-center gap-2 text-xs">
          Page{" "}
          <Input
            className="h-9 w-16"
            type="number"
            min={1}
            max={count}
            value={pageInput}
            onChange={(event) => setPageInput(event.target.value)}
          />
        </label>
        <span className="text-xs text-muted-foreground">
          {count ? `of ${count}` : ""}
        </span>
        <Button type="submit" variant="ghost" size="sm">
          Go
        </Button>
        <span className="mx-1 h-5 border-l border-border" aria-hidden="true" />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={zoom <= 0.5}
          onClick={() =>
            setZoom((value) =>
              Math.max(0.5, Math.round((value - 0.1) * 10) / 10)
            )
          }
          aria-label="Zoom out"
        >
          −
        </Button>
        <span
          className="min-w-12 text-center text-xs tabular-nums"
          aria-live="polite"
        >
          {Math.round(zoom * 100)}%
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={zoom >= 2}
          onClick={() =>
            setZoom((value) => Math.min(2, Math.round((value + 0.1) * 10) / 10))
          }
          aria-label="Zoom in"
        >
          +
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={zoom === 1}
          onClick={() => setZoom(1)}
          aria-label="Reset zoom to fit width"
        >
          Fit
        </Button>
      </form>
      {status ? (
        <div className="text-xs text-muted-foreground">
          <p role="status">{status}</p>
          {status !== "Loading PDF…" && !pdfDoc ? (
            <Button
              variant="link"
              className="px-0"
              onClick={() => {
                if (count) setResumePage(activePage)
                setAttempt((value) => value + 1)
              }}
            >
              Reload PDF
            </Button>
          ) : null}
        </div>
      ) : null}
      <div
        ref={scrollRef}
        onScroll={updateActivePage}
        // The layout effect holds the position itself; Safari has no scroll anchoring.
        className="max-h-[80svh] min-h-[50svh] space-y-3 overflow-auto rounded-lg border border-border bg-muted/30 p-2 [overflow-anchor:none]"
      >
        {count
          ? Array.from({ length: count }, (_, index) => {
              const number = index + 1
              const aspect = pageSizes[number] ?? openedAspect ?? 1.3
              return (
                <div
                  key={number}
                  ref={(node) => {
                    if (node) pageRefs.current.set(number, node)
                    else pageRefs.current.delete(number)
                  }}
                  data-page={number}
                  className="mx-auto overflow-hidden bg-white shadow-sm"
                  style={{
                    width: `${width * zoom}px`,
                    aspectRatio: `1 / ${aspect}`,
                  }}
                  aria-label={`PDF page ${number}`}
                >
                  <canvas
                    ref={(node) => {
                      if (node) canvasRefs.current.set(number, node)
                      else canvasRefs.current.delete(number)
                    }}
                    className="mx-auto block bg-white"
                    aria-label={
                      quote.trim()
                        ? `Original PDF page ${number}. The Passage tab contains accessible source text.`
                        : `Original PDF page ${number}. Extracted text is available in the adjacent tab.`
                    }
                    role="img"
                  />
                </div>
              )
            })
          : null}
      </div>
    </div>
  )
}
