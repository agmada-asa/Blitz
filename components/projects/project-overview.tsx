"use client"

/**
 * A project's Units tab: the lesson to carry on with, then every unit in order
 * with where it stands and a menu for its other parts and its material.
 * Practice, Cards, Labs, Sources and Listen are the project's other tabs.
 */

import { ArrowDown02Icon, ArrowUp02Icon, GlobalSearchIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import Link from "next/link"
import { useMutation, useQuery } from "convex/react"
import { useState } from "react"

import { AddMaterial } from "@/components/learn/add-material"
import { LiveList } from "@/components/motion/live-list"
import { EmptyPage, PageContainer, PageTitle, SectionHeading } from "@/components/page-container"
import { useAskBlitz } from "@/components/projects/ask-blitz-pane"
import { useIconsShown } from "@/components/projects/icon-visibility"
import { ProjectIcon } from "@/components/projects/project-icon"
import {
  ProjectPage,
  lessonWaiting,
  projectHref,
  unitHref,
  unitStatus,
  type ProjectUnit,
} from "@/components/projects/project-page"
import {
  PathConnector,
  PathMarker,
  SegmentedBar,
  pathSegments,
  pathStateLabel,
  type PathState,
} from "@/components/progress/progress-path"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  AddIcon,
  CancelIcon,
  CardsIcon,
  DeleteIcon,
  EditIcon,
  HeadphonesIcon,
  MoreIcon,
  PlusIcon,
  PracticeIcon,
  RestartIcon,
  ShareIcon,
} from "@/components/ui/icon"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { useSpeech } from "@/components/voice/speech-setup"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useMinuteClock } from "@/hooks/use-minute-clock"
import { openShare } from "@/lib/client/share"
import { startTeachUpdate } from "@/lib/client/teach-update"
import { isTeachUpdateRunning } from "@/lib/teach-updates"

/**
 * Whether at least one section of a unit has been taught, so it has cards to
 * flick through. A unit finished with every section skipped has none.
 */
function hasLesson(unit: ProjectUnit): boolean {
  return Boolean(unit.teach?.taughtSectionIds.length)
}

/**
 * Returns one bar segment per section of a unit's outline: taught sections are
 * full, the current one half, and the rest empty.
 */
function unitSegments(unit: ProjectUnit) {
  const teach = unit.teach
  if (!teach?.sectionIds.length) return []
  const taught = new Set(teach.taughtSectionIds)
  const waiting = lessonWaiting(unit)
  return pathSegments(
    teach.sectionIds.map((id, index) => ({
      key: id,
      state: teach.completed
        ? "done"
        : index === teach.sectionIndex && !waiting
          ? "current"
          : taught.has(id)
            ? "done"
            : "ahead",
    }))
  )
}

/**
 * Picks what to learn next: the most recently studied unfinished unit, then
 * the first unit not yet started.
 */
function nextUnit(units: ProjectUnit[]): ProjectUnit | undefined {
  const inProgress = units
    .filter((unit) => unit.teach && unit.teach.sectionCount > 0 && !unit.teach.completed && !lessonWaiting(unit))
    .sort((a, b) => (b.teach?.updatedAt ?? 0) - (a.teach?.updatedAt ?? 0))
  // A shared lesson can come without its files, and is ready all the same.
  return (
    inProgress[0] ?? units.find((unit) => !unit.teach?.completed && (unit.sources.length || lessonWaiting(unit)))
  )
}

/** Joins a count and a noun, adding "s" for anything but one. */
function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`
}

/** Renders a project's Units tab. */
export function ProjectOverview({ projectId }: { projectId: string }) {
  const id = projectId as Id<"projects">
  const project = useQuery(api.projects.getProject, { projectId: id })
  // An unknown project has no units to read, so the second query waits for the first.
  const data = useQuery(api.units.listForProject, project ? { projectId: id } : "skip")
  const createUnit = useMutation(api.units.create)
  const moveSource = useMutation(api.units.moveSource)
  const [adding, setAdding] = useState<{ unitId?: Id<"units"> } | null>(null)
  const [grouping, setGrouping] = useState(false)
  const ask = useAskBlitz()
  const showIcon = useIconsShown("projects")

  const units = data?.units ?? []
  const next = nextUnit(units)
  const unsorted = data?.unsortedSources.length ?? 0

  /** Gathers sources imported before units existed into one unit. */
  async function groupUnsorted() {
    if (!data?.unsortedSources.length || grouping) return
    setGrouping(true)
    try {
      const unitId = await createUnit({ projectId: id, title: "Earlier material", titleSource: "auto" })
      for (const source of data.unsortedSources) await moveSource({ sourceId: source.id, unitId })
    } finally {
      setGrouping(false)
    }
  }

  return (
    <ProjectPage projectId={projectId} tab="units" ask={ask}>
      {!project || data === undefined ? (
        <PageContainer aria-busy="true" aria-label="Loading units">
          <Skeleton className="h-11 w-72 max-w-full" />
          <Skeleton className="mt-8 h-28 w-full rounded-2xl" />
          <Skeleton className="mt-12 h-64 w-full rounded-2xl" />
        </PageContainer>
      ) : !units.length && !unsorted ? (
        <main>
          <EmptyPage
            title="Add your first unit"
            detail="Add the slides, transcripts and notes for one week or topic. Blitz turns them into a lesson."
          >
            <Button type="button" variant="brand" size="pill" onClick={() => setAdding({})}>
              Add material
            </Button>
            <Button asChild variant="secondary" size="pill">
              <Link href={`${projectHref(projectId, "sources")}/find`}>Find sources</Link>
            </Button>
          </EmptyPage>
        </main>
      ) : (
        <PageContainer>
          {showIcon ? (
            <div className="flex items-center gap-4 md:gap-5">
              <ProjectIcon project={project} size="xl" />
              <PageTitle className="min-w-0">{project.title}</PageTitle>
            </div>
          ) : (
            <PageTitle>{project.title}</PageTitle>
          )}

          {next ? (
            <section
              aria-label={next.teach?.sectionCount && !lessonWaiting(next) ? "Continue" : "Start"}
              className="mt-7 flex flex-col gap-4.5 rounded-2xl bg-brand/14 px-5 py-5 md:mt-8 md:flex-row md:items-center md:gap-6 md:px-7 md:py-6"
            >
              <div className="min-w-0 flex-1">
                <h2 className="text-lg leading-snug font-semibold break-words md:text-xl">{next.title}</h2>
                <p className="mt-1 text-base text-muted-foreground">
                  {lessonWaiting(next)
                    ? unitStatus(next)
                    : next.teach?.sectionCount
                    ? [unitStatus(next), next.teach.currentSectionTitle].filter(Boolean).join(": ")
                    : `${plural(next.sources.length, "source")} ready to learn`}
                </p>
                <SegmentedBar segments={unitSegments(next)} className="mt-4 max-w-96 [&>span]:bg-brand/20" />
              </div>
              <Button asChild variant="brand" size="pill" className="max-md:h-13 max-md:text-[17px]">
                <Link href={unitHref(projectId, next.id)}>
                  {next.teach?.sectionCount && !lessonWaiting(next) ? "Continue lesson" : "Start lesson"}
                </Link>
              </Button>
            </section>
          ) : null}

          <SectionHeading
            id="units-heading"
            actions={
              <Button type="button" variant="secondary" size="pill-sm" onClick={() => setAdding({})}>
                <PlusIcon aria-hidden="true" /> Add material
              </Button>
            }
          >
            Units
          </SectionHeading>
          <LiveList ordered aria-labelledby="units-heading">
            {units.map((unit, index) => (
              <UnitListItem
                key={unit.id}
                projectId={projectId}
                unit={unit}
                number={index + 1}
                state={unit.teach?.completed ? "done" : unit.id === next?.id ? "current" : "ahead"}
                isFirst={index === 0}
                isLast={index === units.length - 1}
                otherUnits={units
                  .filter((other) => other.id !== unit.id)
                  .map((other) => ({ id: other.id, title: other.title }))}
                onAddMaterial={() => setAdding({ unitId: unit.id })}
              />
            ))}
          </LiveList>
          {unsorted ? (
            <div className="mt-6 flex flex-col gap-3 border-t border-border pt-5 md:flex-row md:items-center md:justify-between">
              <p className="text-base text-muted-foreground">
                {plural(unsorted, "source")} {unsorted === 1 ? "isn't" : "aren't"} in a unit yet.
              </p>
              <Button
                type="button"
                variant="secondary"
                size="pill-sm"
                disabled={grouping}
                onClick={() => void groupUnsorted()}
              >
                {grouping ? "Grouping…" : "Group into a unit"}
              </Button>
            </div>
          ) : null}
        </PageContainer>
      )}

      {adding ? (
        <AddMaterial
          projectId={id}
          units={units.map((unit) => ({ id: unit.id, title: unit.title }))}
          {...(adding.unitId ? { defaultUnitId: adding.unitId } : {})}
          open
          onOpenChange={(open) => {
            if (!open) setAdding(null)
          }}
        />
      ) : null}
    </ProjectPage>
  )
}

/** Props for one unit row. */
type UnitListItemProps = {
  projectId: string
  unit: ProjectUnit
  number: number
  /** Where the unit stands on the path: complete, up next, or ahead. */
  state: PathState
  isFirst: boolean
  isLast: boolean
  /** The project's other units, offered as a home for this unit's material when it is removed. */
  otherUnits: { id: Id<"units">; title: string }[]
  onAddMaterial: () => void
}

/** Select value for leaving a removed unit's material outside every unit. */
const NO_UNIT = "none"

/** Renders one unit with where it stands and an actions menu. */
function UnitListItem({
  projectId,
  unit,
  number,
  state,
  isFirst,
  isLast,
  otherUnits,
  onAddMaterial,
}: UnitListItemProps) {
  const rename = useMutation(api.units.rename)
  const move = useMutation(api.units.move)
  const remove = useMutation(api.units.remove)
  const dismissUpdate = useMutation(api.teachUpdates.dismissFailure)
  const [renaming, setRenaming] = useState(false)
  const [title, setTitle] = useState(unit.title)
  const [error, setError] = useState("")
  const [removing, setRemoving] = useState(false)
  const [destination, setDestination] = useState(NO_UNIT)
  const [removeError, setRemoveError] = useState("")
  const [busy, setBusy] = useState(false)
  const fileCount = unit.sources.length
  const { speak } = useSpeech()
  const now = useMinuteClock()
  const [updateError, setUpdateError] = useState<string | null>(null)
  const lessonUpdate = unit.teach?.update ?? null
  const updating = isTeachUpdateRunning(lessonUpdate?.run, now)
  const failure =
    updateError ??
    (lessonUpdate?.run?.status === "failed" ? `Lesson update failed. ${lessonUpdate.run.error ?? ""}`.trim() : null)
  const newFiles = lessonUpdate?.newSources.length ?? 0

  /**
   * Clears the lesson update error shown on this row: one only this page saw
   * (the update could not start) and any failed update saved on the lesson.
   * Files the update did not cover stay new. A failure to clear says so.
   */
  async function dismissFailure() {
    setUpdateError(null)
    const run = lessonUpdate?.run
    if (run?.status !== "failed") return
    try {
      await dismissUpdate({ unitId: unit.id, startedAt: run.startedAt })
    } catch {
      setUpdateError("This message could not be dismissed. Try again.")
    }
  }

  /** Saves a new title from the rename dialog. */
  async function saveTitle() {
    try {
      await rename({ unitId: unit.id, title })
      setRenaming(false)
    } catch {
      setError("The title could not be saved. Try again.")
    }
  }

  /**
   * Removes the unit. An empty unit goes at once; a unit with material opens a
   * dialog first, so the learner chooses where that material goes.
   */
  function startRemove() {
    if (!fileCount) {
      void remove({ unitId: unit.id })
      return
    }
    setDestination(NO_UNIT)
    setRemoveError("")
    setRemoving(true)
  }

  /** Removes the unit and moves its material to the chosen unit, or out of every unit. */
  async function confirmRemove() {
    setBusy(true)
    try {
      await remove({
        unitId: unit.id,
        moveSourcesTo: destination === NO_UNIT ? null : (destination as Id<"units">),
      })
      setRemoving(false)
    } catch {
      setRemoveError("The unit could not be removed. Try again.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="group relative -mx-2.5 flex min-h-17 items-start gap-3.5 rounded-xl px-2.5 py-3 transition-colors hover:bg-muted/60">
      {/* The path joins each unit's marker to the next; completed stretches are filled. */}
      {!isLast ? (
        <PathConnector done={state === "done"} className="top-[50px] -bottom-[8px] left-[25.5px] z-10" />
      ) : null}
      <PathMarker state={state} number={number} size="md" />
      <div className="min-w-0 flex-1">
        <Link
          href={unitHref(projectId, unit.id)}
          aria-current={state === "current" ? "step" : undefined}
          className="block text-base leading-snug font-medium break-words after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring md:text-[17px]"
        >
          {unit.title}
          <span className="sr-only"> ({pathStateLabel(state)})</span>
        </Link>
        <p className="mt-0.5 flex flex-wrap gap-x-3.5 text-[15px] text-muted-foreground">
          <span>{unitStatus(unit)}</span>
          <span>{plural(fileCount, "source")}</span>
        </p>
        {updating ? (
          <p role="status" className="mt-1 text-[15px] text-muted-foreground">
            Updating the lesson…
          </p>
        ) : failure ? (
          <p role="alert" className="mt-1 text-[15px] text-destructive">
            {failure}
          </p>
        ) : newFiles ? (
          <p className="mt-1 text-[15px] text-brand">{plural(newFiles, "new file")} not in this lesson yet</p>
        ) : null}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-pill"
            className="relative z-10 -mr-1.5 text-muted-foreground"
            aria-label={`Actions for ${unit.title}`}
          >
            <MoreIcon aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuGroup>
            <DropdownMenuItem asChild>
              <Link href={unitHref(projectId, unit.id, "test")}>
                <PracticeIcon aria-hidden="true" />
                Practice
              </Link>
            </DropdownMenuItem>
            {hasLesson(unit) ? (
              <DropdownMenuItem asChild>
                <Link href={unitHref(projectId, unit.id, "cards")}>
                  <CardsIcon aria-hidden="true" />
                  Cards
                </Link>
              </DropdownMenuItem>
            ) : null}
            {speak ? (
              <DropdownMenuItem asChild>
                <Link href={unitHref(projectId, unit.id, "listen")}>
                  <HeadphonesIcon aria-hidden="true" />
                  Listen
                </Link>
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuGroup>
          <DropdownMenuGroup>
            <DropdownMenuItem onSelect={onAddMaterial}>
              <AddIcon aria-hidden="true" />
              Add material
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href={`${projectHref(projectId, "sources")}/find?unit=${encodeURIComponent(unit.id)}`}>
                <HugeiconsIcon icon={GlobalSearchIcon} aria-hidden="true" />
                Find sources
              </Link>
            </DropdownMenuItem>
            {newFiles && !updating ? (
              <DropdownMenuItem
                onSelect={() => {
                  setUpdateError(null)
                  void startTeachUpdate(String(unit.id)).then(setUpdateError)
                }}
              >
                <RestartIcon aria-hidden="true" />
                Update lesson
              </DropdownMenuItem>
            ) : null}
            {failure && !updating ? (
              <DropdownMenuItem onSelect={() => void dismissFailure()}>
                <CancelIcon aria-hidden="true" />
                Dismiss error
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuGroup>
          <DropdownMenuGroup>
            <DropdownMenuItem
              onSelect={() => {
                setTitle(unit.title)
                setError("")
                setRenaming(true)
              }}
            >
              <EditIcon aria-hidden="true" />
              Rename
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={isFirst}
              onSelect={() => void move({ unitId: unit.id, direction: "earlier" })}
            >
              <HugeiconsIcon icon={ArrowUp02Icon} aria-hidden="true" />
              Move earlier
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={isLast}
              onSelect={() => void move({ unitId: unit.id, direction: "later" })}
            >
              <HugeiconsIcon icon={ArrowDown02Icon} aria-hidden="true" />
              Move later
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => openShare({ kind: "unit", projectId, id: unit.id, title: unit.title })}>
              <ShareIcon aria-hidden="true" />
              Share unit
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuGroup>
            <DropdownMenuItem variant="destructive" onSelect={startRemove}>
              <DeleteIcon aria-hidden="true" />
              Remove unit
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={renaming} onOpenChange={setRenaming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename unit</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void saveTitle()
            }}
            className="space-y-3"
          >
            <label htmlFor={`unit-title-${unit.id}`} className="sr-only">
              Unit title
            </label>
            <Input
              id={`unit-title-${unit.id}`}
              value={title}
              maxLength={160}
              onChange={(event) => setTitle(event.target.value)}
              className="min-h-11"
              autoFocus
            />
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRenaming(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!title.trim()}>
                Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={removing} onOpenChange={(open) => !busy && setRemoving(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove {unit.title}?</DialogTitle>
            <DialogDescription>
              Its lesson and lesson progress are removed. Its {fileCount}{" "}
              {fileCount === 1 ? "file stays" : "files stay"} in the project, and your answers and XP
              still count.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor={`unit-destination-${unit.id}`}>Move its material to</Label>
            <Select value={destination} onValueChange={setDestination}>
              <SelectTrigger id={`unit-destination-${unit.id}`} className="min-h-11 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_UNIT}>Not in a unit</SelectItem>
                {otherUnits.map((other) => (
                  <SelectItem key={other.id} value={other.id}>
                    {other.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {removeError ? (
            <p role="alert" className="text-sm text-destructive">
              {removeError}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setRemoving(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => void confirmRemove()}
            >
              {busy ? "Removing…" : "Remove unit"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </li>
  )
}
