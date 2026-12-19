"use client"

/**
 * Plays a refresher deck: an intro card for the unit, a divider card before
 * each part, then one flip card per idea, with the term on the front and the
 * idea, an example and a line from the lesson on the back.
 *
 * "Remind me" opens the lesson's own explanation of the idea and marks it; the
 * done screen lists the marked ideas and links to a drill on just those. Cards
 * whose concept the learner keeps getting wrong in practice say so. Nothing
 * here is saved: a refresher is a quick pass, and practice records the rest.
 *
 * Keys: Space or Enter flips and then moves on, R opens "Remind me", the arrow
 * keys go back and forward. On a phone, swiping left does the same as the main
 * button and swiping right goes back. The flip is instant with reduced motion.
 */

import Link from "next/link"
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"

import { SegmentedBar } from "@/components/progress/progress-path"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, RotateLeftIcon } from "@/components/ui/icon"
import { Markdown, plainMarkdownRenderer } from "@/components/ui/markdown"
import type { Id } from "@/convex/_generated/dataModel"
import type { ChatCitation } from "@/lib/citations"
import { inlineMathToText } from "@/lib/math-text"
import { refreshConceptKey, type RefreshDeck } from "@/lib/refresh"
import { cn } from "@/lib/utils"

/** One practice concept in the unit, as `refresh.forUnit` returns it. */
type UnitConcept = {
  id: Id<"concepts">
  key: string
  strength: "new" | "weak" | "learning" | "strong"
  drillable: boolean
}

/** One step of the deck: the intro, a part divider, or an idea card. */
type Step =
  | { kind: "cover" }
  | { kind: "part"; part: number }
  | { kind: "card"; part: number; card: number }

/** Reading time assumed per card when the intro estimates the whole deck. */
const SECONDS_PER_CARD = 20

/** Horizontal travel, in pixels, that counts as a swipe rather than a tap. */
const SWIPE_DISTANCE = 60

/** Props for the player. */
type RefreshPlayerProps = {
  projectId: string
  unitId: string
  projectTitle: string
  unitTitle: string
  deck: RefreshDeck
  /** The unit's practice concepts, for "Missed in practice" and the drill link. */
  concepts: UnitConcept[]
  /** The next unit along the path with a lesson to refresh, if any. */
  nextUnit: { id: Id<"units">; title: string } | null
  /** A line about the deck itself, such as newer cards being written. */
  notice?: ReactNode
}

/** Renders a refresher deck and its done screen. */
export function RefreshPlayer({
  projectId,
  unitId,
  projectTitle,
  unitTitle,
  deck,
  concepts,
  nextUnit,
  notice,
}: RefreshPlayerProps) {
  const base = `/projects/${encodeURIComponent(projectId)}`
  const [position, setPosition] = useState(0)
  const [flipped, setFlipped] = useState<ReadonlySet<number>>(new Set())
  const [reminded, setReminded] = useState<ReadonlySet<number>>(new Set())
  const [reminding, setReminding] = useState<number | null>(null)
  const [finished, setFinished] = useState(false)

  // The intro, then each part's divider followed by its cards.
  const steps = useMemo<Step[]>(() => {
    const list: Step[] = [{ kind: "cover" }]
    deck.sections.forEach((section, part) => {
      list.push({ kind: "part", part })
      deck.cards.forEach((card, index) => {
        if (card.sectionId === section.id) list.push({ kind: "card", part, card: index })
      })
    })
    return list
  }, [deck])

  const conceptByKey = useMemo(
    () => new Map(concepts.map((concept) => [concept.key, concept])),
    [concepts]
  )
  /** Whether the learner keeps getting this card's concept wrong in practice. */
  const missed = useCallback(
    (card: number) => conceptByKey.get(refreshConceptKey(deck.cards[card].concept))?.strength === "weak",
    [conceptByKey, deck]
  )
  const missedCount = deck.cards.filter((_, index) => missed(index)).length

  const step = steps[Math.min(position, steps.length - 1)]
  const cardsIn = (part: number) =>
    deck.cards.flatMap((card, index) => (card.sectionId === deck.sections[part].id ? [index] : []))

  /** Moves to the next step, or to the done screen after the last card. */
  const next = useCallback(() => {
    if (position >= steps.length - 1) setFinished(true)
    else setPosition(position + 1)
  }, [position, steps.length])

  /** Goes back one step; the intro has nothing before it. */
  const back = useCallback(() => setPosition((value) => Math.max(0, value - 1)), [])

  /** Turns the current card over, either way. */
  const flip = useCallback(() => {
    if (step.kind !== "card") return
    setFlipped((current) => {
      const updated = new Set(current)
      if (!updated.delete(step.card)) updated.add(step.card)
      return updated
    })
  }, [step])

  /** The main action: start, flip an unturned card, or move on from a turned one. */
  const primary = useCallback(() => {
    if (step.kind === "card" && !flipped.has(step.card)) flip()
    else next()
  }, [step, flipped, flip, next])

  /** Opens the lesson passage for the current card, marks it, and shows its back. */
  const remind = useCallback(() => {
    if (step.kind !== "card") return
    setReminded((current) => new Set(current).add(step.card))
    setFlipped((current) => new Set(current).add(step.card))
    setReminding(step.card)
  }, [step])

  // Keyboard shortcuts, ignored while typing or while the lesson passage is open.
  useEffect(() => {
    if (finished) return
    /** Maps a key press to a deck action. */
    function onKey(event: KeyboardEvent) {
      if (reminding !== null || event.metaKey || event.ctrlKey || event.altKey) return
      // A key sent to the document or window has no element to look inside.
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest("input, textarea, select, [contenteditable=true], [role=dialog]")) return
      // A focused button or link handles its own Space and Enter.
      const onControl = Boolean(target?.closest("button, a"))
      if ((event.key === " " || event.key === "Enter") && !onControl) {
        event.preventDefault()
        primary()
      } else if (event.key === "ArrowRight") next()
      else if (event.key === "ArrowLeft") back()
      else if (event.key.toLowerCase() === "r") remind()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [finished, reminding, primary, next, back, remind])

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

  /** Restarts the deck from the intro with nothing marked. */
  function restart() {
    setPosition(0)
    setFlipped(new Set())
    setReminded(new Set())
    setFinished(false)
  }

  // Progress per part: how many of its cards are behind the learner. Finishing
  // counts the current card, not the ones skipped by finishing early.
  const reached = finished ? position + 1 : position
  const segments = deck.sections.map((section, part) => {
    const ids = steps.flatMap((entry, index) =>
      entry.kind === "card" && entry.part === part ? [index] : []
    )
    const passed = ids.filter((index) => index < reached).length
    return { key: section.id, fill: ids.length ? passed / ids.length : 0 }
  })

  // Cards are stored in deck order, so a card's index is its place in the deck.
  const cardNumber = step.kind === "card" ? step.card + 1 : 0
  const status = finished
    ? "Refresher finished"
    : step.kind === "cover"
      ? `About this unit · ${deck.cards.length} cards in ${deck.sections.length} part${deck.sections.length === 1 ? "" : "s"}`
      : step.kind === "part"
        ? `Part ${step.part + 1} of ${deck.sections.length}`
        : `Card ${cardNumber} of ${deck.cards.length}`

  return (
    <main className="mx-auto flex min-h-[calc(100svh-84px)] w-full max-w-2xl flex-col px-4 py-6 text-foreground sm:px-6 sm:py-10 md:min-h-svh">
      <div className="flex items-center justify-between gap-3">
        <Button asChild variant="ghost" size="sm" className="-ml-2 min-h-9 min-w-0">
          <Link href={base}>
            <ArrowLeftIcon aria-hidden="true" />
            <span className="truncate">{projectTitle}</span>
          </Link>
        </Button>
        {!finished ? (
          <Button variant="ghost" size="sm" className="-mr-2 min-h-9 shrink-0" onClick={() => setFinished(true)}>
            Finish
          </Button>
        ) : null}
      </div>
      <h1 className="mt-3 font-heading text-lg font-semibold break-words">Refresh · {unitTitle}</h1>
      <p aria-live="polite" className="mt-0.5 text-sm text-muted-foreground tabular-nums">
        {status}
      </p>
      <SegmentedBar segments={segments} className="mt-3" />
      {notice ? <div className="mt-3">{notice}</div> : null}

      {finished ? (
        <DoneScreen
          base={base}
          unitId={unitId}
          unitTitle={unitTitle}
          deck={deck}
          reminded={[...reminded].sort((a, b) => a - b)}
          conceptByKey={conceptByKey}
          nextUnit={nextUnit}
          onRestart={restart}
        />
      ) : (
        <>
          <div
            // On a phone the buttons stay at the bottom, within thumb reach; wider screens keep them under the card.
            className="mt-6 flex-1 touch-pan-y sm:flex-none"
            onPointerDown={onPointerDown}
            onPointerUp={onPointerUp}
            onPointerCancel={() => (swipeStart.current = null)}
          >
            {step.kind === "cover" ? (
              <StepCard key="cover">
                <p className="text-xs font-medium text-brand">Refresh · {projectTitle}</p>
                <h2 className="mt-2 font-heading text-2xl font-semibold break-words">{unitTitle}</h2>
                {deck.intro.lede ? (
                  <p className="mt-3 text-muted-foreground">
                    <InlineText text={deck.intro.lede} />
                  </p>
                ) : null}
                {deck.intro.thread ? (
                  <div className="mt-5 rounded-xl bg-muted/60 p-4">
                    <p className="text-xs font-medium text-muted-foreground">The thread through the unit</p>
                    <p className="mt-1 font-medium">
                      <InlineText text={deck.intro.thread} />
                    </p>
                  </div>
                ) : null}
                <ol className="mt-5 space-y-2">
                  {deck.sections.map((section, part) => (
                    <li key={section.id} className="flex items-baseline gap-3 text-sm">
                      <span className="w-5 shrink-0 font-medium text-brand tabular-nums">{part + 1}</span>
                      <span className="min-w-0 flex-1 break-words">{section.title}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {cardsIn(part).length} card{cardsIn(part).length === 1 ? "" : "s"}
                      </span>
                    </li>
                  ))}
                </ol>
                <p className="mt-5 text-xs text-muted-foreground">
                  {deck.cards.length} cards · about {Math.max(1, Math.round((deck.cards.length * SECONDS_PER_CARD) / 60))} minutes
                  {missedCount ? ` · ${missedCount} you've missed in practice are marked` : ""}
                </p>
              </StepCard>
            ) : step.kind === "part" ? (
              <StepCard key={`part-${step.part}`}>
                <p className="text-xs font-medium text-brand">
                  Part {step.part + 1} of {deck.sections.length}
                </p>
                <h2 className="mt-2 font-heading text-2xl font-semibold break-words">
                  {deck.sections[step.part].title}
                </h2>
                {deck.sections[step.part].why ? (
                  <p className="mt-3 text-muted-foreground">
                    <InlineText text={deck.sections[step.part].why} />
                  </p>
                ) : null}
                <p className="mt-5 text-xs font-medium text-muted-foreground">
                  {cardsIn(step.part).length} card{cardsIn(step.part).length === 1 ? "" : "s"} in this part
                </p>
                <ul className="mt-2 space-y-1.5">
                  {cardsIn(step.part).map((index) => (
                    <li key={index} className="flex flex-wrap items-baseline gap-x-2 text-sm">
                      <span className="break-words">
                        <InlineText text={deck.cards[index].front} />
                      </span>
                      {missed(index) ? <MissedTag /> : null}
                    </li>
                  ))}
                </ul>
              </StepCard>
            ) : (
              <FlipCard
                key={`card-${step.card}`}
                deck={deck}
                card={step.card}
                part={step.part}
                flipped={flipped.has(step.card)}
                missed={missed(step.card)}
                onFlip={() => {
                  // A swipe ends with a click too; only a tap flips.
                  if (!swiped.current) flip()
                }}
              />
            )}
          </div>

          <div className="mt-5 flex items-center gap-2">
            {position > 0 ? (
              <Button variant="ghost" className="min-h-11 rounded-full px-4" onClick={back}>
                <ArrowLeftIcon aria-hidden="true" /> Back
              </Button>
            ) : null}
            <div className="ml-auto flex items-center gap-2">
              {step.kind === "card" ? (
                <Button variant="outline" className="min-h-11 rounded-full px-5" onClick={remind}>
                  Remind me
                </Button>
              ) : null}
              <Button
                key="primary"
                className="min-h-11 rounded-full bg-brand px-6 text-brand-foreground hover:bg-brand/85"
                onClick={primary}
              >
                {step.kind === "cover" ? (
                  <>
                    Start with part 1 <ArrowRightIcon aria-hidden="true" />
                  </>
                ) : step.kind === "part" ? (
                  <>
                    Start part {step.part + 1} <ArrowRightIcon aria-hidden="true" />
                  </>
                ) : !flipped.has(step.card) ? (
                  <>
                    <RotateLeftIcon aria-hidden="true" /> Flip
                  </>
                ) : (
                  <>
                    <CheckIcon aria-hidden="true" /> Got it
                  </>
                )}
              </Button>
            </div>
          </div>
          <p className="mt-3 hidden text-center text-xs text-muted-foreground sm:block">
            Space flips, then moves on · R reminds you · arrow keys go back and forward
          </p>
        </>
      )}

      <RemindDialog
        base={base}
        unitId={unitId}
        deck={deck}
        card={reminding}
        onClose={() => setReminding(null)}
      />
    </main>
  )
}

/** A plain intro or divider card that eases in when it appears. */
function StepCard({ children }: { children: ReactNode }) {
  return (
    <article className="rounded-2xl border border-border bg-card p-6 duration-200 animate-in fade-in-0 slide-in-from-right-2 motion-reduce:animate-none sm:p-8">
      {children}
    </article>
  )
}

/**
 * Renders one line of model-written text with its inline Markdown, code and
 * LaTeX, without block wrappers, so it can sit inside a heading or label.
 */
function InlineText({ text }: { text: string }) {
  return <>{plainMarkdownRenderer(text, { inline: true })}</>
}

/** Marks a card whose concept the learner keeps getting wrong in practice. */
function MissedTag() {
  return <span className="text-xs font-medium text-destructive">Missed in practice</span>
}

/**
 * One idea card that turns over in place. Both faces share one grid cell so
 * the card is as tall as its taller side. The hidden face also gets
 * `visibility: hidden` halfway through the turn, because some browsers ignore
 * `backface-visibility` and would show the back mirrored through the front.
 */
function FlipCard({
  deck,
  card,
  part,
  flipped,
  missed,
  onFlip,
}: {
  deck: RefreshDeck
  card: number
  part: number
  flipped: boolean
  missed: boolean
  onFlip: () => void
}) {
  const entry = deck.cards[card]
  const face =
    "rounded-2xl border border-border bg-card p-6 [grid-area:1/1] [backface-visibility:hidden] transition-[visibility] delay-200 motion-reduce:delay-0 sm:p-8"
  return (
    <div className="[perspective:1400px] duration-200 animate-in fade-in-0 slide-in-from-right-2 motion-reduce:animate-none">
      <article
        aria-label={`Card: ${inlineMathToText(entry.front)}`}
        onClick={onFlip}
        className={cn(
          "grid cursor-pointer transition-transform duration-500 ease-in-out [transform-style:preserve-3d] motion-reduce:transition-none",
          flipped && "[transform:rotateY(180deg)]"
        )}
      >
        <div aria-hidden={flipped} className={cn(face, "flex min-h-64 flex-col", flipped && "invisible")}>
          <p className="text-xs font-medium text-muted-foreground">
            Part {part + 1} · {deck.sections[part].title}
          </p>
          <div className="flex flex-1 flex-col items-center justify-center py-8 text-center">
            <h2 className="font-heading text-3xl font-semibold break-words">
              <InlineText text={entry.front} />
            </h2>
            {missed ? (
              <p className="mt-3">
                <MissedTag />
              </p>
            ) : null}
          </div>
          <p className="text-center text-xs text-muted-foreground">Tap the card or press Flip to turn it over</p>
        </div>
        <div
          aria-hidden={!flipped}
          className={cn(face, "[transform:rotateY(180deg)]", !flipped && "invisible")}
        >
          <p className="flex flex-wrap items-baseline gap-x-2 text-xs font-medium text-muted-foreground">
            <span>
              <InlineText text={entry.front} />
            </span>
            {missed ? <MissedTag /> : null}
          </p>
          <h2 className="mt-2 font-heading text-xl font-semibold break-words">
            <InlineText text={entry.idea} />
          </h2>
          {entry.example ? (
            <div className="mt-4 rounded-xl bg-muted/60 px-4 py-3 text-sm">
              <Markdown text={entry.example} />
            </div>
          ) : null}
          {entry.fromLesson ? (
            <div className="mt-4">
              <p className="text-xs font-medium text-muted-foreground">From your lesson</p>
              <blockquote className="mt-1 border-l-2 border-brand pl-3 text-sm">
                <Markdown text={entry.fromLesson} />
              </blockquote>
            </div>
          ) : null}
          {entry.watchOut ? (
            <div className="mt-4 text-sm">
              <p className="text-xs font-medium text-destructive">Watch out</p>
              <p className="mt-1">
                <InlineText text={entry.watchOut} />
              </p>
            </div>
          ) : null}
        </div>
      </article>
    </div>
  )
}

/**
 * Shows the lesson's own explanation of one card's idea. A citation chip in it
 * shows the source passage it points at, with a link to the source file.
 */
function RemindDialog({
  base,
  unitId,
  deck,
  card,
  onClose,
}: {
  base: string
  unitId: string
  deck: RefreshDeck
  /** Card whose passage is open, or null when closed. */
  card: number | null
  onClose: () => void
}) {
  const entry = card === null ? null : deck.cards[card]
  const part = entry ? deck.sections.find((section) => section.id === entry.sectionId) : undefined
  // The source passage a tapped citation chip points at, shown under the explanation.
  const [source, setSource] = useState<ChatCitation | null>(null)
  return (
    <Dialog
      open={entry !== null}
      onOpenChange={(open) => {
        if (open) return
        setSource(null)
        onClose()
      }}
    >
      <DialogContent className="gap-0 sm:max-w-xl">
        {entry ? (
          <>
            <DialogHeader className="pr-8">
              <DialogDescription>
                <InlineText text={entry.front} />
                {part ? ` · ${part.title}` : ""}
              </DialogDescription>
              <DialogTitle className="font-heading text-lg">How your lesson explained it</DialogTitle>
            </DialogHeader>
            <div className="mt-4 text-[15px]">
              <Markdown text={entry.passage} citations={entry.citations} onCitation={setSource} />
            </div>
            {source ? (
              <figure className="mt-4 rounded-xl bg-muted/60 px-4 py-3 text-sm">
                <figcaption className="text-xs font-medium text-muted-foreground">
                  {source.filename}, {source.label}
                </figcaption>
                <blockquote className="mt-1 whitespace-pre-line">{source.text}</blockquote>
                {source.sourceId ? (
                  <Link
                    href={`${base}/sources/${encodeURIComponent(source.sourceId)}`}
                    className="mt-2 inline-block text-xs font-medium text-brand underline-offset-4 hover:underline"
                  >
                    Open the source
                  </Link>
                ) : null}
              </figure>
            ) : null}
            <p className="mt-4 text-xs text-muted-foreground">
              Marked for practice at the end of this refresher.
            </p>
            <DialogFooter className="mt-4">
              <Button asChild variant="outline" className="min-h-11 rounded-full px-5">
                <Link href={`${base}/learn/${encodeURIComponent(unitId)}`}>Open the lesson</Link>
              </Button>
              <Button
                className="min-h-11 rounded-full px-5"
                onClick={() => {
                  setSource(null)
                  onClose()
                }}
              >
                Back to the card
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

/**
 * The end of a refresher: what the learner asked to be reminded of, a drill
 * on those ideas, the next unit to refresh, and going through again.
 */
function DoneScreen({
  base,
  unitId,
  unitTitle,
  deck,
  reminded,
  conceptByKey,
  nextUnit,
  onRestart,
}: {
  base: string
  unitId: string
  unitTitle: string
  deck: RefreshDeck
  /** Cards the learner opened "Remind me" on, in deck order. */
  reminded: number[]
  conceptByKey: Map<string, UnitConcept>
  nextUnit: { id: Id<"units">; title: string } | null
  onRestart: () => void
}) {
  const unitDrill = `${base}/practice/drill?unit=${encodeURIComponent(unitId)}`
  // Only concepts with practice questions can be drilled.
  const conceptIds = [
    ...new Set(
      reminded.flatMap((card) => {
        const concept = conceptByKey.get(refreshConceptKey(deck.cards[card].concept))
        return concept?.drillable ? [String(concept.id)] : []
      })
    ),
  ]
  const practiseHref = conceptIds.length
    ? `${unitDrill}&concepts=${conceptIds.map(encodeURIComponent).join(",")}`
    : unitDrill
  return (
    <section className="mt-8 duration-200 animate-in fade-in-0 motion-reduce:animate-none">
      <span className="flex size-12 items-center justify-center rounded-full bg-brand/10 text-brand">
        <CheckIcon aria-hidden="true" className="size-6" />
      </span>
      <h2 className="mt-4 font-heading text-2xl font-semibold break-words">{unitTitle} refreshed</h2>
      {reminded.length ? (
        <>
          <p className="mt-2 text-muted-foreground">
            You asked to be reminded of {reminded.length} idea{reminded.length === 1 ? "" : "s"}.
          </p>
          <ul className="mt-4 space-y-2">
            {reminded.map((card) => (
              <li key={card} className="rounded-xl border border-border bg-card px-4 py-3">
                <p className="font-medium break-words">
                  <InlineText text={deck.cards[card].front} />
                </p>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  <InlineText text={deck.cards[card].idea} />
                </p>
              </li>
            ))}
          </ul>
          {!conceptIds.length ? (
            <p className="mt-3 text-sm text-muted-foreground">
              There are no practice questions on these ideas yet, so practice covers the whole unit.
            </p>
          ) : null}
        </>
      ) : (
        <p className="mt-2 text-muted-foreground">Everything came back. Practise the unit to check it sticks.</p>
      )}
      <div className="mt-6 flex min-w-0 flex-wrap gap-2">
        <Button asChild className="min-h-11 rounded-full bg-brand px-6 text-brand-foreground hover:bg-brand/85">
          <Link href={practiseHref}>{conceptIds.length ? "Practise these" : "Practise this unit"}</Link>
        </Button>
        {nextUnit ? (
          <Button asChild variant="outline" className="min-h-11 max-w-full rounded-full px-5">
            <Link href={`${base}/refresh/${encodeURIComponent(String(nextUnit.id))}`}>
              {/* A long unit title is cut short rather than pushing the pill off a phone screen. */}
              <span className="min-w-0 truncate">Refresh {nextUnit.title}</span>
            </Link>
          </Button>
        ) : null}
        <Button variant="ghost" className="min-h-11 rounded-full px-5" onClick={onRestart}>
          Go through again
        </Button>
      </div>
    </section>
  )
}
