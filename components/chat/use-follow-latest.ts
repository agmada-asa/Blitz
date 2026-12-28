"use client"

/**
 * Keeps a conversation scrolled to its newest message while the reader is there,
 * and takes them there when they send one. `chat-workspace` owns the scroller and
 * says when a message was sent or another chat opened.
 */

import { useCallback, useLayoutEffect, useRef, useState } from "react"

/** How far from the end, in pixels, still counts as reading the newest message. */
const NEAR_END = 96

/** Measures how much of a scroller is still below what is on screen, in pixels. */
function distanceFromEnd(scroller: HTMLElement): number {
  return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
}

/**
 * Follows new content while the reader is at the conversation's end, however
 * tall that content is, and stops as soon as they scroll up to read.
 *
 * Whether they were at the end is remembered from before the content arrived.
 * Measured afterwards, a message taller than `NEAR_END` would look like the
 * reader having scrolled up.
 *
 * @param count - Messages in the conversation; 0 while it loads or is empty.
 * @param latest - Text of the newest one, which grows as it is written.
 * @param writing - Whether the newest one is a reply still being written.
 * @returns The scroller's ref and handlers, and ways to start and stop following. The
 *   messages must be the scroller's first child.
 */
export function useFollowLatest(count: number, latest: string | undefined, writing: boolean) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const [scrolledUp, setScrolledUp] = useState(false)
  /** Whether new content takes the reader with it. */
  const followingRef = useRef(false)
  const lastTopRef = useRef(0)
  /** Whether the chat is out of sight, when it can't be scrolled. */
  const hiddenRef = useRef(false)
  /** Whether a jump to a message is still moving, when neither new content nor passing the end may take over. */
  const jumpingRef = useRef(false)
  const empty = count === 0

  /** Notes where the reader is, without moving them. */
  const onScroll = useCallback((): void => {
    const scroller = scrollerRef.current
    // Out of sight, as behind a panel's other tab, there is no position to read.
    if (!scroller?.clientHeight) return
    const movedUp = scroller.scrollTop < lastTopRef.current
    lastTopRef.current = scroller.scrollTop
    const away = distanceFromEnd(scroller) > NEAR_END
    setScrolledUp(away)
    // A chat that is still loading has no end to be at yet, and a jump isn't reading until it lands.
    if (empty || jumpingRef.current) return
    // While a reply is written, only moving up is leaving: on the way down, new content can keep the end
    // out of reach. A finished chat isn't followed, so there anywhere but the end is somewhere being read.
    if (!away) followingRef.current = true
    else if (movedUp || !writing) followingRef.current = false
  }, [empty, writing])

  // Before the browser paints, or reports scrolling that the new content itself caused.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    if (
      !jumpingRef.current &&
      (followingRef.current || distanceFromEnd(scroller) <= NEAR_END)
    )
      scroller.scrollTo({ top: scroller.scrollHeight, behavior: "auto" })
    onScroll()
  }, [count, latest, onScroll])

  // Catches what the text above doesn't show: thoughts and tool activity making the reply taller, and
  // a chat coming back into sight. A finished chat is left alone, as what grows there is being used.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    const observer = new ResizeObserver(() => {
      const wasHidden = hiddenRef.current
      hiddenRef.current = !scroller.clientHeight
      if (hiddenRef.current) return
      if (followingRef.current && (writing || wasHidden))
        scroller.scrollTo({ top: scroller.scrollHeight, behavior: "auto" })
      onScroll()
    })
    observer.observe(scroller)
    // The messages, which grow inside the scroller without resizing it.
    if (scroller.firstElementChild) observer.observe(scroller.firstElementChild)
    return () => observer.disconnect()
  }, [writing, onScroll])

  /** Goes to the end and follows from there, bringing in a message that hasn't been drawn yet. */
  const follow = useCallback((behavior: ScrollBehavior): void => {
    followingRef.current = true
    jumpingRef.current = false
    const scroller = scrollerRef.current
    scroller?.scrollTo({ top: scroller.scrollHeight, behavior })
    setScrolledUp(false)
  }, [])

  return {
    scrollerRef,
    scrolledUp,
    onScroll,
    /** Notes that a jump has landed, or that the reader took over from it. */
    onScrollEnd: useCallback((): void => {
      if (!jumpingRef.current) return
      jumpingRef.current = false
      onScroll()
    }, [onScroll]),
    /** Whether a jump is still moving. */
    isJumping: useCallback((): boolean => jumpingRef.current, []),
    /**
     * Scrolls to a place in the conversation and stops following, even while a reply is written.
     *
     * @param top - Where to put the top of the screen, in pixels from the conversation's start.
     * @returns Where that will be, which is short of `top` when the conversation ends first.
     */
    jumpTo: useCallback((top: number): number => {
      const scroller = scrollerRef.current
      if (!scroller) return 0
      const end = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
      const target = Math.round(Math.min(Math.max(top, 0), end))
      // Nothing moves when it is already there, so nothing would report landing either.
      if (Math.abs(scroller.scrollTop - target) < 1) return target
      followingRef.current = false
      // Older Safari never reports where scrolling ends, so there a jump is immediate.
      jumpingRef.current = "onscrollend" in scroller
      const smooth =
        jumpingRef.current && !window.matchMedia("(prefers-reduced-motion: reduce)").matches
      scroller.scrollTo({ top: target, behavior: smooth ? "smooth" : "auto" })
      return target
    }, []),
    /** Stops following when a click in a message opened something, such as a thought trace, that is now being read. */
    onMessageClick: useCallback((): void => {
      window.requestAnimationFrame(() => {
        const scroller = scrollerRef.current
        if (scroller && distanceFromEnd(scroller) > NEAR_END) followingRef.current = false
      })
    }, []),
    /** Goes to the message the reader just sent, from wherever they were reading. */
    followSent: useCallback((): void => follow("auto"), [follow]),
    /** Forgets the last chat's position, so the next one opens where chats do. */
    stopFollowing: useCallback((): void => {
      followingRef.current = false
      jumpingRef.current = false
    }, []),
    /** Moves the conversation to its latest content and restores automatic following. */
    scrollToLatest: useCallback((): void => follow("smooth"), [follow]),
  }
}
