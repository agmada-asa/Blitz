"use client"

/**
 * Keeps a conversation scrolled to its newest message while the reader is there,
 * and takes them there when they send one. `chat-workspace` owns the scroller and
 * says when a message was sent or another chat opened.
 */

import { useCallback, useLayoutEffect, useRef, useState, type MouseEvent } from "react"

import { isTypingTarget } from "@/hooks/use-quiz-shortcuts"
import { prefersStill } from "@/lib/client/motion"

/** How far from the end, in pixels, still counts as reading the newest message. */
const NEAR_END = 96

/** How long gliding to the end takes to cover most of what is left, in milliseconds. */
const GLIDE_MS = 110

/** The most screens glided past. From further up, the rest is skipped first. */
const GLIDE_SCREENS = 1.2

/** The time a frame may stand for, in milliseconds, so a late one doesn't leap. */
const FRAME_MS = { least: 8, most: 48 }

/** Measures how much of a scroller is still below what is on screen, in pixels. */
function distanceFromEnd(scroller: HTMLElement): number {
  return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
}

/**
 * Follows new content while the reader is at the conversation's end, however
 * tall that content is, and stops as soon as they scroll up to read. It glides
 * there rather than jumping, so what is being read moves up steadily.
 *
 * Whether they were at the end is remembered from before the content arrived.
 * Measured afterwards, a message taller than `NEAR_END` would look like the
 * reader having scrolled up.
 *
 * @param count - Messages in the conversation; 0 while it loads or is empty.
 * @param latest - Text of the newest one, which grows as it is written.
 * @param writing - Whether the newest one is a reply still being written.
 * @param beside - Whether something else on the page scrolls too, such as a lesson the chat is beside.
 * @returns The scroller's ref and handlers, and ways to start and stop following. The
 *   messages must be the scroller's first child.
 */
export function useFollowLatest(count: number, latest: string | undefined, writing: boolean, beside = false) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const [scrolledUp, setScrolledUp] = useState(false)
  /** Whether new content takes the reader with it. */
  const followingRef = useRef(false)
  const lastTopRef = useRef(0)
  /** Whether the chat is out of sight, when it can't be scrolled. */
  const hiddenRef = useRef(false)
  /** Where a jump to a message set off from, while it is still moving. Until it lands, neither new content nor passing the end may take over. */
  const jumpFromRef = useRef<number>(undefined)
  /** Whether a jump went to somewhere short of the end, which is being read even if the end is close. */
  const heldRef = useRef(false)
  /** Where a glide to the end has got to, while it is moving. */
  const glideRef = useRef<{ top: number; at: number }>(undefined)
  const empty = count === 0

  /** Glides to the end, wherever that has moved to by the time it gets there. */
  const glideToEnd = useCallback((): void => {
    const scroller = scrollerRef.current
    // One already on its way needs no telling.
    if (!scroller || glideRef.current) return
    const left = distanceFromEnd(scroller)
    if (left < 1 || !scroller.clientHeight || prefersStill()) {
      scroller.scrollTo({ top: scroller.scrollHeight, behavior: "auto" })
      return
    }
    const furthest = scroller.clientHeight * GLIDE_SCREENS
    if (left > furthest) scroller.scrollTop += left - furthest
    const glide = { top: scroller.scrollTop, at: performance.now() }
    glideRef.current = glide
    /** Covers part of what is left, so it slows down as it arrives. */
    const step = (): void => {
      if (glideRef.current !== glide) return
      const now = performance.now()
      const passed = Math.min(FRAME_MS.most, Math.max(FRAME_MS.least, now - glide.at))
      glide.at = now
      // The browser moves it too, when what is above gets shorter. Its own rounding isn't that.
      if (Math.abs(scroller.scrollTop - glide.top) > 2) glide.top = scroller.scrollTop
      const end = scroller.scrollHeight - scroller.clientHeight
      if (end - glide.top < 1) {
        glideRef.current = undefined
        scroller.scrollTo({ top: scroller.scrollHeight, behavior: "auto" })
        return
      }
      glide.top += (end - glide.top) * (1 - Math.exp(-passed / GLIDE_MS))
      scroller.scrollTop = glide.top
      window.requestAnimationFrame(step)
    }
    window.requestAnimationFrame(step)
  }, [])

  /** Leaves the reader where they are, even close to the end, until they go on towards it. */
  const hold = useCallback((): void => {
    glideRef.current = undefined
    followingRef.current = false
    heldRef.current = true
  }, [])

  /** Notes where the reader is, without moving them. */
  const onScroll = useCallback((): void => {
    const scroller = scrollerRef.current
    // Out of sight, as behind a panel's other tab, there is no position to read.
    if (!scroller?.clientHeight) return
    const movedUp = scroller.scrollTop < lastTopRef.current
    const movedDown = scroller.scrollTop > lastTopRef.current
    lastTopRef.current = scroller.scrollTop
    const away = distanceFromEnd(scroller) > NEAR_END
    // Gliding there only ever goes down, so going up is the reader.
    if (glideRef.current && !(away && movedUp)) {
      setScrolledUp(false)
      return
    }
    glideRef.current = undefined
    setScrolledUp(away)
    // A chat that is still loading has no end to be at yet, and a jump isn't reading until it lands.
    if (empty || jumpFromRef.current !== undefined) return
    // Where a jump landed, only going on towards the end is asking to follow it.
    if (heldRef.current && !away && !movedDown) return
    heldRef.current = false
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
      jumpFromRef.current === undefined &&
      !heldRef.current &&
      (followingRef.current || distanceFromEnd(scroller) <= NEAR_END)
    )
      glideToEnd()
    onScroll()
  }, [count, latest, onScroll, glideToEnd])

  // Gliding and the reader would otherwise pull against each other a few pixels at a time, and the
  // glide would win. Going up a little is enough to stop it.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller || !writing) return
    let touchY = 0
    const onWheel = (event: WheelEvent): void => {
      if (event.deltaY < 0 && scroller.scrollTop > 0) hold()
    }
    const onTouchStart = (event: TouchEvent): void => {
      touchY = event.touches[0]?.clientY ?? 0
    }
    const onTouchMove = (event: TouchEvent): void => {
      if ((event.touches[0]?.clientY ?? 0) - touchY > 4) hold()
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      const { key, target } = event
      const up = key === "ArrowUp" || key === "PageUp" || key === "Home" || (key === " " && event.shiftKey)
      if (!up || event.defaultPrevented || isTypingTarget(target) || scroller.scrollTop <= 0) return
      // With nothing in focus they scroll the page, which is this chat unless it is beside something.
      const isHere = target === document.body ? !beside : target instanceof Node && scroller.contains(target)
      if (isHere) hold()
    }
    window.addEventListener("keydown", onKeyDown)
    scroller.addEventListener("wheel", onWheel, { passive: true })
    scroller.addEventListener("touchstart", onTouchStart, { passive: true })
    scroller.addEventListener("touchmove", onTouchMove, { passive: true })
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      scroller.removeEventListener("wheel", onWheel)
      scroller.removeEventListener("touchstart", onTouchStart)
      scroller.removeEventListener("touchmove", onTouchMove)
    }
  }, [writing, beside, hold])

  // Catches what the text above doesn't show: thoughts and tool activity making the reply taller, and
  // a chat coming back into sight. A finished chat is left alone, as what grows there is being used.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    const observer = new ResizeObserver(() => {
      const wasHidden = hiddenRef.current
      hiddenRef.current = !scroller.clientHeight
      if (hiddenRef.current) {
        // A jump stops there without saying so.
        jumpFromRef.current = undefined
        glideRef.current = undefined
        return
      }
      if (followingRef.current && wasHidden)
        scroller.scrollTo({ top: scroller.scrollHeight, behavior: "auto" })
      else if (followingRef.current && writing) glideToEnd()
      onScroll()
    })
    observer.observe(scroller)
    // The messages, which grow inside the scroller without resizing it.
    if (scroller.firstElementChild) observer.observe(scroller.firstElementChild)
    return () => observer.disconnect()
  }, [writing, onScroll, glideToEnd])

  /** Goes to the end and follows from there, bringing in a message that hasn't been drawn yet. */
  const follow = useCallback((): void => {
    followingRef.current = true
    jumpFromRef.current = undefined
    heldRef.current = false
    glideToEnd()
    setScrolledUp(false)
  }, [glideToEnd])

  return {
    scrollerRef,
    scrolledUp,
    onScroll,
    /** Notes that a jump has landed, or that the reader took over from it. */
    onScrollEnd: useCallback((): void => {
      const scroller = scrollerRef.current
      const from = jumpFromRef.current
      if (!scroller || from === undefined) return
      // Following a reply scrolls too, and the end of that can be reported just after a jump sets off.
      if (Math.abs(scroller.scrollTop - from) < 1) return
      jumpFromRef.current = undefined
      if (distanceFromEnd(scroller) < 1) heldRef.current = false
      onScroll()
    }, [onScroll]),
    /** Whether a jump is still moving. */
    isJumping: useCallback((): boolean => jumpFromRef.current !== undefined, []),
    /**
     * Whether the conversation is scrolling itself to new content, rather than being scrolled by the
     * reader. Between sending a message and its reply starting, being put at the very end says so.
     */
    isFollowing: useCallback((): boolean => {
      const scroller = scrollerRef.current
      return Boolean(
        scroller &&
          followingRef.current &&
          (writing || glideRef.current || distanceFromEnd(scroller) < 1)
      )
    }, [writing]),
    /**
     * Scrolls to a place in the conversation, even while a reply is written. Unless that is the end,
     * following stops until the reader goes on towards it.
     *
     * @param top - Where to put the top of the screen, in pixels from the conversation's start.
     * @param glide - Whether to scroll there in view, rather than be there at once.
     * @returns Where that will be, which is short of `top` when the conversation ends first.
     */
    jumpTo: useCallback((top: number, glide = true): number => {
      const scroller = scrollerRef.current
      if (!scroller) return 0
      const end = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
      const target = Math.round(Math.min(Math.max(top, 0), end))
      glideRef.current = undefined
      heldRef.current = end - target >= 1
      if (heldRef.current) followingRef.current = false
      // Nothing moves when it is already there, so nothing would report landing either.
      if (Math.abs(scroller.scrollTop - target) < 1) {
        jumpFromRef.current = undefined
        return target
      }
      followingRef.current = false
      // Older Safari never reports where scrolling ends, so there a jump is immediate.
      const reported = glide && "onscrollend" in scroller
      jumpFromRef.current = reported ? scroller.scrollTop : undefined
      const smooth =
        reported && !window.matchMedia("(prefers-reduced-motion: reduce)").matches
      scroller.scrollTo({ top: target, behavior: smooth ? "smooth" : "auto" })
      return target
    }, []),
    /** Stops following when a click in a message opened something, such as a thought trace, that is now being read. */
    onMessageClick: useCallback(
      (event?: MouseEvent): void => {
        const opener = (event?.target as Element | undefined)?.closest("[aria-expanded]")
        window.requestAnimationFrame(() => {
          const scroller = scrollerRef.current
          if (!scroller) return
          // What opens takes a moment to reach its height, so it is known by what opened it.
          if (writing && opener?.getAttribute("aria-expanded") === "true") hold()
          else if (!glideRef.current && distanceFromEnd(scroller) > NEAR_END)
            followingRef.current = false
        })
      },
      [writing, hold]
    ),
    /** Goes to the message the reader just sent, from wherever they were reading. */
    followSent: follow,
    /** Forgets the last chat's position, so the next one opens where chats do. */
    stopFollowing: useCallback((): void => {
      followingRef.current = false
      jumpFromRef.current = undefined
      heldRef.current = false
      glideRef.current = undefined
    }, []),
    /** Moves the conversation to its latest content and restores automatic following. */
    scrollToLatest: follow,
  }
}
