"use client"

/**
 * A project's Cards tab: every unit in order with how many cards it has, or
 * where they have got to. Choosing a unit opens its own Cards tab, which plays
 * the deck and creates one when there is none, so this page only reads.
 */

import { useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import Link from "next/link"

import { EmptyPage, PageContainer, PageList, PageRow, SectionHeading } from "@/components/page-container"
import { useAskBlitz } from "@/components/projects/ask-blitz-pane"
import { ProjectPage, projectHref, unitHref } from "@/components/projects/project-page"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useMinuteClock } from "@/hooks/use-minute-clock"

/** One unit's cards, as `refresh.forProject` returns them. */
type UnitDeck = FunctionReturnType<typeof api.refresh.forProject>[number]

/**
 * Says where a unit's cards stand. A unit that has cards always says how many,
 * because an attempt at newer ones never takes them away.
 * @param now The current time, to spot a run that stopped without finishing.
 */
function deckStatus({ cardCount, run }: UnitDeck, now: number): string {
  const running = run?.status === "running" && now < run.staleAt
  if (cardCount) {
    const count = `${cardCount} ${cardCount === 1 ? "card" : "cards"}`
    return running ? `${count}, creating new cards` : count
  }
  if (running) return "Creating cards"
  return run ? "Cards weren't created" : "No cards yet"
}

/** Renders the Cards tab for one project. */
export function ProjectCards({ projectId }: { projectId: string }) {
  const id = projectId as Id<"projects">
  const project = useQuery(api.projects.getProject, { projectId: id })
  // An unknown project has no units to read, so the second query waits for the first.
  const decks = useQuery(api.refresh.forProject, project ? { projectId: id } : "skip")
  const now = useMinuteClock()
  const ask = useAskBlitz()

  return (
    <ProjectPage projectId={projectId} tab="cards" ask={ask}>
      {decks === undefined ? (
        <PageContainer aria-busy="true" aria-label="Loading cards">
          <Skeleton className="h-11 w-48 max-w-full" />
          <Skeleton className="mt-4 h-64 w-full rounded-2xl" />
        </PageContainer>
      ) : decks.some((deck) => deck.taught || deck.cardCount || deck.run) ? (
        <PageContainer>
          <h1 className="sr-only">Cards</h1>
          <SectionHeading id="cards-heading" first>
            Cards by unit
          </SectionHeading>
          <PageList aria-labelledby="cards-heading">
            {decks.map((deck) => (
              <PageRow
                key={deck.id}
                className="relative transition-colors hover:bg-muted/40"
                title={
                  <Link
                    href={unitHref(projectId, deck.id, "cards")}
                    className="after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring"
                  >
                    {deck.title}
                  </Link>
                }
                detail={deckStatus(deck, now)}
              />
            ))}
          </PageList>
        </PageContainer>
      ) : (
        <main>
          <EmptyPage title="No cards yet" detail="Cards are created when you finish a unit's lesson.">
            <Button asChild variant="brand" size="pill">
              <Link href={projectHref(projectId)}>Go to units</Link>
            </Button>
          </EmptyPage>
        </main>
      )}
    </ProjectPage>
  )
}
