"use client"

/**
 * Follows how far the learner has scrolled through the parts of a page, for the
 * page header's line. The place changes on every frame of a scroll, so it is
 * kept outside React's state: only the line redraws, not the lesson or exam
 * around it.
 */

import { useEffect, useState, type RefObject } from "react"

import { readingProgress } from "@/lib/reading-progress"

/** How much of each part has been read, by its key, and a way to hear when it changes. */
export type ReadingProgress = {
  /** Calls `listener` after each change until the function it returns is called. */
  subscribe: (listener: () => void) => () => void
  /** The share of each part read, from 0 to 1. A part that isn't on the page is missing. */
  read: () => ReadonlyMap<string, number>
}

/** What nothing has been read of, the same map each time so nothing redraws for it. */
const NOTHING_READ: ReadonlyMap<string, number> = new Map()

/** Stands in for a page's reading progress where its line follows something else. */
export const NO_READING: ReadingProgress = { subscribe: () => () => {}, read: () => NOTHING_READ }

/** Makes a place to keep reading progress, with `write` to change it. */
function createReadingProgress(): ReadingProgress & { write: (next: ReadonlyMap<string, number>) => void } {
  const listeners = new Set<() => void>()
  let current = NOTHING_READ
  return {
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    read: () => current,
    write: (next) => {
      if (next.size === current.size && [...next].every(([key, share]) => current.get(key) === share)) return
      current = next
      for (const listener of listeners) listener()
    },
  }
}

/** Finds what scrolls an element: the nearest scrolling box around it, or the page itself. */
function scrollerOf(element: HTMLElement): Element {
  for (let box = element.parentElement; box && box !== document.body; box = box.parentElement)
    if (/auto|scroll/.test(getComputedStyle(box).overflowY)) return box
  return document.scrollingElement ?? document.documentElement
}

/**
 * Measures the parts of a page and returns how much of each has been read.
 * @param root Holds the parts, and ends where the last one does.
 * @param idPrefix What comes before a part's key in its element's `id`.
 */
function measure(root: HTMLElement, keys: readonly string[], idPrefix: string): Map<string, number> {
  const scroller = scrollerOf(root)
  const { scrollTop } = scroller
  const screenTop = scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top
  /** Turns a place on screen into one from the top of what scrolls. */
  const place = (y: number) => y - screenTop + scrollTop
  const header = root.closest("[data-page]")?.querySelector("[data-page-header]")
  return readingProgress({
    scrollTop,
    height: scroller.clientHeight,
    scrollHeight: scroller.scrollHeight,
    covered: Math.max(0, (header?.getBoundingClientRect().bottom ?? 0) - screenTop),
    parts: keys.flatMap((key) => {
      const part = document.getElementById(idPrefix + key)
      return part && root.contains(part) ? [{ key, top: place(part.getBoundingClientRect().top) }] : []
    }),
    end: place(root.getBoundingClientRect().bottom),
  })
}

/**
 * Follows the learner's place in a page. It measures again when the page
 * scrolls, is resized, or its contents grow, and keeps the last place while the
 * page is hidden behind another tab.
 * @param rootRef Holds the parts, and ends where the last one does. It has to be
 *   on the page for as long as the component is.
 * @param keys The parts' keys, which match the line's segments.
 * @param idPrefix What comes before a part's key in its element's `id`.
 * @returns What the page's header takes as `reading`, the same object each time.
 */
export function useReadingProgress(
  rootRef: RefObject<HTMLElement | null>,
  keys: readonly string[],
  idPrefix: string
): ReadingProgress {
  const [progress] = useState(createReadingProgress)
  // A new array with the same keys doesn't start over.
  const joined = JSON.stringify(keys)
  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const parts = JSON.parse(joined) as string[]
    let frame = 0
    /** Measures once in the next frame, however many things changed before it. */
    function later(): void {
      frame ||= requestAnimationFrame(() => {
        frame = 0
        if (root!.getClientRects().length) progress.write(measure(root!, parts, idPrefix))
      })
    }
    /** Ignores scrolling in anything that doesn't hold the page, such as a chat beside it. */
    function onScroll({ target }: Event): void {
      if (target instanceof Node && target.contains(root)) later()
    }
    // What scrolls differs with the window's width, and scrolling is only heard on its way down.
    document.addEventListener("scroll", onScroll, { capture: true, passive: true })
    window.addEventListener("resize", later)
    // Hears the contents grow, and a tab being shown again. It also reports once at the start.
    const sizes = new ResizeObserver(later)
    sizes.observe(root)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener("scroll", onScroll, { capture: true })
      window.removeEventListener("resize", later)
      sizes.disconnect()
    }
  }, [rootRef, joined, idPrefix, progress])
  return progress
}
