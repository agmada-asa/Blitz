"use client"

/** Shows a PowerPoint presentation, which `lib/client/pptx-slides.ts` reads in the browser. */

import { useCallback, useEffect, useMemo, useRef } from "react"

import { Slide } from "@/components/ui/slide"
import { PageStageView } from "@/components/viewer/page-stage"
import { useFile, ViewerError } from "@/components/viewer/use-file"
import { useViewerRoom } from "@/components/viewer/viewer-context"
import { ViewerFailed, ViewerLoading } from "@/components/viewer/viewer-notes"
import { arriveAt, findRanges } from "@/lib/client/find-text"
import type { PageStage } from "@/lib/client/page-stage"
import { parsePptx, SlideDeckError, type SlideDeck, type SlideParagraph } from "@/lib/client/pptx-slides"
import { clearQuoteHighlight, highlightQuote } from "@/lib/client/source-highlight"
import { linkedWordsMatcher } from "@/lib/search"
import { quoteMatchSpans } from "@/lib/source-viewers"

/** Reads a presentation, passing on what it says about one it can't. */
function readDeck(bytes: Uint8Array): SlideDeck {
  try {
    return parsePptx(bytes)
  } catch (error) {
    throw error instanceof SlideDeckError ? new ViewerError(error.message) : error
  }
}

/** Returns a slide's text, a run at a time. */
function wordsOn(slide: SlideDeck["slides"][number]): string[] {
  const from = (paragraphs: SlideParagraph[]) => paragraphs.flatMap(({ runs }) => runs.map(({ text }) => text))
  return slide.shapes.flatMap((shape) =>
    shape.kind === "image"
      ? []
      : shape.kind === "table"
        ? shape.rows.flatMap((row) => row.flatMap((cell) => from(cell.paragraphs)))
        : from(shape.paragraphs)
  )
}

/**
 * Finds the slide to open at when only the words on it are known: the one with
 * the most of them.
 * @returns Its place in the deck, or the first when none has any.
 */
function slideWith(deck: SlideDeck, quote: string, words: string | undefined): number {
  const matcher = linkedWordsMatcher(words)
  let best = 0
  let most = 0
  deck.slides.forEach((slide, index) => {
    const pieces = wordsOn(slide)
    const matched = quote.trim()
      ? quoteMatchSpans(pieces, quote).reduce((total, { start, end }) => total + end - start, 0)
      : matcher
        ? new Set([...pieces.join(" ").matchAll(matcher)].map(([word]) => word.toLowerCase())).size
        : 0
    if (matched <= most) return
    most = matched
    best = index
  })
  return best
}

/**
 * Renders the slides.
 * @param url The route serving the `.pptx`.
 */
export function SlidesView({ url }: { url: string }) {
  const { place } = useViewerRoom()
  const { value: deck, error, retry } = useFile(url, readDeck)
  const { page, quote = "", words } = place
  // Slides can be left out of a deck, so a slide's number isn't always its place.
  const opened = useMemo(() => {
    if (!deck) return 0
    const numbered = page ? deck.slides.findIndex(({ number }) => number === page) : -1
    return numbered >= 0 ? numbered : slideWith(deck, quote, words)
  }, [deck, page, quote, words])
  const aspects = useMemo(() => deck?.slides.map(() => 1 / deck.aspectRatio) ?? [], [deck])
  const draw = useCallback(
    (index: number, stage: PageStage) =>
      deck ? <DeckSlide deck={deck} index={index} stage={stage} opened={index === opened} /> : null,
    [deck, opened]
  )
  if (error) return <ViewerFailed message={error} onRetry={retry} />
  if (!deck) return <ViewerLoading />
  return (
    <PageStageView key={url} aspects={aspects} kind="Slide" start={opened}>
      {draw}
    </PageStageView>
  )
}

/** Draws one slide, and marks what was cited or searched for on the one the file opened at. */
function DeckSlide({
  deck,
  index,
  stage,
  opened,
}: {
  deck: SlideDeck
  index: number
  stage: PageStage
  opened: boolean
}) {
  const { place, onQuote } = useViewerRoom()
  const ref = useRef<HTMLDivElement>(null)
  const { quote, words } = place
  useEffect(() => {
    const slide = ref.current
    if (!slide || !opened) return
    /** Brings words on the slide into view. */
    const show = (range: Range) => {
      const box = slide.getBoundingClientRect()
      stage.show(index, (range.getBoundingClientRect().top - box.top) / (box.height || 1))
    }
    const range = quote?.trim() ? highlightQuote(slide, quote) : null
    if (quote?.trim()) onQuote(Boolean(range))
    if (range) show(range)
    const matcher = linkedWordsMatcher(words)
    // The slide is drawn again each time it comes near, which is no reason to go back to it.
    if (matcher && !stage.moved) {
      const [first] = findRanges(slide, matcher, 1)
      arriveAt(slide, matcher, { scroller: stage.box, scrollTo: () => show(first) })
    }
    return clearQuoteHighlight
  }, [opened, quote, words, index, stage, onQuote])
  return (
    <div ref={ref} className="viewer-paper" data-words="">
      <Slide deck={deck} slide={deck.slides[index]} />
    </div>
  )
}
