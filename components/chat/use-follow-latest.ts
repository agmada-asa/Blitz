"use client"

/** Keeps a conversation scrolled to its newest message while the reader is there. */

import { useCallback, useEffect, useRef, useState } from "react"

/** How far from the end, in pixels, still counts as reading the newest message. */
const NEAR_END = 96

/**
 * Follows new content only while the reader is already near the conversation's
 * end, so scrolling up to read is never interrupted.
 *
 * @param count - Messages in the conversation.
 * @param latest - Text of the newest one, which grows as it is written.
 * @returns The scroller's ref and handler, and a way back to the end.
 */
export function useFollowLatest(count: number, latest: string | undefined) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const [scrolledUp, setScrolledUp] = useState(false)
  const followNextRef = useRef(false)

  /** Tracks whether the reader is near the latest message without moving their scroll position. */
  const onScroll = useCallback((): void => {
    const scroller = scrollerRef.current
    if (!scroller) return
    const fromEnd =
      scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
    setScrolledUp(fromEnd > NEAR_END)
  }, [])

  useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    const fromEnd =
      scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
    if (followNextRef.current || fromEnd <= NEAR_END)
      scroller.scrollTo({ top: scroller.scrollHeight, behavior: "auto" })
    followNextRef.current = false
    onScroll()
  }, [count, latest, onScroll])

  return {
    scrollerRef,
    scrolledUp,
    onScroll,
    /** Goes to the next message when it arrives, for one the reader sends from further up. */
    followNext: (): void => {
      followNextRef.current = true
    },
    /** Moves the conversation to its latest content and restores automatic following. */
    scrollToLatest: (): void => {
      const scroller = scrollerRef.current
      scroller?.scrollTo({ top: scroller.scrollHeight, behavior: "smooth" })
      setScrolledUp(false)
    },
  }
}
