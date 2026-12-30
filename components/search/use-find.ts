"use client"

/**
 * Finds words in the lesson or chat on the page: every match lit, one of them
 * the current one, and ways to step between them. `find-bar.tsx` draws the
 * controls. Matches are looked for again as the page changes, such as when a
 * reply is being written, without moving off the one being read.
 */

import { useCallback, useEffect, useRef, useState, type RefObject } from "react"

import { useSearchControls } from "@/components/search/search-provider"
import { clearArrived, findRanges, lightUp, phraseMatcher, showRange } from "@/lib/client/find-text"

/** How soon after the page changes its matches are looked for again, in milliseconds. */
const AGAIN_AFTER_MS = 120

/** What is found, and the ways to change it. */
export type Find = ReturnType<typeof useFind>

/**
 * Keeps one page's find bar.
 *
 * @param options.place - What is being looked through, as the bar names it.
 * @param options.rootRef - The element whose words are found.
 * @param options.bar - What holds the bar and the buttons beside it, when that is outside the page's own part. The keyboard there counts as in it.
 * @param options.main - Whether it is what the page is about, so ⌘F there finds in it wherever the keyboard is.
 * @param options.enabled - Whether there is anything to look through now. Turning it off closes the bar.
 * @param options.scrollTo - Scrolls the page, for one that has to know when it is moved.
 */
export function useFind({
  place,
  rootRef,
  bar,
  main,
  enabled,
  scrollTo,
}: {
  place: "lesson" | "chat"
  rootRef: RefObject<HTMLElement | null>
  bar?: HTMLElement | null
  main: boolean
  enabled: boolean
  scrollTo?: (top: number) => void
}) {
  const { registerFinder } = useSearchControls()
  const fieldRef = useRef<HTMLInputElement>(null)
  /** What had the keyboard before the bar opened, which gets it back. */
  const openerRef = useRef<Element | null>(null)
  const [wanted, setWanted] = useState(false)
  const [text, setText] = useState("")
  /** How many matches there are, and which is the current one, from 0. */
  const [state, setState] = useState({ count: 0, at: 0 })
  const ranges = useRef<Range[]>([])
  const current = useRef(0)
  const unlight = useRef<() => void>(() => undefined)
  const isOpen = wanted && enabled
  if (wanted && !enabled) setWanted(false)

  /** Lights the matches, with one of them as the current one. */
  const light = useCallback((at: number) => {
    unlight.current()
    current.current = at
    const now = ranges.current[at]
    const others = lightUp("found", ranges.current.filter((_, index) => index !== at))
    const one = lightUp("found-now", now ? [now] : [])
    unlight.current = () => {
      others()
      one()
    }
    setState((last) =>
      last.count === ranges.current.length && last.at === at ? last : { count: ranges.current.length, at }
    )
  }, [])

  /**
   * Looks for the words afresh.
   * @param move - Whether to go to a match: the first from where the reader is.
   */
  const look = useCallback(
    (typed: string, move: boolean) => {
      const root = rootRef.current
      const matcher = phraseMatcher(typed)
      ranges.current = root && matcher ? findRanges(root, matcher) : []
      if (!move) return light(Math.min(current.current, Math.max(0, ranges.current.length - 1)))
      const onwards = ranges.current.findIndex((range) => range.getBoundingClientRect().bottom > 80)
      light(Math.max(0, onwards))
      const now = ranges.current[current.current]
      if (now) showRange(now, undefined, scrollTo)
    },
    [light, rootRef, scrollTo]
  )

  /** Changes what is looked for. */
  const type = useCallback(
    (typed: string) => {
      setText(typed)
      look(typed, true)
    },
    [look]
  )

  /** Goes to the next match or the last one, round the ends. */
  const step = useCallback(
    (by: 1 | -1) => {
      const { length } = ranges.current
      if (!length) return
      light((current.current + by + length) % length)
      showRange(ranges.current[current.current], undefined, scrollTo)
    },
    [light, scrollTo]
  )

  /** Puts the keyboard in the bar, with what is there ready to be typed over. */
  const focus = useCallback(() => {
    fieldRef.current?.focus()
    fieldRef.current?.select()
  }, [])

  /** Opens the bar, or goes back to it. */
  const open = useCallback(() => {
    if (!isOpen) {
      openerRef.current = document.activeElement
      clearArrived()
      setText("")
      ranges.current = []
      light(0)
      setWanted(true)
    }
    focus()
  }, [focus, isOpen, light])

  /** Closes the bar, leaving the reader at the match they had got to. */
  const close = useCallback(() => {
    setWanted(false)
    const opener = openerRef.current
    if (opener instanceof HTMLElement && opener.isConnected && opener !== document.body)
      opener.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    if (!enabled) return
    return registerFinder({
      hasFocus: () =>
        [bar, rootRef.current?.closest("main")].some((part) => part?.contains(document.activeElement)),
      main,
      open,
    })
  }, [bar, enabled, main, open, registerFinder, rootRef])

  useEffect(() => {
    if (!isOpen) return
    focus()
    // Everything goes dark again with the bar.
    return () => {
      unlight.current()
      unlight.current = () => undefined
    }
  }, [focus, isOpen])

  useEffect(() => {
    const root = rootRef.current
    if (!isOpen || !root || !text.trim()) return
    let timer = 0
    const observer = new MutationObserver(() => {
      timer ||= window.setTimeout(() => {
        timer = 0
        look(text, false)
      }, AGAIN_AFTER_MS)
    })
    observer.observe(root, { childList: true, characterData: true, subtree: true })
    return () => {
      observer.disconnect()
      window.clearTimeout(timer)
    }
  }, [isOpen, look, rootRef, text])

  return { place, isOpen, text, ...state, fieldRef, open, close, focus, type, step }
}
