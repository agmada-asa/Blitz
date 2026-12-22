"use client"

/**
 * The Refresh screen for one unit: loads the unit's refresher deck, writes one
 * when there is none yet, and hands a ready deck to the card player.
 *
 * Decks are written in the background (`/api/refresh/generate`) and followed
 * through Convex, so the screen moves from "writing" to the cards by itself.
 * A deck older than the latest lesson stays usable, with an offer to write new
 * cards. A unit with nothing taught yet sends the learner to Teach first.
 */

import { useQuery } from "convex/react"
import Link from "next/link"
import { useEffect, useRef, useState } from "react"

import { RefreshPlayer } from "@/components/refresh/refresh-player"
import { PageContainer } from "@/components/page-container"
import { Button } from "@/components/ui/button"
import { ArrowLeftIcon, LoadingIcon } from "@/components/ui/icon"
import { Skeleton } from "@/components/ui/skeleton"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useMinuteClock } from "@/hooks/use-minute-clock"

/**
 * Asks the server to write a deck for a unit.
 * @returns A learner-facing error, or null once the run has started.
 */
async function startDeck(unitId: string): Promise<string | null> {
  try {
    const response = await fetch("/api/refresh/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ unitId }),
    })
    if (response.ok) return null
    const body = (await response.json().catch(() => null)) as { error?: string } | null
    return body?.error ?? "The cards could not be started. Try again."
  } catch {
    return "Blitz could not be reached. Check it is running, then try again."
  }
}

/**
 * Loads and runs the refresher for one unit.
 * @param projectId Module the unit belongs to, from the route.
 * @param unitId Unit to refresh, from the route; an ID that is not a unit shows "not found".
 */
export function RefreshSession({ projectId, unitId }: { projectId: string; unitId: string }) {
  // The clock stays out of the query: a changed argument would make Convex
  // return undefined for a moment, unmounting the player mid-deck.
  const data = useQuery(api.refresh.forUnit, { unitId: unitId as Id<"units"> })
  const now = useMinuteClock()
  const [startError, setStartError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  /** The unit a deck was last written for on arrival, so each unit starts one at most once. */
  const autoStarted = useRef<string | null>(null)
  const base = `/projects/${encodeURIComponent(projectId)}`

  // A run still marked running past its lease stopped without finishing; it
  // is shown as failed so the learner can try again.
  const stale = data?.run?.status === "running" && now >= data.run.staleAt
  const running = data?.run?.status === "running" && !stale

  /** Starts a new run and records any error for the screen. */
  async function write() {
    setStarting(true)
    setStartError(null)
    setStartError(await startDeck(unitId))
    setStarting(false)
  }

  // The first visit to a taught unit with no deck writes one straight away.
  useEffect(() => {
    if (!data || autoStarted.current === unitId) return
    if (!data.taught || data.deck || data.run) return
    autoStarted.current = unitId
    void (async () => {
      setStarting(true)
      setStartError(await startDeck(unitId))
      setStarting(false)
    })()
  }, [data, unitId])

  const back = (
    <Button asChild variant="ghost" size="sm" className="-ml-2 min-h-9">
      <Link href={base}>
        <ArrowLeftIcon aria-hidden="true" /> {data?.projectTitle ?? "Project"}
      </Link>
    </Button>
  )

  if (data === undefined)
    return (
      <PageContainer className="text-foreground">
        <section aria-label="Loading the refresher" className="mx-auto max-w-2xl space-y-4">
          <Skeleton className="h-6 w-1/3" />
          <Skeleton className="h-80 w-full rounded-2xl" />
        </section>
      </PageContainer>
    )

  if (data === null)
    return (
      <PageContainer className="text-foreground">
        <div className="mx-auto max-w-2xl">
          {back}
          <h1 className="mt-6 font-heading text-2xl font-semibold">Unit not found</h1>
          <p className="mt-2 text-sm text-muted-foreground">It may have been removed from this project.</p>
        </div>
      </PageContainer>
    )

  if (!data.taught)
    return (
      <PageContainer className="text-foreground">
        <div className="mx-auto max-w-2xl">
          {back}
          <h1 className="mt-6 font-heading text-2xl font-semibold">Learn {data.unitTitle} first</h1>
          <p className="mt-2 max-w-md text-sm text-muted-foreground">
            A refresher replays what you were taught, so it needs at least one section of the lesson.
          </p>
          <Button asChild className="mt-5 min-h-11 rounded-full bg-brand px-6 text-brand-foreground hover:bg-brand/85">
            <Link href={`${base}/learn/${encodeURIComponent(unitId)}`}>Start learning</Link>
          </Button>
        </div>
      </PageContainer>
    )

  const failed = stale
    ? "Writing the cards stopped before finishing."
    : data.run?.status === "failed"
      ? data.run.error
      : null
  const error = startError ?? failed

  if (!data.deck)
    return (
      <PageContainer className="text-foreground">
        <div className="mx-auto max-w-2xl">
          {back}
          <h1 className="mt-6 font-heading text-2xl font-semibold">Refresh {data.unitTitle}</h1>
          {error && !running && !starting ? (
            <div role="alert" className="mt-4">
              <p className="text-sm text-destructive">{error}</p>
              <Button onClick={() => void write()} className="mt-4 min-h-11 rounded-full px-6">
                Try again
              </Button>
            </div>
          ) : (
            <div role="status" className="mt-6 flex items-start gap-3 rounded-2xl border border-border bg-card p-5">
              <LoadingIcon aria-hidden="true" className="mt-0.5 size-5 shrink-0 animate-spin text-brand motion-reduce:animate-none" />
              <div>
                <p className="font-medium">Writing your cards from the lesson…</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  This usually takes a minute or two. You can leave this page; the cards will be here when you come back.
                </p>
              </div>
            </div>
          )}
        </div>
      </PageContainer>
    )

  // A deck that the lesson has moved past still works; offer new cards above it.
  const notice = running || starting ? (
    <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
      <LoadingIcon aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
      Writing new cards from your latest lesson…
    </p>
  ) : error ? (
    <p role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-destructive">
      {error}
      <Button variant="link" className="h-auto p-0" onClick={() => void write()}>
        Try again
      </Button>
    </p>
  ) : data.outdated ? (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
      You&apos;ve been taught more since these cards were written.
      <Button variant="link" className="h-auto p-0" onClick={() => void write()}>
        Write new cards
      </Button>
    </p>
  ) : null

  return (
    <RefreshPlayer
      // Another unit or a newly written deck starts again from the intro card.
      key={`${unitId}:${data.deck.writtenAt}`}
      // The unit's own module, so a chat about a card is saved there even if the address names another.
      projectId={data.projectId}
      unitId={unitId}
      projectTitle={data.projectTitle}
      unitTitle={data.unitTitle}
      deck={data.deck}
      concepts={data.concepts}
      nextUnit={data.nextUnit}
      notice={notice}
    />
  )
}
