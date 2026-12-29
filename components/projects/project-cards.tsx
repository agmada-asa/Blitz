"use client"

/**
 * A project's Cards tab: its cards, ready to go through from the first. A button
 * above them chooses the whole project, one unit or several, and creates cards
 * for units that have none.
 *
 * Going through them is `CardDeck`, as on a unit's own Cards tab. The choice is
 * only dealt as its panel closes, and cards that finish being written wait for
 * the next deal, so nothing changes under a learner part way through.
 */

import { useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import Link from "next/link"
import { useMemo, useRef, useState } from "react"

import { CardDeck, deckCards } from "@/components/learn/card-deck"
import { projectAskSubject, useAskBlitz } from "@/components/projects/ask-blitz-pane"
import { CardPicker, type PickerUnit } from "@/components/projects/card-picker"
import { ProjectHeader, ProjectPage, projectHref, unitHref } from "@/components/projects/project-page"
import { StudyLoading, StudyMessage } from "@/components/study/study-screen"
import { Button } from "@/components/ui/button"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useMinuteClock } from "@/hooks/use-minute-clock"
import { livePick, pickedUnits, samePick, type CardPick } from "@/lib/card-picks"
import { startCards } from "@/lib/client/start-cards"

/** One unit's cards, as `refresh.forProject` returns them. */
type UnitDeck = FunctionReturnType<typeof api.refresh.forProject>[number]

/** Creating a unit's cards from this page: under way, or why it didn't start. */
type Attempt = { starting: boolean; error?: string }

/**
 * Describes a unit for the picker.
 * @param now The current time, to spot a run that stopped without finishing.
 */
function pickerUnit({ id, title, deck, taught, run }: UnitDeck, attempt: Attempt | undefined, now: number): PickerUnit {
  const running = run?.status === "running" && now < run.staleAt
  const failed = run && run.status !== "ready" ? "Cards weren't created" : undefined
  return {
    id,
    title,
    count: deck?.cards.length ?? 0,
    taught,
    creating: running || Boolean(attempt?.starting),
    error: attempt?.error ?? (running ? undefined : failed),
  }
}

/** Renders the Cards tab for one project. */
export function ProjectCards({ projectId }: { projectId: string }) {
  const id = projectId as Id<"projects">
  const project = useQuery(api.projects.getProject, { projectId: id })
  // An unknown project has no units to read, so the second query waits for the first.
  const decks = useQuery(api.refresh.forProject, project ? { projectId: id } : "skip")
  const now = useMinuteClock()
  const ask = useAskBlitz()
  const [chosenPick, setPick] = useState<CardPick>("all")
  /** The choice last dealt. */
  const dealtPick = useRef<CardPick>("all")
  /** Goes up each time the choice is dealt. */
  const [deal, setDeal] = useState(0)
  const mainRef = useRef<HTMLButtonElement>(null)
  /** Units whose cards were asked for here. */
  const [attempts, setAttempts] = useState<Readonly<Record<string, Attempt>>>({})

  const ready = useMemo(() => (decks ?? []).filter((unit) => unit.deck?.cards.length), [decks])
  const pick = livePick(chosenPick, ready)
  const projectTitle = project?.title ?? ""
  const cards = useMemo(
    () =>
      pickedUnits(pick, ready).flatMap(({ deck, weak, ...unit }) =>
        deck
          ? deckCards({ id: unit.id, title: unit.title, projectId: id, projectTitle }, deck, new Set(weak))
          : []
      ),
    [pick, ready, id, projectTitle]
  )

  /** Creates a unit's cards, noting any error for its line. */
  async function create(unitId: string) {
    setAttempts((all) => ({ ...all, [unitId]: { starting: true } }))
    const error = (await startCards(unitId)) ?? undefined
    setAttempts((all) => ({ ...all, [unitId]: { starting: false, error } }))
  }

  /** Deals the choice: always for Start, and otherwise only when it has changed. */
  function close(start: boolean) {
    if (!start && samePick(pick, dealtPick.current)) return
    dealtPick.current = pick
    setDeal((count) => count + 1)
  }

  /** Renders the button that chooses cards. */
  function picker(label?: string) {
    return (
      <CardPicker
        units={(decks ?? []).map((unit) => pickerUnit(unit, attempts[unit.id], now))}
        pick={pick}
        onPick={setPick}
        onCreate={(unitId) => void create(unitId)}
        onClose={close}
        label={label}
        focusCards={() => mainRef.current?.focus({ preventScroll: true })}
      />
    )
  }

  if (project && decks && ready.length) {
    const chosen = pickedUnits(pick, ready)
    return (
      <CardDeck
        cards={cards}
        deal={deal}
        active
        aboveBar
        lead={picker()}
        mainRef={mainRef}
        header={({ progress, ask: cardAsk }) => (
          <ProjectHeader
            projectId={projectId}
            tab="cards"
            progress={progress}
            // The deck asks about the card on show instead of the project.
            ask={{ open: cardAsk.open, onClick: (_, trigger) => cardAsk.onClick(trigger) }}
          />
        )}
        subject={projectAskSubject({
          id,
          title: project.title,
          page: "Cards",
          details: decks.map((unit) => `Unit: ${unit.title}`),
        })}
        practiceHref={
          chosen.length === 1 ? unitHref(projectId, chosen[0]!.id, "test") : projectHref(projectId, "practice")
        }
      />
    )
  }

  return (
    <ProjectPage projectId={projectId} tab="cards" ask={ask} fill="above-bar">
      {decks === undefined ? (
        <StudyLoading label="Loading cards" />
      ) : decks.some((unit) => unit.taught || unit.run) ? (
        <StudyMessage title="No cards yet" detail="Choose the units you want cards for.">
          {picker("Create cards")}
        </StudyMessage>
      ) : (
        <StudyMessage title="No cards yet" detail="Cards are created when you finish a unit's lesson.">
          <Button asChild variant="brand" size="pill">
            <Link href={projectHref(projectId)}>Go to units</Link>
          </Button>
        </StudyMessage>
      )}
    </ProjectPage>
  )
}
