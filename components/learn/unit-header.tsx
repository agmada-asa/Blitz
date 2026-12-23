"use client"

/**
 * The header a unit's four tabs share: Lesson, Test, Cards and Listen. Each
 * tab gives it its own progress line and its own Ask Blitz, so the row looks
 * the same while what it reports follows the tab.
 */

import { useQuery } from "convex/react"
import { useState, type ReactNode } from "react"

import { AskBlitzButton, HeaderTabs, PageHeader } from "@/components/page-header"
import type { BarSegment } from "@/components/progress/progress-path"
import { projectHref, unitHref, withoutListen, type UnitTab } from "@/components/projects/project-page"
import { useSpeech } from "@/components/voice/speech-setup"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"

/** Tab names in order. */
const TAB_LABELS: Record<UnitTab, string> = {
  lesson: "Lesson",
  test: "Test",
  cards: "Cards",
  listen: "Listen",
}

/** What every tab needs to know about its unit. */
export type UnitContext = {
  id: Id<"units">
  projectId: Id<"projects">
  projectTitle: string
  title: string
}

/** Reads a tab from the address, falling back to the lesson. */
export function readUnitTab(value: string | null): UnitTab {
  return value !== null && Object.hasOwn(TAB_LABELS, value) ? (value as UnitTab) : "lesson"
}

/** What a tab fills in on the unit's header; the page supplies the rest. */
type UnitHeaderOptions = {
  progress: BarSegment[]
  /** The tab's own Ask Blitz pane; the button is left out without it. */
  ask?: { open: boolean; onClick: (trigger: HTMLElement) => void }
}

/** Draws the unit's header for one tab. */
export type RenderUnitHeader = (options: UnitHeaderOptions) => ReactNode

/** Milliseconds in a day. */
const DAY_MS = 86_400_000

/**
 * Counts the XP earned in a unit, from its lesson and from practice. New
 * answers count whatever the clock says, so it stays at the day the page was
 * opened: the tabs share one query, and it only runs again when XP is earned.
 */
function useUnitXp(unit: UnitContext): number | undefined {
  const [day] = useState(() => Math.floor(Date.now() / DAY_MS) * DAY_MS)
  const latest = useQuery(api.progress.sessionSummary, {
    projectId: unit.projectId,
    unitId: unit.id,
    since: 0,
    tzOffsetMinutes: new Date().getTimezoneOffset(),
    now: day,
  })
  return latest?.xp
}

/**
 * Renders the unit's header for one tab.
 * @param live Marks that a voice lesson is running.
 */
export function UnitHeader({
  unit,
  tab,
  progress,
  ask,
  menu,
  live = false,
  onSegment,
}: UnitHeaderOptions & {
  unit: UnitContext
  tab: UnitTab
  menu: ReactNode
  live?: boolean
  /** Makes the line's segments a way to move, such as to a section. */
  onSegment?: (key: string) => void
}) {
  const xp = useUnitXp(unit)
  const { speak } = useSpeech()
  return (
    <PageHeader
      back={{ href: projectHref(unit.projectId), label: unit.projectTitle }}
      title={
        live ? (
          <>
            <span
              role="img"
              aria-label="Voice lesson on"
              className="mr-2 inline-block size-2 rounded-full bg-destructive align-middle motion-safe:animate-pulse"
            />
            {unit.title}
          </>
        ) : (
          unit.title
        )
      }
      meta={xp ? <span className="tabular-nums">{xp} XP</span> : null}
      center={
        <HeaderTabs
          label={unit.title}
          tabs={withoutListen(Object.keys(TAB_LABELS) as UnitTab[], tab, speak).map((value) => ({
            value,
            label: TAB_LABELS[value],
            href: unitHref(unit.projectId, unit.id, value),
          }))}
          current={tab}
          shallow
        />
      }
      actions={
        <>
          {ask ? <AskBlitzButton open={ask.open} onClick={ask.onClick} /> : null}
          {menu}
        </>
      }
      progress={progress}
      onSegment={onSegment}
    />
  )
}
