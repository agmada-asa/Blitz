"use client"

/**
 * A unit's Cards tab: loads the cards written from its lesson, creates them
 * when there are none, and hands them to the deck.
 *
 * Cards are written in the background (`/api/refresh/generate`) and followed
 * through Convex, so the tab moves from "Creating cards" to the cards by
 * itself. Finishing a lesson creates them, and part way through the learner
 * can ask for them early. Cards older than the lesson stay usable, with an
 * offer to create new ones.
 */

import { useQuery } from "convex/react"
import Link from "next/link"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { CardDeck, deckCards, unitAskSubject } from "@/components/learn/card-deck"
import type { RenderUnitHeader, UnitContext } from "@/components/learn/unit-header"
import { AskBlitzLayout, useAskBlitz } from "@/components/projects/ask-blitz-pane"
import { unitHref } from "@/components/projects/project-page"
import { StudyLoading, StudyMessage } from "@/components/study/study-screen"
import { Button } from "@/components/ui/button"
import { LoadingIcon } from "@/components/ui/icon"
import { api } from "@/convex/_generated/api"
import { useArrival } from "@/hooks/use-arrival"
import { useCloseWhenHidden } from "@/hooks/use-close-when-hidden"
import { useMinuteClock } from "@/hooks/use-minute-clock"
import { startCards } from "@/lib/client/start-cards"

/** The part of the address that says which card a search result is, by how its front starts. */
const ARRIVES_AT = ["card"] as const

/** Props for the tab. */
type UnitCardsProps = {
  unit: UnitContext
  /** Whether the lesson is finished, so cards are due without being asked for. */
  complete: boolean
  /** Whether the tab is showing. */
  active: boolean
  header: RenderUnitHeader
}

/** Renders the unit's cards, or where they have got to. */
export function UnitCards({ unit, complete, active, header }: UnitCardsProps) {
  // The clock stays out of the query: a changed argument would make Convex
  // return undefined for a moment, unmounting the deck part way.
  const data = useQuery(api.refresh.forUnit, { unitId: unit.id })
  const now = useMinuteClock()
  const ask = useAskBlitz()
  const arrival = useArrival(ARRIVES_AT)
  useCloseWhenHidden(active, ask.dismiss)
  const [startError, setStartError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  /** Cards start by themselves at most once a visit. */
  const autoStarted = useRef(false)

  // A run still marked running past its lease stopped without finishing; it
  // is shown as failed so the learner can try again.
  const stale = data?.run?.status === "running" && now >= data.run.staleAt
  const running = starting || (data?.run?.status === "running" && !stale)

  /** Starts a new run and records any error for the screen. */
  const create = useCallback(async () => {
    setStarting(true)
    setStartError(null)
    setStartError(await startCards(String(unit.id)))
    setStarting(false)
  }, [unit.id])

  // A finished lesson with no cards, such as one finished before cards were
  // created automatically, gets them on the first visit.
  const due = Boolean(complete && data?.taught && !data.deck && !data.run)
  useEffect(() => {
    if (!due || autoStarted.current) return
    autoStarted.current = true
    queueMicrotask(() => void create())
  }, [due, create])

  const failed = stale
    ? "Creating the cards stopped before finishing."
    : data?.run?.status === "failed"
      ? data.run.error
      : null
  const error = running ? null : (startError ?? failed)

  const cards = useMemo(() => {
    if (!data?.deck) return []
    const weak = data.concepts.filter((concept) => concept.strength === "weak")
    return deckCards(unit, data.deck, new Set(weak.map((concept) => concept.key)))
  }, [data, unit])

  // The deck opens at a card found in search. One rewritten since isn't there, so that starts at the first.
  const linked = arrival.place.card
  const start = linked ? cards.findIndex(({ card }) => card.front.startsWith(linked)) : -1

  if (data?.deck) {
    // Cards the lesson has moved past still work; offer new ones above them.
    const notice = running ? (
      <p role="status" className="flex items-center gap-2 text-[15px] text-muted-foreground">
        <LoadingIcon aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
        Creating new cards
      </p>
    ) : error || data.outdated ? (
      <p
        role={error ? "alert" : undefined}
        className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[15px] text-muted-foreground"
      >
        {error ? <span className="text-destructive">{error}</span> : "The lesson has changed since these cards were created."}
        <Button variant="link" className="h-auto p-0 text-[15px] text-brand" onClick={() => void create()}>
          {error ? "Try again" : "Create new cards"}
        </Button>
      </p>
    ) : null
    return (
      <CardDeck
        // Newly written cards start again from the first.
        key={`${data.deck.writtenAt}:${arrival.count}`}
        cards={cards}
        start={Math.max(0, start)}
        active={active}
        header={header}
        subject={unitAskSubject(unit, "Cards")}
        practiceHref={unitHref(unit.projectId, unit.id, "test")}
        notice={notice}
      />
    )
  }

  /** Chooses what to say while there are no cards. */
  function message() {
    if (!data) return <StudyLoading label="Loading cards" />
    if (running || (due && !error))
      return (
        <StudyMessage title="Creating cards" detail="This takes about a minute. You can continue the lesson.">
          <LoadingIcon
            aria-hidden="true"
            className="size-7 animate-spin text-brand motion-reduce:animate-none"
          />
          <span role="status" className="sr-only">
            Creating cards
          </span>
        </StudyMessage>
      )
    if (error)
      return (
        <StudyMessage alert title="Cards weren't created" detail={error}>
          <Button variant="brand" size="pill" onClick={() => void create()}>
            Try again
          </Button>
        </StudyMessage>
      )
    if (data.taught)
      return (
        <StudyMessage
          title="No cards yet"
          detail="Cards are created when you finish the lesson. You can also create them now from the sections you've read."
        >
          <Button variant="brand" size="pill" onClick={() => void create()}>
            Create cards
          </Button>
        </StudyMessage>
      )
    return (
      <StudyMessage title="No cards yet" detail="Cards are created when you finish the lesson.">
        <Button asChild variant="brand" size="pill">
          <Link href={unitHref(unit.projectId, unit.id)}>Go to lesson</Link>
        </Button>
      </StudyMessage>
    )
  }

  return (
    <AskBlitzLayout
      ask={ask}
      fill
      header={header({
        progress: [],
        ask: {
          open: ask.open !== null,
          onClick: (trigger) => ask.toggle(unitAskSubject(unit, "Cards"), trigger),
        },
      })}
    >
      {message()}
    </AskBlitzLayout>
  )
}
