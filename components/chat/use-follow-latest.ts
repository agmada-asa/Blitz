"use client"

/**
 * Decides when a conversation scrolls by itself. A message the learner sends
 * goes to the top of the screen once, with room kept under it, and its reply is
 * then written downwards without moving anything, so it can be read from its
 * start. Only the button over the composer goes to the end and follows from
 * there. `chat-workspace` owns the scroller and says when a message was sent or
 * another chat opened.
 */

import { useCallback, useLayoutEffect, useRef, useState, type MouseEvent } from "react"

import { isTypingTarget } from "@/hooks/use-quiz-shortcuts"
import { letLineGo, putHeldLineBack } from "@/lib/client/hold-line"
import { prefersStill } from "@/lib/client/motion"
import { springTowards } from "@/lib/client/section-reveal"
import { SPACE_ABOVE, viewTop } from "@/lib/client/view-top"

/** How far from the end, in pixels, still counts as reading the newest message. */
const NEAR_END = 96

/** How long following the end takes to cover most of what is left, in milliseconds. */
const GLIDE_MS = 110

/** The most screens glided past. From further away, the rest is skipped first. */
const GLIDE_SCREENS = 1.2

/** The time a frame may stand for, in milliseconds, so a late one doesn't leap. */
const FRAME_MS = { least: 8, most: 48 }

/** The most of the screen a message at the top may take, so that a long one still leaves its reply in view. */
const MOST_OF_SCREEN = 0.4

/** How long the chat and the word that a message was sent may come apart, in milliseconds. Either can be first. */
const SENT_WITHIN_MS = 5_000

/** A scroll the conversation is making, to the end or to a message. */
type Glide = {
  top: number
  /** In pixels a second, for one to a message. */
  speed: number
  at: number
  /** The message it goes to; without one it goes to the end. */
  question?: string
}

/** The learner's newest message, and what has been done about it. */
type Arrival = {
  id: string
  at: number
  /** Whether it is settled if this is what was sent from here. */
  claimed: boolean
}

/** Measures how much of a scroller is still below what is on screen, in pixels. */
function distanceFromEnd(scroller: HTMLElement): number {
  return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
}

/** Finds one of the learner's messages. `MessageRow` marks each with its ID. */
function questionRow(scroller: HTMLElement, id: string): HTMLElement | undefined {
  return [...scroller.querySelectorAll<HTMLElement>("[data-sent-message]")].find(
    ({ dataset }) => dataset.sentMessage === id
  )
}

/** Works out where the scroller is with a message at its top, or with the end of one that is too long for that. */
function topFor(scroller: HTMLElement, row: HTMLElement): number {
  const view = viewTop(scroller)
  const { top, bottom } = row.getBoundingClientRect()
  const most = (scroller.getBoundingClientRect().bottom - view) * MOST_OF_SCREEN
  return Math.max(0, Math.round(scroller.scrollTop + Math.max(top - SPACE_ABOVE, bottom - most) - view))
}

/**
 * Keeps a conversation where it is being read.
 *
 * @param count - Messages in the conversation; 0 while it loads or is empty.
 * @param latest - Text of the newest one, which grows as it is written.
 * @param question - ID of the learner's newest message.
 * @param writing - Whether the newest message is a reply still being written.
 * @param beside - Whether something else on the page scrolls too, such as a lesson the chat is beside.
 * @returns The scroller's ref and handlers, and ways to go to what was sent and to the end. The
 *   messages must be the last thing in the scroller's first child, whose `min-height` this sets.
 */
export function useFollowLatest(
  count: number,
  latest: string | undefined,
  question: string | undefined,
  writing: boolean,
  beside = false
) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const [scrolledUp, setScrolledUp] = useState(false)
  /** Whether new content takes the reader with it, which only going to the end asks for. */
  const followingRef = useRef(false)
  const lastTopRef = useRef(0)
  /** Whether the end was on screen, as of before the newest content arrived. */
  const atEndRef = useRef(false)
  /** Whether the chat is out of sight, when it can't be scrolled. */
  const hiddenRef = useRef(false)
  /** Where a jump to a message set off from, while it is still moving. */
  const jumpFromRef = useRef<number>(undefined)
  const glideRef = useRef<Glide>(undefined)
  /** How many messages there were, and which was the learner's newest. */
  const shownRef = useRef<{ count: number; question: string | undefined }>({ count: 0, question: undefined })
  const arrivalRef = useRef<Arrival>(undefined)
  /** When a message was sent that the chat doesn't show yet. */
  const sentAtRef = useRef<number>(undefined)
  /** The message that has room kept under it. */
  const roomRef = useRef<string>(undefined)
  /** A message to go to once the chat is back in sight. */
  const waitingRef = useRef<string>(undefined)

  /** Measures how much of the conversation is below what is on screen, leaving out the room kept under a message. */
  const measureBelow = useCallback((scroller: HTMLElement): number => {
    const left = distanceFromEnd(scroller)
    const section = scroller.firstElementChild
    const messages = roomRef.current ? section?.lastElementChild : undefined
    if (!section || !messages) return left
    const padding = parseFloat(getComputedStyle(section).paddingBottom) || 0
    const spare = section.getBoundingClientRect().bottom - padding - messages.getBoundingClientRect().bottom
    return left - Math.max(0, spare)
  }, [])

  /** Keeps enough under the message for it to be at the top before its reply is long enough. */
  const keepRoom = useCallback((scroller: HTMLElement): void => {
    const section = scroller.firstElementChild as HTMLElement | null
    const row = roomRef.current && questionRow(scroller, roomRef.current)
    if (!section) return
    if (!row) {
      roomRef.current = undefined
      section.style.minHeight = ""
      return
    }
    if (!scroller.clientHeight) return
    // The composer and the space behind the header scroll along with the messages.
    const around = scroller.scrollHeight - section.offsetHeight
    const height = Math.max(0, Math.ceil(topFor(scroller, row) + scroller.clientHeight - around))
    // Rounding can differ by a pixel part way through a scroll, which would change it over and over.
    if (Math.abs(height - (parseFloat(section.style.minHeight) || 0)) > 1) section.style.minHeight = `${height}px`
  }, [])

  /** Glides to a message, or to the end, wherever that has moved to by the time it gets there. */
  const glideTo = useCallback((question?: string): void => {
    const scroller = scrollerRef.current
    if (!scroller) return
    // One already on its way there needs no telling.
    if (glideRef.current && glideRef.current.question === question) return
    glideRef.current = undefined
    letLineGo(scroller)
    /** Finds where it is going now. Nowhere, when its message has gone. */
    const aim = (): number => {
      const end = scroller.scrollHeight - scroller.clientHeight
      if (question === undefined) return end
      const row = questionRow(scroller, question)
      return row ? Math.min(end, topFor(scroller, row)) : scroller.scrollTop
    }
    const left = aim() - scroller.scrollTop
    if (Math.abs(left) < 1 || !scroller.clientHeight || prefersStill()) {
      scroller.scrollTo({ top: aim(), behavior: "auto" })
      return
    }
    const furthest = scroller.clientHeight * GLIDE_SCREENS
    if (Math.abs(left) > furthest) scroller.scrollTop += left - Math.sign(left) * furthest
    const glide: Glide = { top: scroller.scrollTop, speed: 0, at: performance.now(), question }
    glideRef.current = glide
    const step = (): void => {
      if (glideRef.current !== glide) return
      const now = performance.now()
      const passed = Math.min(FRAME_MS.most, Math.max(FRAME_MS.least, now - glide.at))
      glide.at = now
      // The browser moves it too, when what is above gets shorter. Its own rounding isn't that.
      if (Math.abs(scroller.scrollTop - glide.top) > 2) glide.top = scroller.scrollTop
      const target = aim()
      if (Math.abs(target - glide.top) < 1 && Math.abs(glide.speed) < 8) {
        glideRef.current = undefined
        scroller.scrollTo({ top: target, behavior: "auto" })
        return
      }
      if (question === undefined)
        // Covers part of what is left, so it slows down as it arrives.
        glide.top += (target - glide.top) * (1 - Math.exp(-passed / GLIDE_MS))
      else {
        const moved = springTowards(target, { position: glide.top, speed: glide.speed }, passed / 1_000)
        glide.top = moved.position
        glide.speed = moved.speed
      }
      scroller.scrollTop = glide.top
      window.requestAnimationFrame(step)
    }
    window.requestAnimationFrame(step)
  }, [])

  /** Leaves the reader where they are. */
  const stop = useCallback((): void => {
    glideRef.current = undefined
    followingRef.current = false
  }, [])

  /** Takes the learner's message to the top, with room under it for its reply. */
  const takeToTop = useCallback(
    (id: string): void => {
      const scroller = scrollerRef.current
      if (!scroller) return
      followingRef.current = false
      jumpFromRef.current = undefined
      if (!scroller.clientHeight) {
        waitingRef.current = id
        return
      }
      roomRef.current = id
      keepRoom(scroller)
      glideTo(id)
      setScrolledUp(false)
    },
    [keepRoom, glideTo]
  )

  /** Notes where the reader is, without moving them. */
  const onScroll = useCallback((): void => {
    const scroller = scrollerRef.current
    // Out of sight, as behind a panel's other tab, there is no position to read.
    if (!scroller?.clientHeight) return
    const movedUp = scroller.scrollTop < lastTopRef.current
    lastTopRef.current = scroller.scrollTop
    const away = measureBelow(scroller) > NEAR_END
    atEndRef.current = !away
    const glide = glideRef.current
    // Following only ever goes down, so going up is the reader.
    if (glide && (glide.question !== undefined || !(away && movedUp))) {
      setScrolledUp(false)
      return
    }
    glideRef.current = undefined
    setScrolledUp(away)
    if (away && movedUp) followingRef.current = false
  }, [measureBelow])

  // Before the browser paints, or reports scrolling that the new content itself caused.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    const before = shownRef.current
    shownRef.current = { count, question }
    if (!count) {
      // Another chat is loading, or this one is new and empty.
      glideRef.current = undefined
      keepRoom(scroller)
    } else if (question && question !== before.question) {
      const sent = sentAtRef.current
      const fromHere = sent !== undefined && performance.now() - sent < SENT_WITHIN_MS
      sentAtRef.current = undefined
      // One that was there as the chat opened wasn't sent just now: a new chat says so before it shows anything.
      arrivalRef.current = { id: question, at: performance.now(), claimed: fromHere || !before.count }
      // One that wasn't just sent from here, such as one from the queue, leaves anyone still reading where they are.
      if (fromHere || (before.count > 0 && before.question && atEndRef.current)) takeToTop(question)
    } else if (followingRef.current && writing && jumpFromRef.current === undefined) glideTo()
    onScroll()
  }, [count, latest, question, writing, onScroll, keepRoom, glideTo, takeToTop])

  // Gliding and the reader would otherwise pull against each other a few pixels at a time, and the
  // glide would win. Going up a little is enough to stop following; scrolling at all stops a glide to a message.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller || !count) return
    let touchY = 0
    const toMessage = (): boolean => glideRef.current?.question !== undefined
    const onWheel = (event: WheelEvent): void => {
      if (toMessage() || (event.deltaY < 0 && scroller.scrollTop > 0)) stop()
    }
    const onTouchStart = (event: TouchEvent): void => {
      touchY = event.touches[0]?.clientY ?? 0
    }
    const onTouchMove = (event: TouchEvent): void => {
      const moved = (event.touches[0]?.clientY ?? 0) - touchY
      if (moved > 4 || (toMessage() && moved < -4)) stop()
    }
    /** Lets go when the scroll bar is taken hold of, which is the only part that is the scroller's own. */
    const onPointerDown = (event: PointerEvent): void => {
      if (event.target === scroller && toMessage()) stop()
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      const { key, target } = event
      const up = key === "ArrowUp" || key === "PageUp" || key === "Home" || (key === " " && event.shiftKey)
      const down = key === "ArrowDown" || key === "PageDown" || key === "End" || key === " "
      if (!(up && scroller.scrollTop > 0) && !(down && toMessage())) return
      if (event.defaultPrevented || isTypingTarget(target)) return
      // With nothing in focus they scroll the page, which is this chat unless it is beside something.
      const isHere = target === document.body ? !beside : target instanceof Node && scroller.contains(target)
      if (isHere) stop()
    }
    window.addEventListener("keydown", onKeyDown)
    scroller.addEventListener("wheel", onWheel, { passive: true })
    scroller.addEventListener("touchstart", onTouchStart, { passive: true })
    scroller.addEventListener("touchmove", onTouchMove, { passive: true })
    scroller.addEventListener("pointerdown", onPointerDown, { passive: true })
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      scroller.removeEventListener("wheel", onWheel)
      scroller.removeEventListener("touchstart", onTouchStart)
      scroller.removeEventListener("touchmove", onTouchMove)
      scroller.removeEventListener("pointerdown", onPointerDown)
    }
  }, [count, beside, stop])

  // Catches what the text above doesn't show: thoughts and tool activity making the reply taller, the
  // window changing size, and a chat coming back into sight.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    let height = scroller.clientHeight
    const observer = new ResizeObserver(() => {
      const wasHidden = hiddenRef.current
      hiddenRef.current = !scroller.clientHeight
      if (hiddenRef.current) {
        // A jump stops there without saying so, and so does a glide.
        jumpFromRef.current = undefined
        waitingRef.current = glideRef.current?.question ?? waitingRef.current
        glideRef.current = undefined
        return
      }
      const waiting = waitingRef.current
      waitingRef.current = undefined
      if (waiting) roomRef.current = waiting
      const before = lastTopRef.current
      const taller = scroller.clientHeight > height
      height = scroller.clientHeight
      keepRoom(scroller)
      // With a pane opening beside it, the chat gets narrower and its text taller, and so does the room.
      putHeldLineBack(scroller)
      // A taller window leaves too little room for a moment, and the browser scrolls up to fit.
      if (taller && roomRef.current && !wasHidden && !glideRef.current && scroller.scrollTop < before - 1)
        scroller.scrollTop = before
      const row = waiting && questionRow(scroller, waiting)
      if (row) scroller.scrollTo({ top: topFor(scroller, row), behavior: "auto" })
      // A finished chat is left alone, as what grows there is being used.
      else if (followingRef.current && wasHidden)
        scroller.scrollTo({ top: scroller.scrollHeight, behavior: "auto" })
      else if (followingRef.current && writing) glideTo()
      onScroll()
    })
    observer.observe(scroller)
    const section = scroller.firstElementChild
    // The messages, which grow inside the scroller without resizing it, or the room kept in it.
    if (section) observer.observe(section)
    if (count && section?.lastElementChild) observer.observe(section.lastElementChild)
    return () => observer.disconnect()
  }, [count, writing, onScroll, keepRoom, glideTo])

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
      onScroll()
    }, [onScroll]),
    /** Whether a jump is still moving. */
    isJumping: useCallback((): boolean => jumpFromRef.current !== undefined, []),
    /**
     * Whether the conversation is scrolling itself, to new content or to what was sent, rather than
     * being scrolled by the reader.
     */
    isFollowing: useCallback(
      (): boolean => Boolean(glideRef.current || (followingRef.current && writing)),
      [writing]
    ),
    /**
     * Scrolls to a place in the conversation, even while a reply is written, and stays there.
     *
     * @param top - Where to put the top of the screen, in pixels from the conversation's start.
     * @param glide - Whether to scroll there in view, rather than be there at once.
     * @returns Where that will be, which is short of `top` when the conversation ends first.
     */
    jumpTo: useCallback(
      (top: number, glide = true): number => {
        const scroller = scrollerRef.current
        if (!scroller) return 0
        const end = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
        const target = Math.round(Math.min(Math.max(top, 0), end))
        stop()
        letLineGo(scroller)
        // Nothing moves when it is already there, so nothing would report landing either.
        if (Math.abs(scroller.scrollTop - target) < 1) {
          jumpFromRef.current = undefined
          return target
        }
        // Older Safari never reports where scrolling ends, so there a jump is immediate.
        const reported = glide && "onscrollend" in scroller
        jumpFromRef.current = reported ? scroller.scrollTop : undefined
        const smooth = reported && !prefersStill()
        scroller.scrollTo({ top: target, behavior: smooth ? "smooth" : "auto" })
        return target
      },
      [stop]
    ),
    /** Stops following when a click in a message opened something, such as a thought trace, that is now being read. */
    onMessageClick: useCallback(
      (event?: MouseEvent): void => {
        const opener = (event?.target as Element | undefined)?.closest("[aria-expanded]")
        if (!opener) return
        window.requestAnimationFrame(() => {
          // What opens takes a moment to reach its height, so it is known by what opened it.
          if (opener.getAttribute("aria-expanded") === "true") stop()
        })
      },
      [stop]
    ),
    /** Takes the message the learner just sent to the top, from wherever they were, once the chat shows it. */
    followSent: useCallback((): void => {
      const arrival = arrivalRef.current
      const now = performance.now()
      if (arrival && !arrival.claimed && now - arrival.at < SENT_WITHIN_MS) {
        arrival.claimed = true
        // It went there by itself when the end was on screen.
        if (roomRef.current !== arrival.id) takeToTop(arrival.id)
      } else sentAtRef.current = now
    }, [takeToTop]),
    /** Forgets the last chat's position, so the next one opens where chats do. */
    stopFollowing: useCallback((): void => {
      stop()
      jumpFromRef.current = undefined
      arrivalRef.current = undefined
      sentAtRef.current = undefined
      waitingRef.current = undefined
      roomRef.current = undefined
      shownRef.current = { count: 0, question: undefined }
      if (scrollerRef.current) keepRoom(scrollerRef.current)
    }, [stop, keepRoom]),
    /** Goes to the end, and follows a reply being written from there until the reader scrolls up. */
    scrollToLatest: useCallback((): void => {
      followingRef.current = true
      jumpFromRef.current = undefined
      glideTo()
      setScrolledUp(false)
    }, [glideTo]),
  }
}
