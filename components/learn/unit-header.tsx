"use client"

/**
 * The header a unit's four tabs share: Lesson, Practice, Cards and Listen. Each
 * tab gives it its own progress line and its own Ask Blitz, so the row looks
 * the same while what it reports follows the tab.
 */

import { useQuery } from "convex/react"
import { useState, type ReactNode } from "react"

import { RollingLabel } from "@/components/motion/rolling-label"
import { AskBlitzButton, HeaderTabs, PageHeader, TAB_ICON_CLASS } from "@/components/page-header"
import type { BarSegment } from "@/components/progress/progress-path"
import type { ReadingProgress } from "@/components/progress/use-reading-progress"
import { projectHref, unitHref, withoutListen, type UnitTab } from "@/components/projects/project-page"
import { CardsIcon, HeadphonesIcon, LessonIcon, PracticeIcon } from "@/components/ui/icon"
import { useSpeech } from "@/components/voice/speech-setup"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"

/** Tab names in order. Practice keeps `test` in its address, so older links still open it. */
const TAB_LABELS: Record<UnitTab, string> = {
  lesson: "Lesson",
  test: "Practice",
  cards: "Cards",
  listen: "Listen",
}

/** Each tab's icon, which stands in for its name on a phone. */
const TAB_ICONS: Record<UnitTab, typeof LessonIcon> = {
  lesson: LessonIcon,
  test: PracticeIcon,
  cards: CardsIcon,
  listen: HeadphonesIcon,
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
  return useQuery(api.progress.unitXp, { projectId: unit.projectId, unitId: unit.id, now: day })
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
  reading,
  onSegment,
  find,
}: UnitHeaderOptions & {
  unit: UnitContext
  tab: UnitTab
  menu: ReactNode
  live?: boolean
  /** Fills the line as the lesson is scrolled. */
  reading?: ReadingProgress
  /** Makes the line's segments a way to move, such as to a section. */
  onSegment?: (key: string) => void
  /** The bar that finds words in the lesson, which takes the tabs' place while it is open. */
  find?: ReactNode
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
      meta={xp ? <RollingLabel text={`${xp} XP`} className="tabular-nums" /> : null}
      center={
        find ?? (
          <HeaderTabs
            label={unit.title}
            tabs={withoutListen(Object.keys(TAB_LABELS) as UnitTab[], tab, speak).map((value) => {
              const Icon = TAB_ICONS[value]
              return {
                value,
                label: TAB_LABELS[value],
                href: unitHref(unit.projectId, unit.id, value),
                icon: <Icon aria-hidden="true" className={TAB_ICON_CLASS} />,
              }
            })}
            current={tab}
            shallow
          />
        )
      }
      actions={
        <>
          {ask ? <AskBlitzButton open={ask.open} onClick={ask.onClick} /> : null}
          {menu}
        </>
      }
      progress={progress}
      reading={reading}
      onSegment={onSegment}
    />
  )
}
