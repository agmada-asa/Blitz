"use client"

/**
 * The Library's projects: search, sort, and a card for each with its icon and how much of it has
 * been taught. With project icons turned off in Settings, cards show the name alone.
 */

import { useMutation } from "convex/react"
import Link from "next/link"
import { useEffect, useRef, useState } from "react"

import { Carried } from "@/components/motion/carried"
import { SectionHeading } from "@/components/page-container"
import { SegmentedBar } from "@/components/progress/progress-path"
import { useIconsShown } from "@/components/projects/icon-visibility"
import { ProjectActions } from "@/components/projects/project-actions"
import { ProjectIcon } from "@/components/projects/project-icon"
import { Button } from "@/components/ui/button"
import { AddIcon, SearchIcon } from "@/components/ui/icon"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { api } from "@/convex/_generated/api"
import { useCarried } from "@/hooks/use-carried"
import { openImport } from "@/lib/client/share"
import { isArchived } from "@/lib/projects"
import { cn } from "@/lib/utils"

/** Project summary returned by the library query. */
type Project = {
  _id: string
  title: string
  createdAt?: number
  /** Set while archived; archived projects are listed only under the Archived section. */
  archivedAt?: number
  /** The project's colour and icon, from `lib/project-look.ts`. */
  colour?: string
  icon?: string
}

/** Learning progress for one module, keyed by project ID. */
type ModuleProgress = {
  unitCount: number
  taughtCount: number
  nextUnitTitle: string | null
  lastStudiedAt: number
  /** True when a module without units has sources waiting to be grouped. */
  hasUnsortedSources: boolean
  /** Share of each unit taught (0 to 1), in path order. */
  unitProgress: number[]
}

/** Orders the projects can be shown in, with the names learners see. */
const SORTS = [
  { value: "recent", label: "Recently studied" },
  { value: "newest", label: "Newest first" },
  { value: "name", label: "Name A to Z" },
] as const

/** One of the orders in `SORTS`. */
type Sort = (typeof SORTS)[number]["value"]

/** Columns of cards without icons: two on a phone, four on a computer. */
const GRID = "grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:gap-3 lg:grid-cols-4"

/**
 * Columns of cards with icons, which take room from the name: one on a phone, so long names fit
 * on a line or two, and three on a computer, so they don't break mid-word.
 */
const ICON_GRID = "grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:gap-3 lg:grid-cols-3"

/** Props required to render the project library. */
type ProjectGridProps = {
  /** Every project, undefined while loading. */
  projects?: Project[]
  /**
   * Per-module progress, undefined while loading. Modules with no units and
   * no sources have no entry.
   */
  progress?: Record<string, ModuleProgress>
  /** Opens the new project dialog. */
  onNewProject: () => void
}

/**
 * Describes a module's unit progress, or what it still needs, in a few words.
 * The card shows the "needs" messages and reads the progress out to screen
 * readers only, with the next unit.
 */
function progressStatus(progress: ModuleProgress | undefined): string {
  if (progress?.hasUnsortedSources) return "Sources aren’t in a unit yet"
  if (!progress?.unitCount) return "No material yet"
  return `${progress.taughtCount} of ${progress.unitCount} unit${progress.unitCount === 1 ? "" : "s"} taught`
}

/** Displays the projects that match the search, then the archived ones on request. */
export function ProjectGrid({ projects, progress, onNewProject }: ProjectGridProps) {
  const [search, setSearch] = useState("")
  const [sort, setSort] = useState<Sort>("recent")
  const [archivedExpanded, setArchivedExpanded] = useState(false)
  const showIcons = useIconsShown("projects")
  const grid = showIcons ? ICON_GRID : GRID
  useLooksForOldProjects(projects)
  const query = search.trim().toLocaleLowerCase()
  const searching = query.length > 0
  /** Orders projects by the selected sort; used for both the active grid and the Archived section. */
  const compare = (a: Project, b: Project) =>
    sort === "name"
      ? a.title.localeCompare(b.title)
      : sort === "recent"
        ? (progress?.[b._id]?.lastStudiedAt ?? 0) - (progress?.[a._id]?.lastStudiedAt ?? 0) ||
          (b.createdAt ?? 0) - (a.createdAt ?? 0)
        : (b.createdAt ?? 0) - (a.createdAt ?? 0)
  /** Returns whether a project title contains the current search text. */
  const matches = (project: Project) =>
    project.title.toLocaleLowerCase().includes(query)
  const allProjects = projects ?? []
  const active = allProjects
    .filter((project) => !isArchived(project) && matches(project))
    .toSorted(compare)
  const archived = allProjects.filter(isArchived)
  const archivedMatches = archived.filter(matches).toSorted(compare)
  // Search reaches archived projects only here, so the section opens to show matches.
  const archivedOpen = archivedExpanded || (searching && archivedMatches.length > 0)

  return (
    <section aria-labelledby="projects-heading" className="group/projects">
      {/* One row on wide screens; on a phone the search and sort drop to their own line.
          First on the page, before anything has been studied, it needs no space above. */}
      <SectionHeading
        id="projects-heading"
        className="flex-wrap group-first-of-type/projects:mt-0"
        actions={
          <>
            <div className="relative order-3 min-w-0 flex-1 md:order-none md:w-56 md:flex-none">
              <SearchIcon
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-4 size-4.5 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                type="search"
                aria-label="Search projects"
                placeholder="Search projects"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="h-10.5 rounded-full border-0 bg-muted pr-4 pl-10.5 text-base md:text-[15px] dark:bg-muted"
              />
            </div>
            <Select value={sort} onValueChange={(value) => setSort(value as Sort)}>
              <SelectTrigger
                variant="ghost"
                aria-label="Sort projects"
                className="order-4 h-10.5 w-auto shrink-0 rounded-full px-3 text-[15px] max-md:-mr-2 md:order-none"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="min-w-44">
                {SORTS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button type="button" variant="secondary" size="pill-sm" onClick={openImport}>
              Import
            </Button>
            <Button type="button" variant="secondary" size="pill-sm" onClick={onNewProject}>
              <AddIcon aria-hidden="true" />
              New project
            </Button>
            {/* Starts the phone's second line. */}
            <span aria-hidden="true" className="order-2 basis-full md:hidden" />
          </>
        }
      >
        Projects
      </SectionHeading>
      {projects === undefined ? (
        <ProjectGridLoading grid={grid} />
      ) : (
        <>
          {active.length > 0 ? (
            <>
              <p role="status" className="sr-only">
                {active.length} {active.length === 1 ? "project" : "projects"}
              </p>
              <ul aria-label="Projects" className={grid}>
                {active.map((project) => (
                  <ProjectCard
                    key={project._id}
                    project={project}
                    moduleProgress={progress}
                    showIcon={showIcons}
                  />
                ))}
              </ul>
            </>
          ) : (
            <p role="status" className="py-5 text-base text-muted-foreground">
              {!searching
                ? "Every project is archived."
                : archivedMatches.length > 0
                  ? "Only archived projects match."
                  : "No projects match."}
            </p>
          )}
          {archived.length > 0 && (
            <div className="mt-6">
              <Button
                type="button"
                variant="ghost"
                size="pill-sm"
                aria-expanded={archivedOpen}
                aria-controls="archived-projects"
                onClick={() => setArchivedExpanded((expanded) => !expanded)}
                className="-ml-4 text-muted-foreground"
              >
                Archived ({archived.length})
              </Button>
              <div id="archived-projects" hidden={!archivedOpen} className="mt-3">
                {archivedMatches.length > 0 ? (
                  <ul aria-label="Archived projects" className={grid}>
                    {archivedMatches.map((project) => (
                      <ProjectCard
                        key={project._id}
                        project={project}
                        moduleProgress={progress}
                        showIcon={showIcons}
                      />
                    ))}
                  </ul>
                ) : (
                  <p className="py-4 text-base text-muted-foreground">No archived projects match.</p>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}

/**
 * Gives projects made before looks existed a colour, and an icon where the name matches one,
 * once, when the Library first lists one without a colour. Failing only leaves them on the
 * colour their id picks (see `fallbackColour`), so it isn't reported and is tried on the next visit.
 * @param projects Every project, undefined while loading.
 */
function useLooksForOldProjects(projects: Project[] | undefined): void {
  const assign = useMutation(api.projects.assignProjectLooks)
  const asked = useRef(false)
  const missing = projects?.some((project) => !project.colour) ?? false
  useEffect(() => {
    if (!missing || asked.current) return
    asked.current = true
    assign().catch(() => undefined)
  }, [missing, assign])
}

/**
 * Renders one library card: a link to the project with its unit progress bar, and the project
 * menu. With its icon, the name starts beside it; on a phone the icon sits to the left of both.
 */
function ProjectCard({
  project,
  moduleProgress,
  showIcon,
}: {
  project: Project
  /** Per-module progress; undefined while the library is loading. */
  moduleProgress?: Record<string, ModuleProgress>
  /** Whether project icons are turned on in Settings. */
  showIcon: boolean
}) {
  const progress = moduleProgress?.[project._id]
  // The name travels to the project's page and back.
  const nameRef = useCarried<HTMLHeadingElement>(`project-name:${project._id}`)
  const progressBlock = (
    <div
      className={cn(
        "space-y-2.5",
        showIcon && "min-w-0 max-sm:col-start-2 sm:col-span-2 sm:self-end"
      )}
    >
      {/* One segment per unit, filled as far as it has been taught. */}
      <SegmentedBar
        size="sm"
        segments={(progress?.unitProgress ?? []).map((fill, index) => ({
          key: String(index),
          fill,
        }))}
      />
      {/* The bar shows progress at a glance, so the counts are only read out. A module
          that still needs material says so visibly, since that tells the learner what to do. */}
      {moduleProgress ? (
        <p
          className={cn(
            "text-sm text-muted-foreground",
            progress?.unitCount && !progress.hasUnsortedSources && "sr-only"
          )}
        >
          {progressStatus(progress)}
          {progress?.nextUnitTitle ? (
            <span className="sr-only">. Next: {progress.nextUnitTitle}</span>
          ) : null}
        </p>
      ) : null}
    </div>
  )
  return (
    <li className="group/card relative min-w-0 rounded-[18px] border border-border bg-card transition-colors hover:border-brand">
      {showIcon ? (
        <Link
          href={`/projects/${project._id}`}
          className="grid h-full min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3.5 gap-y-2.5 rounded-[18px] p-3.5 pr-13 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:min-h-30.5 sm:grid-rows-[auto_1fr] sm:items-start sm:gap-x-3 sm:gap-y-5 sm:pr-3.5 md:p-4.5"
        >
          <Carried name={`project-icon:${project._id}`} how="scale" className="max-sm:row-span-2">
            <ProjectIcon project={project} size="lg" />
          </Carried>
          {/* Centred on the icon while it fits on one line. On a computer the floated spacer keeps
              the first line clear of the menu button; on a phone the button has its own column. */}
          <h3 ref={nameRef} className="self-end text-base leading-[1.3] font-medium break-words sm:min-h-10 sm:content-center sm:self-start md:text-[17px]">
            <span
              aria-hidden="true"
              className="float-right h-5 w-7 max-sm:hidden"
            />
            {project.title}
          </h3>
          {progressBlock}
        </Link>
      ) : (
        <Link
          href={`/projects/${project._id}`}
          className="flex h-full min-h-28 min-w-0 flex-col justify-between gap-5 rounded-[18px] p-3.5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:min-h-30.5 md:p-4.5"
        >
          {/* The full name wraps instead of being clipped; the card grows to fit it. The floated
              spacer keeps the first line clear of the menu button while later lines use the
              full width, so long single words still fit on a phone. */}
          <h3 ref={nameRef} className="text-base leading-[1.3] font-medium break-words md:text-[17px]">
            <span aria-hidden="true" className="float-right h-5 w-7" />
            {project.title}
          </h3>
          {progressBlock}
        </Link>
      )}
      {/* Quiet until the card is hovered or focused; always shown where there is no hover. A phone's
          one-column card has it centred on the right. */}
      <div
        className={cn(
          "absolute top-1 right-1 z-10 transition-opacity [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-focus-within/card:opacity-100 [@media(hover:hover)]:group-hover/card:opacity-100 [@media(hover:hover)]:has-[[aria-expanded=true]]:opacity-100",
          showIcon && "max-sm:top-1/2 max-sm:-translate-y-1/2"
        )}
      >
        <ProjectActions project={project} />
      </div>
    </li>
  )
}

/** Shows project placeholders in the cards' columns. */
function ProjectGridLoading({ grid }: { grid: string }) {
  return (
    <div role="status" aria-label="Loading projects">
      <div aria-hidden="true" className={grid}>
        {Array.from({ length: 8 }, (_, index) => (
          <Skeleton key={index} className="h-28 rounded-[18px] bg-card md:h-30.5" />
        ))}
      </div>
    </div>
  )
}
