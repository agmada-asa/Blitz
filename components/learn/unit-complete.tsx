"use client"

/**
 * The end of a lesson: the unit's practice, cards and recordings, then the next
 * unit. Each one is a tab of the same page, so the lesson keeps its place.
 */

import { useQuery } from "convex/react"
import Link from "next/link"

import type { UnitContext } from "@/components/learn/unit-header"
import { unitHref, type UnitTab } from "@/components/projects/project-page"
import { Button } from "@/components/ui/button"
import { ArrowRightIcon } from "@/components/ui/icon"
import { useSpeech } from "@/components/voice/speech-setup"
import { api } from "@/convex/_generated/api"
import { cn } from "@/lib/utils"

/**
 * Renders the finished unit's ways to carry on.
 * @param justFinished Brings each part in after the last, when the lesson ended while it was open.
 */
export function UnitComplete({
  unit,
  nextUnit,
  justFinished,
}: {
  unit: UnitContext
  nextUnit: { id: string; title: string } | null
  justFinished: boolean
}) {
  /** Brings a part in, by its place in line. */
  const arrive = (place: number) =>
    justFinished ? { className: "settle-in", style: { animationDelay: `${200 + place * 90}ms` } } : {}
  const data = useQuery(api.refresh.forUnit, { unitId: unit.id })
  const cardCount = data?.deck?.cards.length
  const { speak } = useSpeech()
  const ways: { tab: UnitTab; title: string; detail: string }[] = [
    { tab: "test", title: "Practice", detail: "Questions on this unit" },
    {
      tab: "cards",
      title: "Cards",
      detail: cardCount
        ? `${cardCount} ${cardCount === 1 ? "card" : "cards"}`
        : data?.run?.status === "running"
          ? "Creating cards"
          : "One card for each idea",
    },
    ...(speak
      ? [{ tab: "listen" as const, title: "Listen", detail: "Podcasts and audiobooks" }]
      : []),
  ]
  return (
    <section aria-labelledby="unit-complete" className="mt-18 border-t border-border pt-10 md:mt-22 md:pt-13">
      <div {...arrive(0)}>
        <h2
          id="unit-complete"
          className="font-heading text-[26px] leading-tight font-semibold tracking-[-0.022em] md:text-[32px]"
        >
          Unit complete
        </h2>
      </div>
      <ul className={cn("mt-6 grid gap-2.5", speak ? "md:grid-cols-3" : "md:grid-cols-2")}>
        {ways.map((way, index) => (
          <li key={way.tab} {...arrive(index + 1)}>
            <Link
              href={unitHref(String(unit.projectId), String(unit.id), way.tab)}
              className="flex h-full flex-col justify-center rounded-[18px] bg-muted px-5 py-4 transition-colors outline-none hover:bg-[color-mix(in_oklch,var(--muted),var(--foreground)_5%)] focus-visible:ring-2 focus-visible:ring-ring md:py-5"
            >
              <span className="text-lg font-semibold">{way.title}</span>
              <span className="mt-0.5 text-[15px] text-muted-foreground">{way.detail}</span>
            </Link>
          </li>
        ))}
      </ul>
      {nextUnit ? (
        <div {...arrive(ways.length + 1)}>
          <Button asChild variant="ghost" size="pill" className="mt-5 -ml-5 max-w-full text-brand hover:text-brand">
            <Link href={unitHref(String(unit.projectId), nextUnit.id)}>
              <span className="min-w-0 truncate">Next unit: {nextUnit.title}</span>
              <ArrowRightIcon aria-hidden="true" className="size-4.5" />
            </Link>
          </Button>
        </div>
      ) : null}
    </section>
  )
}
