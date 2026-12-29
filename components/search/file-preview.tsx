"use client"

/**
 * A file in search: the pages or slides that match, one under another, drawn
 * from the original, or the part of its text that matches. Only those pages
 * are read, so a long PDF shows as quickly as a short one.
 */

import { useQuery } from "convex/react"
import { useEffect, useMemo, useRef, useState } from "react"
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist/types/src/display/api"

import { PreviewLoading, PreviewNote } from "@/components/search/search-previews"
import { Markdown } from "@/components/ui/markdown"
import { pdfWorkerFree, queueTaskDestroy } from "@/components/ui/pdf-reader"
import { Slide } from "@/components/ui/slides-reader"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { scrollerOf, showPlace } from "@/lib/client/find-text"
import { openPdfSource } from "@/lib/client/pdf-source"
import { markPdfWords } from "@/lib/client/pdf-words"
import { parsePptx, type SlideDeck } from "@/lib/client/pptx-slides"
import { termTest, wordsMatcher } from "@/lib/search"
import { originalViewer } from "@/lib/source-viewers"

/** Most pages or slides drawn. The file itself has the rest. */
const MAX_PARTS = 6

/** How long the learner has to stay on a file before its original is fetched, in milliseconds. */
const SETTLE_MS = 160

/** Longest stretch of text drawn, in characters, and how much of it comes before the first match. */
const TEXT_LENGTH = 24_000
const TEXT_BEFORE = 1_200

/** Files whose text is code, which keeps its lines and spacing. */
const CODE = /\.(?:sql|py|js|jsx|ts|tsx|c|h|cpp|hpp|cc|cs|java|kt|hs|rs|go|rb|php|r|m|sh|json|ya?ml|xml|css|html?|csv|tex)$/i

/** The box a page or slide is drawn in, with its number under it. */
function Part({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <figure>
      <div className="overflow-hidden rounded-xl ring-1 ring-border">{children}</div>
      <figcaption data-find-skip="" className="mt-2 text-sm text-muted-foreground">
        {label}
      </figcaption>
    </figure>
  )
}

/** Runs something once the learner has stayed for a moment. Returns how to call it off. */
function afterSettling(run: () => void): () => void {
  const timer = window.setTimeout(run, SETTLE_MS)
  return () => window.clearTimeout(timer)
}

/** One page of a PDF, drawn as wide as the preview, with the words searched for marked. */
function PdfPage({
  pdf,
  number,
  first,
  terms,
}: {
  pdf: PDFDocumentProxy
  number: number
  /** Whether it is the one at the top of the preview. */
  first: boolean
  terms: readonly string[]
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [aspect, setAspect] = useState<number>()
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let live = true
    let cancel: (() => void) | undefined
    /** Draws the page, then marks its words. */
    async function draw(): Promise<void> {
      const pdfjs = await import("pdfjs-dist/legacy/webpack.mjs")
      const page = await pdf.getPage(number)
      const canvas = canvasRef.current
      const context = canvas?.getContext("2d")
      if (!live || !canvas || !context) return
      const natural = page.getViewport({ scale: 1 })
      setAspect(natural.width / natural.height)
      const ratio = window.devicePixelRatio || 1
      const viewport = page.getViewport({ scale: (canvas.clientWidth || 600) / natural.width })
      canvas.width = Math.floor(viewport.width * ratio)
      canvas.height = Math.floor(viewport.height * ratio)
      const task = page.render({
        canvas,
        canvasContext: context,
        viewport,
        transform: [ratio, 0, 0, ratio, 0, 0],
      })
      cancel = () => task.cancel()
      await task.promise
      const matcher = wordsMatcher(terms)
      const content = await page.getTextContent()
      if (!live || !matcher) return
      const top = markPdfWords({ pdfjs, context, content, viewport, ratio, matcher })
      // The first page goes to its words, unless the preview has been scrolled by then.
      if (first && top !== null && !scrollerOf(canvas)?.scrollTop) showPlace(canvas, top)
    }
    draw().catch(() => {
      if (live) setFailed(true)
    })
    return () => {
      live = false
      cancel?.()
    }
  }, [pdf, number, terms, first])

  return failed ? (
    <p className="p-5 text-[15px] text-muted-foreground">This page couldn’t be drawn.</p>
  ) : (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={`Page ${number}`}
      className="block w-full bg-white"
      style={{ aspectRatio: aspect ?? 0.75 }}
    />
  )
}

/** The pages of a PDF that match, or its first when only its name does. */
function PdfPreview({ url, pages, terms }: { url: string; pages: readonly number[]; terms: readonly string[] }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | "failed" | null>(null)

  useEffect(() => {
    let live = true
    let task: PDFDocumentLoadingTask | undefined
    const requests = new AbortController()
    /** Opens the document, waiting for the last one's worker to finish closing. */
    async function open(): Promise<void> {
      const pdfjs = await import("pdfjs-dist/legacy/webpack.mjs")
      const { source } = await openPdfSource(pdfjs, url, {
        signal: requests.signal,
        onDropped: () => {
          if (live) setPdf("failed")
        },
      })
      await pdfWorkerFree()
      if (!live) return
      task = pdfjs.getDocument(source)
      const document = await task.promise
      if (live) setPdf(document)
    }
    const stop = afterSettling(() => {
      open().catch(() => {
        if (live) setPdf("failed")
      })
    })
    return () => {
      live = false
      stop()
      requests.abort()
      void queueTaskDestroy(task)
    }
  }, [url])

  if (pdf === "failed") return <PreviewNote>This file couldn’t be shown. Open it to try again.</PreviewNote>
  if (!pdf) return <PreviewLoading />
  const shown = pages.filter((number) => number <= pdf.numPages).slice(0, MAX_PARTS)
  return (
    <div className="flex flex-col gap-6">
      {(shown.length ? shown : [1]).map((number, index) => (
        <Part key={number} label={`Page ${number}`}>
          <PdfPage pdf={pdf} number={number} first={index === 0} terms={terms} />
        </Part>
      ))}
    </div>
  )
}

/** The slides of a presentation that match, or its first when only its name does. */
function SlidesPreview({ url, slides }: { url: string; slides: readonly number[] }) {
  const [deck, setDeck] = useState<SlideDeck | "failed" | null>(null)

  useEffect(() => {
    const requests = new AbortController()
    let opened: SlideDeck | undefined
    const stop = afterSettling(() => {
      fetch(url, { signal: requests.signal })
        .then(async (response) => {
          if (!response.ok) throw new Error("No file")
          const bytes = new Uint8Array(await response.arrayBuffer())
          if (requests.signal.aborted) return
          opened = parsePptx(bytes)
          setDeck(opened)
        })
        .catch(() => {
          if (!requests.signal.aborted) setDeck("failed")
        })
    })
    return () => {
      stop()
      requests.abort()
      opened?.dispose()
    }
  }, [url])

  if (deck === "failed") return <PreviewNote>This file couldn’t be shown. Open it to try again.</PreviewNote>
  if (!deck) return <PreviewLoading />
  const matching = deck.slides.filter(({ number }) => slides.includes(number)).slice(0, MAX_PARTS)
  return (
    <div className="flex flex-col gap-6">
      {(matching.length ? matching : deck.slides.slice(0, 1)).map((slide) => (
        <Part key={slide.number} label={`Slide ${slide.number}`}>
          <Slide deck={deck} slide={slide} />
        </Part>
      ))}
    </div>
  )
}

/**
 * Cuts long text down to the part around the first place with every word that
 * was searched for, or else any of them, starting at a paragraph.
 */
function textAround(text: string, terms: readonly string[]): string {
  if (text.length <= TEXT_LENGTH) return text
  const tests = terms.map(termTest)
  const blocks = [...text.matchAll(/[^\n][\s\S]*?(?=\n\s*\n|$)/g)]
  const found =
    blocks.find(([block]) => tests.length && tests.every((test) => test.test(block))) ??
    blocks.find(([block]) => tests.some((test) => test.test(block)))
  const wanted = Math.max(0, (found?.index ?? 0) - TEXT_BEFORE)
  const from = blocks.findLast((block) => block.index <= wanted)?.index ?? 0
  return text.slice(from, from + TEXT_LENGTH)
}

/** Shows a file by what it is. */
export function FilePreview({
  projectId,
  sourceId,
  parts = NO_PARTS,
  terms,
}: {
  projectId: string
  sourceId: string
  /** The pages or slides that match. */
  parts?: readonly number[]
  terms: readonly string[]
}) {
  const source = useQuery(api.sources.getSource, {
    projectId: projectId as Id<"projects">,
    sourceId: sourceId as Id<"sources">,
  })
  const text = useMemo(() => textAround(source?.extractedText ?? "", terms), [source?.extractedText, terms])
  if (source === undefined) return <PreviewLoading />
  if (!source) return <PreviewNote>This file has gone.</PreviewNote>
  const url = `/api/sources/file?projectId=${encodeURIComponent(projectId)}&sourceId=${encodeURIComponent(sourceId)}&inline=1`
  const viewer = originalViewer({
    mimeType: source.mimeType,
    filename: source.filename,
    fileUrl: source.relativeKey ? url : undefined,
    textLength: source.extractedText?.length ?? 0,
  })
  if (viewer === "pdf") return <PdfPreview url={url} pages={parts} terms={terms} />
  if (viewer === "slides") return <SlidesPreview url={url} slides={parts} />
  if (!text.trim())
    return <PreviewNote>{source.summary || "This file has no text to show here."}</PreviewNote>
  if (viewer) return <Markdown text={text} />
  return CODE.test(source.filename) ? (
    <pre className="overflow-x-auto rounded-xl bg-muted p-4 font-mono text-sm leading-[1.6] whitespace-pre-wrap [overflow-wrap:anywhere]">
      {text}
    </pre>
  ) : (
    <pre className="font-sans text-[17px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</pre>
  )
}

/** Kept in one place, so a file with no matching pages isn't read again each time search redraws. */
const NO_PARTS: readonly number[] = []
