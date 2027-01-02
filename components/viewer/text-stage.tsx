"use client"

/**
 * The scrolling page that anything made of text is shown on: notes, code,
 * captions, notebooks, Word documents and tables. It starts below whatever
 * covers the top of the file, and zooms with a pinch (`lib/client/text-zoom.ts`).
 */

import { useEffect, useEffectEvent, useLayoutEffect, useRef, type ReactNode, type Ref } from "react"

import { BARS_MS, useViewerRoom } from "@/components/viewer/viewer-context"
import { assignRef } from "@/lib/assign-ref"
import { arriveAt } from "@/lib/client/find-text"
import { play } from "@/lib/client/motion"
import { clearQuoteHighlight, highlightQuote, scrollRangeIntoView } from "@/lib/client/source-highlight"
import { TextZoom } from "@/lib/client/text-zoom"
import { linkedWordsMatcher } from "@/lib/search"
import { cn } from "@/lib/utils"

/**
 * Renders the page.
 * @param whole Set for a table, which grows as a whole and has its edges clear of what covers the file.
 * @param ref The scrolling box.
 * @param onScroll Called as it scrolls, or changes size.
 * @param className Added to the text, such as how wide it may be.
 */
export function TextStage({
  ref,
  whole = false,
  label,
  className,
  onScroll,
  children,
}: {
  ref?: Ref<HTMLDivElement>
  whole?: boolean
  label: string
  className?: string
  onScroll?: () => void
  children: ReactNode
}) {
  const { controls, top, phone, onTap } = useViewerRoom()
  const boxRef = useRef<HTMLDivElement>(null)
  const textRef = useRef<HTMLDivElement>(null)
  const isPhone = useEffectEvent(() => phone)
  const tapped = useEffectEvent(() => onTap())
  const scrolled = useEffectEvent(() => onScroll?.())

  useEffect(() => {
    const box = boxRef.current
    const text = textRef.current
    if (!box || !text) return
    const zoom = new TextZoom(box, text, {
      whole,
      phone: () => isPhone(),
      onTap: () => tapped(),
      onScale: (scale) => {
        controls.scaled(scale)
        scrolled()
      },
    })
    const detach = controls.attach({ zoomTo: (scale) => zoom.zoomTo(scale) })
    const observer = new ResizeObserver(() => scrolled())
    observer.observe(box)
    return () => {
      observer.disconnect()
      detach()
      zoom.stop()
      // What comes next opens at its own size.
      text.style.zoom = ""
      text.style.removeProperty("--text-scale")
    }
  }, [controls, whole])

  // The words stay where they are as the phone's bars go and come back, except at the
  // very top, where they move along with the header.
  const topRef = useRef(top)
  useLayoutEffect(() => {
    const box = boxRef.current
    const moved = top - topRef.current
    topRef.current = top
    if (!box || !moved || whole) return
    if (box.scrollTop > 2) box.scrollTop += moved
    else if (textRef.current)
      play(textRef.current, [{ transform: `translateY(${-moved}px)` }, { transform: "none" }], { duration: BARS_MS })
  }, [top, whole])

  return (
    <div
      ref={(element) => {
        boxRef.current = element
        return assignRef(ref, element)
      }}
      tabIndex={0}
      role="region"
      aria-label={label}
      className={cn("viewer-scroller", whole ? "viewer-table" : "viewer-text")}
      onScroll={onScroll}
    >
      <div ref={textRef} className={className}>
        {children}
      </div>
    </div>
  )
}

/**
 * Marks a cited passage and lights up words that were searched for, once the
 * text is there, and goes to them.
 * @param read Finds the element the text is in.
 * @param ready Whether it has been drawn.
 */
export function useTextPlace(read: () => HTMLElement | null | undefined, ready = true): void {
  const { place, onQuote } = useViewerRoom()
  const { quote, words } = place
  const find = useEffectEvent(read)
  const found = useEffectEvent(onQuote)
  useEffect(() => {
    const text = find()
    if (!ready || !text) return
    // A Word document is inside a shadow root, which stops `closest`.
    const root = text.getRootNode()
    const scroller = (root instanceof ShadowRoot ? root.host : text).closest<HTMLElement>(".viewer-scroller")
    if (!scroller) return
    if (quote?.trim()) {
      const range = highlightQuote(text, quote)
      if (range) scrollRangeIntoView(range, scroller)
      found(Boolean(range))
    }
    const matcher = linkedWordsMatcher(words)
    if (matcher) arriveAt(text, matcher, { scroller })
    return clearQuoteHighlight
  }, [quote, words, ready])
}
