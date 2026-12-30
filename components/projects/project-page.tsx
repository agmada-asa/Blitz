"use client"

/**
 * The frame around a project's six parts: Units, Practice, Cards, Labs, Sources
 * and Listen. They share one header with tabs, a progress line with a segment
 * per unit, Ask Blitz and the project menu, so moving between them never changes
 * where anything is. Pages opened from a part, such as a drill, a lab or a
 * source, use their own `PageHeader`.
 */

import Link from "next/link"
import { useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import type { ReactNode } from "react"

import { EmptyPage } from "@/components/page-container"
import { AskBlitzButton, HeaderTabs, PageHeader, TAB_ICON_CLASS } from "@/components/page-header"
import type { BarSegment } from "@/components/progress/progress-path"
import {
  AskBlitzLayout,
  projectAskSubject,
  type AskBlitz,
  type AskSubject,
  type PageFill,
} from "@/components/projects/ask-blitz-pane"
import { ProjectActions } from "@/components/projects/project-actions"
import { Button } from "@/components/ui/button"
import {
  CardsIcon,
  HeadphonesIcon,
  LabsIcon,
  PracticeIcon,
  SourcesIcon,
  UnitsIcon,
} from "@/components/ui/icon"
import { useSpeech } from "@/components/voice/speech-setup"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { receivedLessonStatus } from "@/lib/share/words"

/** The parts of a project that have a tab. */
export type ProjectTab = "units" | "practice" | "cards" | "labs" | "sources" | "listen"

/** One unit of a project, as `units.listForProject` returns it. */
export type ProjectUnit = FunctionReturnType<typeof api.units.listForProject>["units"][number]

/** Tab names in order. */
const TAB_LABELS: Record<ProjectTab, string> = {
  units: "Units",
  practice: "Practice",
  cards: "Cards",
  labs: "Labs",
  sources: "Sources",
  listen: "Listen",
}

/** Each tab's icon, which stands in for its name on a phone. */
const TAB_ICONS: Record<ProjectTab, typeof UnitsIcon> = {
  units: UnitsIcon,
  practice: PracticeIcon,
  cards: CardsIcon,
  labs: LabsIcon,
  sources: SourcesIcon,
  listen: HeadphonesIcon,
}

/** The address of a project, or of one of its parts. */
export function projectHref(projectId: string, tab: ProjectTab = "units"): string {
  const base = `/projects/${encodeURIComponent(projectId)}`
  return tab === "units" ? base : `${base}/${tab}`
}

/** The parts of a unit that have a tab. */
export type UnitTab = "lesson" | "test" | "cards" | "listen"

/** The address of a unit, or of one of its parts. */
export function unitHref(projectId: string, unitId: string, tab: UnitTab = "lesson"): string {
  const base = `/projects/${encodeURIComponent(projectId)}/learn/${encodeURIComponent(unitId)}`
  return tab === "lesson" ? base : `${base}?tab=${tab}`
}

/**
 * Leaves the Listen tab out where the computer running Blitz can't make recordings, unless it's the
 * one that's open, as from an old link.
 */
export function withoutListen<Tab extends ProjectTab | UnitTab>(
  tabs: readonly Tab[],
  current: Tab,
  speak: boolean
): Tab[] {
  return tabs.filter((tab) => tab !== "listen" || speak || current === "listen")
}

/** Whether a unit's lesson came in a `.blitz` file and hasn't been started. */
export function lessonWaiting(unit: ProjectUnit): boolean {
  return Boolean(unit.teach?.received && !unit.teach.received.started)
}

/** Says where a unit stands: complete, part way, or not started. */
export function unitStatus(unit: ProjectUnit): string {
  const teach = unit.teach
  if (!teach || teach.sectionCount === 0) return "Not started"
  if (teach.received && lessonWaiting(unit))
    return receivedLessonStatus(teach.received.sectionIds.length, teach.sectionCount)
  if (teach.completed) return "Complete"
  return `Section ${teach.sectionIndex + 1} of ${teach.sectionCount}`
}

/**
 * One segment per unit, filled as far as its lesson has been taught. A unit is
 * there once it has something to be taught from: material, or a shared lesson.
 */
function unitProgress(units: readonly ProjectUnit[]): BarSegment[] {
  return units.map(({ id, sources, teach }) => {
    const covered = teach ? new Set([...teach.taughtSectionIds, ...teach.skippedSectionIds]).size : 0
    return {
      key: id,
      fill: teach?.completed ? 1 : teach?.sectionCount ? covered / teach.sectionCount : 0,
      there: sources.length || teach?.sectionCount ? 1 : 0,
    }
  })
}

/**
 * Renders one part of a project inside the shared frame, or a short message
 * when the project no longer exists.
 * @param ask The page's `useAskBlitz` state, so the page can open the pane too.
 * @param fill Fits the part to the screen; see `AskBlitzLayout`.
 * @param children The part's own content, starting with a `PageContainer`.
 */
export function ProjectPage({
  projectId,
  tab,
  ask,
  fill,
  children,
}: {
  projectId: string
  tab: ProjectTab
  ask: AskBlitz
  fill?: PageFill
  children: ReactNode
}) {
  const project = useQuery(api.projects.getProject, { projectId: projectId as Id<"projects"> })
  if (project === null) return <ProjectNotFound />

  return (
    <AskBlitzLayout
      ask={ask}
      fill={fill}
      header={
        <ProjectHeader
          projectId={projectId}
          tab={tab}
          ask={{ open: ask.open !== null, onClick: ask.toggle }}
        />
      }
    >
      {children}
    </AskBlitzLayout>
  )
}

/**
 * Renders the header every part shares, for a part that lays itself out.
 * @param ask Whether Ask Blitz is open, and what its button does. It is given
 *   the project as something to ask about.
 * @param progress What the line shows, when it isn't how far each unit's lesson has got.
 */
export function ProjectHeader({
  projectId,
  tab,
  ask,
  progress,
}: {
  projectId: string
  tab: ProjectTab
  ask: { open: boolean; onClick: (subject: AskSubject, trigger: HTMLElement) => void }
  progress?: BarSegment[]
}) {
  const id = projectId as Id<"projects">
  const project = useQuery(api.projects.getProject, { projectId: id })
  // An unknown project has no units to read, so the second query waits for the first.
  const data = useQuery(api.units.listForProject, project ? { projectId: id } : "skip")
  const units = data?.units ?? []
  const { speak } = useSpeech()

  return (
    <PageHeader
      back={{ href: "/", label: "Library" }}
      title={project?.title ?? <span aria-hidden="true">&nbsp;</span>}
      center={
        <HeaderTabs
          label="Project"
          current={tab}
          tabs={withoutListen(Object.keys(TAB_LABELS) as ProjectTab[], tab, speak).map((value) => {
            const Icon = TAB_ICONS[value]
            return {
              value,
              label: TAB_LABELS[value],
              href: projectHref(projectId, value),
              icon: <Icon aria-hidden="true" className={TAB_ICON_CLASS} />,
            }
          })}
        />
      }
      progress={progress ?? unitProgress(units)}
      actions={
        project ? (
          <>
            <AskBlitzButton
              open={ask.open}
              onClick={(trigger) =>
                ask.onClick(
                  projectAskSubject({
                    id,
                    title: project.title,
                    page: TAB_LABELS[tab],
                    details: units.map((unit) => `Unit: ${unit.title} (${unitStatus(unit)})`),
                  }),
                  trigger
                )
              }
            />
            <ProjectActions project={project} returnToLibrary />
          </>
        ) : null
      }
    />
  )
}

/** Says a project no longer exists, with the way back to the Library. */
export function ProjectNotFound() {
  return (
    <EmptyPage title="Project not found" detail="It may have been deleted.">
      <Button asChild variant="secondary" size="pill">
        <Link href="/">Back to Library</Link>
      </Button>
    </EmptyPage>
  )
}
