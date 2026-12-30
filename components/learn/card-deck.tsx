"use client"

/**
 * Plays cards one at a time, from one unit or several: the term on the front,
 * and the idea, an example and a line from the lesson on the back.
 *
 * Ask Blitz opens a chat about the card in the side pane and marks the card,
 * so the end offers just those to go through again. Cards on topics that need
 * work in Practice say so. Apart from those chats nothing here is saved: cards
 * are a quick pass, and practice records how each topic is going.
 *
 * Keys: Space or Enter flips and then moves on, A opens Ask Blitz, the arrow
 * keys go back and forward. On a phone, swiping left does the same as the main
 * button and swiping right goes back. Everything is instant with reduced motion.
 */

import Link from "next/link"
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from "react"

import { FlipCard } from "@/components/learn/flip-card"
import type { UnitContext } from "@/components/learn/unit-header"
import { RollingLabel } from "@/components/motion/rolling-label"
import { strengthStyle } from "@/components/practice/strength-style"
import type { BarSegment } from "@/components/progress/progress-path"
import {
  AskBlitzLayout,
  projectAskSubject,
  useAskBlitz,
  type AskSubject,
} from "@/components/projects/ask-blitz-pane"
import { StudyButton, StudyLink, StudyMessageText, StudyScreen } from "@/components/study/study-screen"
import { BlitzLogo } from "@/components/blitz-logo"
import { Button } from "@/components/ui/button"
import { ArrowLeftIcon } from "@/components/ui/icon"
import { useCloseWhenHidden } from "@/hooks/use-close-when-hidden"
import { assignRef } from "@/lib/assign-ref"
import { refreshCardContext, refreshCardPrompt } from "@/lib/ask-blitz"
import { play } from "@/lib/client/motion"
import { inlineMathToText } from "@/lib/math-text"
import { refreshConceptKey, type RefreshCard, type RefreshDeck } from "@/lib/refresh"
import { cn } from "@/lib/utils"

/** Height of a card under a row of its own, which leaves the buttons in reach without scrolling. */
const CARD_HEIGHT_UNDER_ROW = "min(460px, calc(100svh - 384px))"

/** One card with the unit it is from. */
export type DeckCard = {
  /** Names this card, and the chat about it. */
  key: string
  unit: UnitContext
  card: RefreshCard
  /** The part of the unit the card is from. */
  partTitle: string
  /** Whether its topic needs work in Practice. */
  needsWork: boolean
}

/**
 * Lists a unit's cards for the deck.
 * @param weak Topics that need work, as `refreshConceptKey` writes them.
 */
export function deckCards(
  unit: UnitContext,
  deck: Pick<RefreshDeck, "cards" | "sections"> & { writtenAt: number },
  weak: ReadonlySet<string>
): DeckCard[] {
  const parts = new Map(deck.sections.map((section) => [section.id, section.title]))
  return deck.cards.map((card, index) => ({
    key: `${unit.id}:${deck.writtenAt}:${index}`,
    unit,
    card,
    partTitle: parts.get(card.sectionId) ?? unit.title,
    needsWork: weak.has(refreshConceptKey(card.concept)),
  }))
}

/** What the deck fills in on the page's header; the page supplies the rest. */
type DeckHeaderOptions = {
  progress: BarSegment[]
  ask: { open: boolean; onClick: (trigger: HTMLElement) => void }
}

/** Props for the deck. */
type CardDeckProps = {
  /** The cards to go through. Newer ones wait for the next deal, so a pass is never cut short. */
  cards: readonly DeckCard[]
  /** Which card the deck opens at, from 0. */
  start?: number
  /** Deals `cards` from the first again whenever this changes. */
  deal?: number
  /** Whether the page is showing, so its keys only work there. */
  active: boolean
  header: (options: DeckHeaderOptions) => ReactNode
  /** What Ask Blitz is about once the cards are finished. */
  subject: AskSubject
  /** Where Start practice goes at the end. */
  practiceHref: string
  /** A line about the deck itself, such as newer cards being created. */
  notice?: ReactNode
  /** What goes above the card beside the count, such as the choice of cards. It gets a row of its own that stays put. */
  lead?: ReactNode
  /** The button that turns the card and moves on, for putting focus on the cards. */
  mainRef?: Ref<HTMLButtonElement>
  /** Whether the page keeps the app's bar under it on a phone. */
  aboveBar?: boolean
}

/** Renders a deck and its end screen. */
export function CardDeck({
  cards,
  start = 0,
  deal = 0,
  active,
  header,
  subject,
  practiceHref,
  notice,
  lead,
  mainRef,
  aboveBar = false,
}: CardDeckProps) {
  /** The cards this pass was dealt from. */
  const [dealt, setDealt] = useState({ deal, cards })
  /** Cards in this pass, as positions in the ones dealt. */
  const [order, setOrder] = useState(() => cards.map((_, index) => index))
  const [position, setPosition] = useState(start)
  const [flipped, setFlipped] = useState(false)
  /** Cards the learner asked Blitz about, to go through again at the end. */
  const [asked, setAsked] = useState<ReadonlySet<number>>(new Set())
  /** Counts the passes, so a card dealt again is a new one. */
  const [pass, setPass] = useState(0)
  /** Whether the card on show was gone back to, rather than dealt. */
  const [wentBack, setWentBack] = useState(false)

  /** Starts another pass over the given cards. */
  function restart(chosen: number[]) {
    setOrder(chosen)
    setPosition(0)
    setFlipped(false)
    setAsked(new Set())
    setWentBack(false)
    setPass(pass + 1)
  }

  if (dealt.deal !== deal) {
    // Dealing the very cards the learner is part way through keeps their place.
    const same =
      position < order.length &&
      order.length === cards.length &&
      dealt.cards.length === cards.length &&
      cards.every(({ key }, place) => key === dealt.cards[place]?.key)
    setDealt({ deal, cards })
    if (!same) restart(cards.map((_, place) => place))
  }
  const primaryRef = useRef<HTMLButtonElement>(null)
  const ask = useAskBlitz()
  const { ask: openChat, dismiss } = ask
  const asking = ask.open !== null
  useCloseWhenHidden(active, dismiss)
  const index = order[position]
  const entry: DeckCard | undefined = dealt.cards[index]
  const { ref: stageRef, leave } = useCardStage(`${pass}:${position}`)

  // Moving off a card closes its chat, so the pane never sits beside a
  // different card. Asking about the card again reopens the same chat.

  /** Moves to the next card, or to the end screen after the last. */
  const next = useCallback(
    (x = 0) => {
      dismiss()
      if (position >= order.length) return
      leave("next", x)
      setFlipped(false)
      setPosition(position + 1)
    },
    [dismiss, leave, order.length, position]
  )

  /** Goes back one card. */
  const back = useCallback(
    (x = 0) => {
      dismiss()
      if (position <= 0) return
      leave("back", x)
      setFlipped(false)
      setWentBack(true)
      setPosition(position - 1)
    },
    [dismiss, leave, position]
  )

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
      if (!entry) return
      setAsked((current) => new Set(current).add(index))
      setFlipped(true)
      openChat(cardAskSubject(entry), trigger)
    },
    [entry, index, openChat]
  )

  // Keyboard shortcuts, ignored while typing or while the chat is open: a key
  // pressed after clicking in a reply would otherwise move the deck on.
  const listening = active && !asking && Boolean(entry)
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

  const passed = position + (entry && flipped ? 0.5 : 0)
  const isLast = position === order.length - 1
  const toReview = [...asked].sort((a, b) => a - b)
  const count = entry ? (
    <span aria-live="polite" className="shrink-0">
      <RollingLabel text={String(position + 1)} /> of <RollingLabel text={String(order.length)} />
    </span>
  ) : null
  // The cards stay as they were dealt, but how their topics are going is as it is now.
  const latest = entry && (cards.find(({ key }) => key === entry.key) ?? entry)
  const needsWork = latest?.needsWork ? (
    <span className="flex shrink-0 items-center gap-1.5">
      <span aria-hidden="true" className={cn("size-2 rounded-full", strengthStyle.weak.dot)} />
      {strengthStyle.weak.label}
    </span>
  ) : null

  return (
    <AskBlitzLayout
      ask={ask}
      fill={aboveBar ? "above-bar" : true}
      header={header({
        // A card counts half once it is turned, and whole once it is passed.
        progress: lead
          ? [{ key: "cards", fill: entry ? passed / order.length : 1, there: 1 }]
          : order.map((card, place) => ({ key: String(card), fill: Math.min(1, Math.max(0, passed - place)), there: 1 })),
        ask: {
          open: asking,
          onClick: (trigger) => {
            if (asking) ask.close()
            else if (entry) askAboutCard(trigger)
            else openChat(subject, trigger)
          },
        },
      })}
    >
      <StudyScreen
        label={entry ? "Cards" : "Cards complete"}
        centered={!lead || !entry}
        top={
          lead ? (
            <div className="flex min-h-11 items-center justify-between gap-3 text-[15px] text-muted-foreground tabular-nums">
              {lead}
              <div className="flex shrink-0 items-center gap-3">
                {needsWork}
                {count}
              </div>
            </div>
          ) : undefined
        }
        links={
          entry ? (
            <StudyLink onClick={(event) => askAboutCard(event.currentTarget)}>
              <BlitzLogo mono size={16} className="size-4 text-brand" /> Ask Blitz
            </StudyLink>
          ) : undefined
        }
        actions={
          entry ? (
            <>
              <span
                inert={position === 0}
                className={cn(
                  "shrink-0 overflow-clip transition-[width,margin,opacity] duration-400 [overflow-clip-margin:4px] motion-reduce:transition-none",
                  position > 0 ? "w-13" : "-mr-2.5 w-0 opacity-0"
                )}
              >
                <Button
                  type="button"
                  variant="secondary"
                  aria-label="Previous card"
                  onClick={() => back()}
                  className="size-13 rounded-full"
                >
                  <ArrowLeftIcon aria-hidden="true" className="size-5" />
                </Button>
              </span>
              <StudyButton
                ref={(button) => {
                  primaryRef.current = button
                  return assignRef(mainRef, button)
                }}
                variant="brand"
                onClick={primary}
              >
                <RollingLabel text={!flipped ? "Flip" : isLast ? "Finish" : "Next"} />
              </StudyButton>
            </>
          ) : undefined
        }
      >
        {entry && notice ? <div className="mb-5">{notice}</div> : null}
        {entry && !lead ? (
          <div className="mb-3 flex min-h-6 flex-wrap items-center gap-x-3 text-[15px] text-muted-foreground tabular-nums">
            {count}
            {needsWork}
          </div>
        ) : null}
        <div
          ref={stageRef}
          className="relative"
          style={lead ? ({ "--card-height": CARD_HEIGHT_UNDER_ROW } as CSSProperties) : undefined}
        >
          {entry ? (
            <FlipCard
              key={`${pass}:${position}`}
              card={entry.card}
              flipped={flipped}
              hasPrevious={position > 0}
              arrival={position !== 0 || wentBack ? "behind" : pass ? "dealt" : undefined}
              onFlip={() => setFlipped((value) => !value)}
              onThrow={(to, x) => (to === "next" ? next(x) : back(x))}
            />
          ) : (
            <StudyMessageText
              className="settle-in"
              title="Cards complete"
              detail={
                toReview.length
                  ? `${toReview.length} ${toReview.length === 1 ? "card" : "cards"} to review`
                  : undefined
              }
            >
              <Button
                variant="secondary"
                size="pill"
                onClick={() => restart(dealt.cards.map((_, card) => card))}
              >
                Restart
              </Button>
              {toReview.length ? (
                <Button variant="brand" size="pill" onClick={() => restart(toReview)}>
                  {toReview.length === 1 ? "Review card" : "Review cards"}
                </Button>
              ) : (
                <Button asChild variant="brand" size="pill">
                  <Link href={practiceHref}>Start practice</Link>
                </Button>
              )}
            </StudyMessageText>
          )}
        </div>
      </StudyScreen>
    </AskBlitzLayout>
  )
}

/**
 * Throws the card on show aside as the next takes its place. The one leaving is
 * a copy, so the deck itself only ever holds one card.
 * @param shown Names the card on show.
 */
function useCardStage(shown: string) {
  const ref = useRef<HTMLDivElement>(null)
  const leaving = useRef<{ copy: HTMLElement; top: number; to: "next" | "back"; x: number } | undefined>(undefined)
  const last = useRef(shown)

  /** Copies the card on show, just before the change that replaces it. */
  const leave = useCallback((to: "next" | "back", x: number): void => {
    const card = ref.current?.querySelector("article")?.parentElement
    if (!card) return
    leaving.current = {
      copy: card.cloneNode(true) as HTMLElement,
      top: card.getBoundingClientRect().top,
      to,
      x,
    }
  }, [])

  useLayoutEffect(() => {
    if (last.current === shown) return
    last.current = shown
    const stage = ref.current
    const gone = leaving.current
    leaving.current = undefined
    if (!stage || !gone) return
    const { copy, to, x } = gone
    copy.setAttribute("aria-hidden", "true")
    copy.inert = true
    copy.classList.add("leaving-copy", "pointer-events-none", "absolute", "inset-x-0")
    // Where it was on the screen, as the one after it may be another height.
    copy.style.top = `${gone.top - stage.getBoundingClientRect().top}px`
    copy.style.transform = ""
    stage.append(copy)
    const side = to === "next" ? -1 : 1
    const flight = play(
      copy,
      [
        { transform: `translateX(${x}px) rotate(${x * 0.02}deg)`, opacity: 1 },
        { opacity: 1, offset: 0.45 },
        { transform: `translateX(${side * 112}%) rotate(${side * 5}deg)`, opacity: 0 },
      ],
      { duration: 420, easing: "cubic-bezier(0.3, 0.6, 0.4, 1)" }
    )
    if (flight) flight.onfinish = flight.oncancel = () => copy.remove()
    else copy.remove()
  }, [shown])

  return { ref, leave }
}

/** Describes a card as something to ask about, with the message drafted. */
function cardAskSubject({ key: cardKey, unit, card, partTitle }: DeckCard): AskSubject {
  const about = { card, projectTitle: unit.projectTitle, unitTitle: unit.title, partTitle }
  const key = `refresh:${cardKey}`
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
