"use client"

/**
 * One study card: the term on the front, and the idea, an example and a line
 * from the lesson on the back. It lifts a little as it turns over. Under a
 * finger it follows the drag: left turns it, then throws it aside for the next
 * one, and right brings the previous one back.
 */

import { useLayoutEffect, useRef, type PointerEvent } from "react"

import { Markdown, plainMarkdownRenderer } from "@/components/ui/markdown"
import { play } from "@/lib/client/motion"
import { inlineMathToText } from "@/lib/math-text"
import type { RefreshCard } from "@/lib/refresh"
import { cn } from "@/lib/utils"

/** Horizontal travel, in pixels, that counts as a swipe rather than a tap. */
const SWIPE_DISTANCE = 60

/** How fast a shorter drag has to be going to count as well, in pixels a millisecond. */
const SWIPE_SPEED = 0.4

/** Travel before a drag is known to be sideways rather than scrolling, in pixels. */
const DRAG_STARTS = 8

/** How long a card takes to turn over, in milliseconds. */
const TURN_MS = 640

/** Turning starts quickly, as if pushed. */
const TURN_EASING = "cubic-bezier(0.3, 0.9, 0.3, 1)"

/** How many steps a turn is worked out in, since the card moves back and forward as it goes round. */
const TURN_STEPS = 12

/**
 * The card part way round, moved back far enough that its near edge never comes
 * out of the page, where it would be taller than the space and get cut off.
 * @param angle How far round it is, in degrees.
 */
function turned(article: HTMLElement, angle: number): string {
  const back = (Math.abs(Math.sin((angle * Math.PI) / 180)) * article.offsetWidth) / 2
  return `translateZ(${-back.toFixed(2)}px) rotateY(${angle}deg)`
}

/** How a card comes in: from behind the one leaving, or up from below as a new pass is dealt. */
export type CardArrival = "behind" | "dealt"

/** Where each kind of arrival starts. */
const ARRIVALS: Record<CardArrival, Keyframe> = {
  behind: { transform: "translateY(10px) scale(0.93)", opacity: 0 },
  dealt: { transform: "translateY(40px) scale(0.96)", opacity: 0 },
}

/** One drag as it happens. */
type Drag = {
  /** The finger doing it; another one on the card changes nothing. */
  pointer: number
  x: number
  y: number
  lastX: number
  lastAt: number
  speed: number
  sideways: boolean
}

/** Props for one card. */
type FlipCardProps = {
  card: RefreshCard
  flipped: boolean
  /** Whether there is a card before this one to go back to. */
  hasPrevious: boolean
  /** How this card arrives. Leave it out for one that is just there. */
  arrival?: CardArrival
  onFlip: () => void
  /**
   * Called when a drag throws the card aside.
   * @param x How far it had been dragged, for it to carry on from.
   */
  onThrow: (to: "next" | "back", x: number) => void
}

/**
 * Renders the card. Both faces share one grid cell so the card is as tall as its
 * taller side. The hidden face also gets `visibility: hidden` halfway through the
 * turn, because some browsers ignore `backface-visibility` and would show the
 * back mirrored through the front.
 */
export function FlipCard({ card, flipped, hasPrevious, arrival, onFlip, onThrow }: FlipCardProps) {
  const moverRef = useRef<HTMLDivElement>(null)
  const articleRef = useRef<HTMLElement>(null)
  /** How far round the card is while a finger holds it, to turn on from there. */
  const angle = useRef(0)
  const wasFlipped = useRef(flipped)
  const drag = useRef<Drag | null>(null)
  const swiped = useRef(false)

  useLayoutEffect(() => {
    if (arrival && moverRef.current)
      play(moverRef.current, [ARRIVALS[arrival], { transform: "none", opacity: 1 }], {
        duration: 520,
        delay: 80,
      })
  }, [arrival])

  useLayoutEffect(() => {
    const article = articleRef.current
    if (!article || wasFlipped.current === flipped) return
    wasFlipped.current = flipped
    const from = angle.current
    turnTo(article, from, flipped ? 180 : 0)
    if (moverRef.current)
      play(moverRef.current, [{ scale: 1 }, { scale: 0.955, offset: 0.28 }, { scale: 1 }], {
        duration: TURN_MS,
        easing: "ease-in-out",
      })
    angle.current = flipped ? 180 : 0
  }, [flipped])

  /** Turns the card the rest of the way. Both faces stay drawn when it starts part way round. */
  function turnTo(article: HTMLElement, from: number, to: number): void {
    article.style.transform = ""
    const angles = Array.from({ length: TURN_STEPS + 1 }, (_, step) => from + ((to - from) * step) / TURN_STEPS)
    const turn = play(article, angles.map((at) => ({ transform: turned(article, at) })), {
      duration: TURN_MS,
      easing: TURN_EASING,
    })
    if (!turn) delete article.dataset.held
    else turn.onfinish = turn.oncancel = () => delete article.dataset.held
  }

  /** Lets go of the card where it is, back to where it belongs. */
  function settle(): void {
    const mover = moverRef.current
    const article = articleRef.current
    if (!mover || !article) return
    const from = mover.style.transform
    mover.style.transform = ""
    if (from) play(mover, [{ transform: from }, { transform: "none" }])
    const rest = flipped ? 180 : 0
    if (angle.current !== rest) turnTo(article, angle.current, rest)
    angle.current = rest
  }

  /** Starts following a touch or pen. A mouse presses the card instead. */
  function onPointerDown(event: PointerEvent): void {
    if (!event.isPrimary) return
    swiped.current = false
    if (event.pointerType === "mouse") return
    drag.current = {
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      lastX: event.clientX,
      lastAt: event.timeStamp,
      speed: 0,
      sideways: false,
    }
  }

  /** Moves the card with the finger: turning it from its front, or carrying it to one side. */
  function onPointerMove(event: PointerEvent): void {
    const now = drag.current
    const mover = moverRef.current
    const article = articleRef.current
    if (!now || !mover || !article || event.pointerId !== now.pointer) return
    const x = event.clientX - now.x
    if (!now.sideways) {
      const y = Math.abs(event.clientY - now.y)
      if (Math.max(Math.abs(x), y) < DRAG_STARTS) return
      // Going up or down is scrolling.
      if (y > Math.abs(x)) {
        drag.current = null
        return
      }
      now.sideways = true
      swiped.current = true
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    const elapsed = event.timeStamp - now.lastAt
    if (elapsed > 0) now.speed = (event.clientX - now.lastX) / elapsed
    now.lastX = event.clientX
    now.lastAt = event.timeStamp

    const turns = !flipped && x < 0
    const rest = flipped ? 180 : 0
    angle.current = turns ? Math.min(180, (-x / (mover.offsetWidth || 1)) * 240) : rest
    article.dataset.held = ""
    article.style.transform = turns ? turned(article, angle.current) : ""
    // With nothing before it, the card only gives a little.
    const carried = turns ? 0 : x > 0 && !hasPrevious ? x * 0.25 : x
    mover.style.transform = carried ? `translateX(${carried}px) rotate(${carried * 0.02}deg)` : ""
  }

  /** Ends a drag, acting on it when it went far enough or was quick enough. */
  function onPointerUp(event: PointerEvent): void {
    const now = drag.current
    if (event.pointerId !== now?.pointer) return
    drag.current = null
    if (!now.sideways) return
    const x = event.clientX - now.x
    const isSwipe = Math.abs(x) >= SWIPE_DISTANCE || (Math.abs(now.speed) > SWIPE_SPEED && Math.abs(x) > 16)
    if (isSwipe && x < 0 && !flipped) return onFlip()
    if (isSwipe && x < 0) return onThrow("next", x)
    if (isSwipe && x > 0 && hasPrevious) return onThrow("back", x)
    settle()
  }

  // Each face is hidden or shown as the card passes edge on, except under a finger, which can stop anywhere.
  const face =
    "flex min-h-[var(--card-height,min(460px,46svh))] flex-col justify-center rounded-[22px] border border-border bg-card p-6 text-left transition-[visibility] delay-110 duration-0 [backface-visibility:hidden] [grid-area:1/1] group-data-held/card:visible motion-reduce:delay-0 md:p-11"
  return (
    <div
      ref={moverRef}
      className="touch-pan-y [perspective:1600px]"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={(event) => {
        if (event.pointerId !== drag.current?.pointer) return
        drag.current = null
        settle()
      }}
    >
      <article
        ref={articleRef}
        aria-label={`Card: ${inlineMathToText(card.front)}`}
        onClick={() => {
          // A swipe ends with a click too; only a tap flips.
          if (!swiped.current) onFlip()
        }}
        className={cn(
          "group/card grid cursor-pointer [transform-style:preserve-3d]",
          flipped && "[transform:rotateY(180deg)]"
        )}
      >
        <div aria-hidden={flipped} className={cn(face, flipped && "invisible")}>
          <h1 className="font-heading text-[28px] leading-[1.18] font-semibold tracking-[-0.024em] text-balance break-words md:text-[38px]">
            <InlineText text={card.front} />
          </h1>
        </div>
        <div aria-hidden={!flipped} className={cn(face, "[transform:rotateY(180deg)]", !flipped && "invisible")}>
          <h2 className="font-heading text-[21px] leading-snug font-semibold tracking-[-0.015em] text-pretty break-words md:text-2xl">
            <InlineText text={card.idea} />
          </h2>
          <div className="mt-4 space-y-4 text-base leading-relaxed text-muted-foreground md:text-[17px]">
            {card.example ? <Markdown text={card.example} /> : null}
            {card.fromLesson ? (
              <blockquote className="border-l-2 border-border pl-4">
                <Markdown text={card.fromLesson} />
              </blockquote>
            ) : null}
            {card.watchOut ? (
              <p>
                <span className="font-medium text-foreground">Common mistake: </span>
                <InlineText text={card.watchOut} />
              </p>
            ) : null}
          </div>
        </div>
      </article>
    </div>
  )
}

/**
 * Renders one line of model-written text with its inline Markdown, code and
 * LaTeX, without block wrappers, so it can sit inside a heading or label.
 */
function InlineText({ text }: { text: string }) {
  return <>{plainMarkdownRenderer(text, { inline: true })}</>
}
