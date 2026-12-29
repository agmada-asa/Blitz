"use client"

/**
 * Plays a unit's cards one at a time: the term on the front, and the idea, an
 * example and a line from the lesson on the back.
 *
 * Ask Blitz opens a chat about the card in the side pane and marks the card,
 * so the end offers just those to go through again. Cards on topics that need
 * work in Practice say so. Apart from those chats nothing here is saved: cards
 * are a quick pass, and practice records how each topic is going.
 *
 * Keys: Space or Enter flips and then moves on, A opens Ask Blitz, the arrow
 * keys go back and forward. On a phone, swiping left does the same as the main
 * button and swiping right goes back. The flip is instant with reduced motion.
 */

import Link from "next/link"
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"

import type { RenderUnitHeader, UnitContext } from "@/components/learn/unit-header"
import { strengthStyle } from "@/components/practice/strength-style"
import type { BarSegment } from "@/components/progress/progress-path"
import {
  AskBlitzLayout,
  projectAskSubject,
  useAskBlitz,
  type AskSubject,
} from "@/components/projects/ask-blitz-pane"
import { unitHref } from "@/components/projects/project-page"
import { StudyButton, StudyLink, StudyMessage, StudyScreen } from "@/components/study/study-screen"
import { BlitzLogo } from "@/components/blitz-logo"
import { Button } from "@/components/ui/button"
import { ArrowLeftIcon } from "@/components/ui/icon"
import { Markdown, plainMarkdownRenderer } from "@/components/ui/markdown"
import { useCloseWhenHidden } from "@/hooks/use-close-when-hidden"
import type { ConceptStrength } from "@/lib/drill"
import { refreshCardContext, refreshCardPrompt } from "@/lib/ask-blitz"
import { inlineMathToText } from "@/lib/math-text"
import { refreshConceptKey, type RefreshCard, type RefreshDeck } from "@/lib/refresh"
import { cn } from "@/lib/utils"

/** Horizontal travel, in pixels, that counts as a swipe rather than a tap. */
const SWIPE_DISTANCE = 60

/** Props for the deck. */
type CardDeckProps = {
  unit: UnitContext
  deck: RefreshDeck
  /** The unit's practice topics, to mark cards on ones that need work. */
  concepts: ReadonlyArray<{ key: string; strength: ConceptStrength }>
  /** Whether the Cards tab is showing, so its keys only work there. */
  active: boolean
  header: RenderUnitHeader
  /** A line about the deck itself, such as newer cards being created. */
  notice?: ReactNode
}

/** Renders a deck and its end screen. */
export function CardDeck({ unit, deck, concepts, active, header, notice }: CardDeckProps) {
  /** Cards in this pass, as positions in the deck. */
  const [order, setOrder] = useState(() => deck.cards.map((_, index) => index))
  const [position, setPosition] = useState(0)
  const [flipped, setFlipped] = useState(false)
  /** Cards the learner asked Blitz about, to go through again at the end. */
  const [asked, setAsked] = useState<ReadonlySet<number>>(new Set())
  const primaryRef = useRef<HTMLButtonElement>(null)
  const ask = useAskBlitz()
  const { ask: openChat, dismiss } = ask
  const asking = ask.open !== null
  useCloseWhenHidden(active, dismiss)
  const strengths = useMemo(
    () => new Map(concepts.map((concept) => [concept.key, concept.strength])),
    [concepts]
  )
  const index = order[position]
  const card: RefreshCard | undefined = deck.cards[index]

  // Moving off a card closes its chat, so the pane never sits beside a
  // different card. Asking about the card again reopens the same chat.

  /** Moves to the next card, or to the end screen after the last. */
  const next = useCallback(() => {
    dismiss()
    setFlipped(false)
    setPosition((value) => Math.min(order.length, value + 1))
  }, [dismiss, order.length])

  /** Goes back one card. */
  const back = useCallback(() => {
    dismiss()
    setFlipped(false)
    setPosition((value) => Math.max(0, value - 1))
  }, [dismiss])

  /** The main action: flip a card, or move on from its back. */
  const primary = useCallback(() => {
    if (flipped) next()
    else setFlipped(true)
  }, [flipped, next])

  /**
   * Opens a chat about the card beside it, marks the card for the end, and
   * shows its back. The chat gets both sides of the card and the lesson's own
   * explanation, with the project attached so it can cite sources.
   * @param trigger The control that takes focus back when the pane closes.
   */
  const askAboutCard = useCallback(
    (trigger: HTMLElement) => {
      if (!card) return
      setAsked((current) => new Set(current).add(index))
      setFlipped(true)
      openChat(cardAskSubject(unit, deck, index), trigger)
    },
    [card, index, deck, unit, openChat]
  )

  // Keyboard shortcuts, ignored while typing or while the chat is open: a key
  // pressed after clicking in a reply would otherwise move the deck on.
  const listening = active && !asking && Boolean(card)
  useEffect(() => {
    if (!listening) return
    /** Maps a key press to a deck action. */
    function onKey(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      // A key sent to the document or window has no element to look inside.
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest("input, textarea, select, [contenteditable=true], [role=dialog], [role=menu]")) return
      // A focused button handles its own Space and Enter, and a link its own Enter.
      const onControl = Boolean(target?.closest(event.key === " " ? "button" : "button, a"))
      if ((event.key === " " || event.key === "Enter") && !onControl) {
        event.preventDefault()
        primary()
      } else if (event.key === "ArrowRight") next()
      else if (event.key === "ArrowLeft") back()
      else if (event.key.toLowerCase() === "a" && primaryRef.current) {
        // Keeps the letter out of the composer, which may take focus.
        event.preventDefault()
        // Focus comes back to the main button, so Space carries on from there.
        askAboutCard(primaryRef.current)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [listening, primary, next, back, askAboutCard])

  // Swipes on the card: left does the main action, right goes back.
  const swipeStart = useRef<{ x: number; y: number } | null>(null)
  const swiped = useRef(false)

  /** Starts tracking a touch or pen drag on the card. */
  function onPointerDown(event: React.PointerEvent) {
    swiped.current = false
    swipeStart.current = event.pointerType === "mouse" ? null : { x: event.clientX, y: event.clientY }
  }

  /** Ends a drag, acting on it when it was a clear horizontal swipe. */
  function onPointerUp(event: React.PointerEvent) {
    const start = swipeStart.current
    swipeStart.current = null
    if (!start) return
    const dx = event.clientX - start.x
    if (Math.abs(dx) < SWIPE_DISTANCE || Math.abs(dx) < Math.abs(event.clientY - start.y)) return
    swiped.current = true
    if (dx < 0) primary()
    else back()
  }

  /** Starts another pass over the given cards. */
  function restart(cards: number[]) {
    setOrder(cards)
    setPosition(0)
    setFlipped(false)
    setAsked(new Set())
  }

  const segments: BarSegment[] = order.map((entry, place) => ({
    key: String(entry),
    fill: place < position ? 1 : 0,
  }))
  const toReview = [...asked].sort((a, b) => a - b)
  const needsWork = card && strengths.get(refreshConceptKey(card.concept)) === "weak"

  return (
    <AskBlitzLayout
      ask={ask}
      fill
      header={header({
        progress: segments,
        ask: {
          open: asking,
          onClick: (trigger) => {
            if (asking) ask.close()
            else if (card) askAboutCard(trigger)
            else openChat(unitAskSubject(unit, "Cards"), trigger)
          },
        },
      })}
    >
      {card ? (
        <StudyScreen
          label="Cards"
          centered
          links={
            <StudyLink onClick={(event) => askAboutCard(event.currentTarget)}>
              <BlitzLogo mono size={16} className="size-4 text-brand" /> Ask Blitz
            </StudyLink>
          }
          actions={
            <>
              {position > 0 ? (
                <Button
                  type="button"
                  variant="secondary"
                  aria-label="Previous card"
                  onClick={back}
                  className="size-13 shrink-0 rounded-full"
                >
                  <ArrowLeftIcon aria-hidden="true" className="size-5" />
                </Button>
              ) : null}
              <StudyButton ref={primaryRef} variant="brand" onClick={primary}>
                {flipped ? "Next" : "Flip"}
              </StudyButton>
            </>
          }
        >
          {notice ? <div className="mb-5">{notice}</div> : null}
          <p className="mb-3 flex min-h-6 flex-wrap items-center gap-x-3 text-[15px] text-muted-foreground tabular-nums">
            <span aria-live="polite">
              {position + 1} of {order.length}
            </span>
            {needsWork ? (
              <span className="flex items-center gap-1.5">
                <span aria-hidden="true" className={cn("size-2 rounded-full", strengthStyle.weak.dot)} />
                {strengthStyle.weak.label}
              </span>
            ) : null}
          </p>
          <div
            className="touch-pan-y"
            onPointerDown={onPointerDown}
            onPointerUp={onPointerUp}
            onPointerCancel={() => (swipeStart.current = null)}
          >
            <FlipCard
              key={`${position}:${index}`}
              card={card}
              flipped={flipped}
              onFlip={() => {
                // A swipe ends with a click too; only a tap flips.
                if (!swiped.current) setFlipped((value) => !value)
              }}
            />
          </div>
        </StudyScreen>
      ) : (
        <StudyMessage
          title="Cards complete"
          detail={
            toReview.length
              ? `${toReview.length} ${toReview.length === 1 ? "card" : "cards"} to review`
              : undefined
          }
        >
          <Button variant="secondary" size="pill" onClick={() => restart(deck.cards.map((_, entry) => entry))}>
            Restart
          </Button>
          {toReview.length ? (
            <Button variant="brand" size="pill" onClick={() => restart(toReview)}>
              {toReview.length === 1 ? "Review card" : "Review cards"}
            </Button>
          ) : (
            <Button asChild variant="brand" size="pill">
              <Link href={unitHref(unit.projectId, unit.id, "test")}>Start practice</Link>
            </Button>
          )}
        </StudyMessage>
      )}
    </AskBlitzLayout>
  )
}

/** Describes a card as something to ask about, with the message drafted. */
function cardAskSubject(unit: UnitContext, deck: RefreshDeck, index: number): AskSubject {
  const card = deck.cards[index]
  const about = {
    card,
    projectTitle: unit.projectTitle,
    unitTitle: unit.title,
    partTitle: deck.sections.find((section) => section.id === card.sectionId)?.title ?? unit.title,
  }
  const key = `refresh:${unit.id}:${index}`
  return {
    key,
    passage: {
      id: key,
      projectId: unit.projectId,
      projectTitle: unit.projectTitle,
      title: `Card: ${inlineMathToText(card.front)}`,
      text: refreshCardContext(about),
      prompt: refreshCardPrompt(about),
    },
  }
}

/** Describes the unit as something to ask about, for a tab with nothing more particular on screen. */
export function unitAskSubject(unit: UnitContext, page: string): AskSubject {
  return projectAskSubject({
    id: unit.projectId,
    title: unit.projectTitle,
    page,
    details: [`Unit: ${unit.title}`],
  })
}

/**
 * Renders one line of model-written text with its inline Markdown, code and
 * LaTeX, without block wrappers, so it can sit inside a heading or label.
 */
function InlineText({ text }: { text: string }) {
  return <>{plainMarkdownRenderer(text, { inline: true })}</>
}

/**
 * One card that turns over in place. Both faces share one grid cell so the
 * card is as tall as its taller side. The hidden face also gets
 * `visibility: hidden` halfway through the turn, because some browsers ignore
 * `backface-visibility` and would show the back mirrored through the front.
 */
function FlipCard({ card, flipped, onFlip }: { card: RefreshCard; flipped: boolean; onFlip: () => void }) {
  const face =
    "flex min-h-[min(460px,46svh)] flex-col justify-center rounded-[22px] border border-border bg-card p-6 text-left [grid-area:1/1] [backface-visibility:hidden] transition-[visibility] delay-200 motion-reduce:delay-0 md:p-11"
  return (
    <div className="[perspective:1600px] duration-200 animate-in fade-in-0 motion-reduce:animate-none">
      <article
        aria-label={`Card: ${inlineMathToText(card.front)}`}
        onClick={onFlip}
        className={cn(
          "grid cursor-pointer transition-transform duration-500 ease-in-out [transform-style:preserve-3d] motion-reduce:transition-none",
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
