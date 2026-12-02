"use client"

/**
 * The module's source files, grouped the way the learning path is: by unit,
 * then reference books, files not in a unit, and exam papers. Long lists
 * start with each group folded so the units read as an index. Each file opens
 * from anywhere on its row and can be downloaded, renamed, put in one or more
 * units (a shared file is listed under each), or deleted. Upload and
 * preparation state comes from the Sources page
 * through props.
 */

import Link from "next/link"
import { useMutation } from "convex/react"
import { ConvexError } from "convex/values"
import { useState } from "react"

import type {
  ProjectFileIngestion,
  ProjectFilePreparation,
  ProjectFileSource,
  ProjectFileUnit,
} from "@/components/projects/project-files"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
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
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  ArrowRightIcon,
  FileIcon,
  LayersIcon,
  LinkIcon,
  LoadingIcon,
  RotateLeftIcon,
  SearchIcon,
} from "@/components/ui/icon"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Progress } from "@/components/ui/progress"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { sourceDisplayName, sourceTypeLabel } from "@/lib/source-display"
import { PLACEMENT_CHANGED } from "@/lib/source-placement"

/** Files listed before the filter box appears; short lists are easy to scan. */
const FILTER_THRESHOLD = 6

/** Group key and units dialog choice for the module's reference books. */
const REFERENCE = "reference"

/** Group key and units dialog choice for leaving a file outside every unit. */
const UNSORTED = "unsorted"

/** Props for the grouped source list. */
type SourceListProps = {
  projectId: string
  sources: ProjectFileSource[]
  units: ProjectFileUnit[]
  ingestion: ProjectFileIngestion[]
  preparation: ProjectFilePreparation[]
  onRetryIngestion?: (sourceId: string) => void | Promise<void>
}

/** A failure whose message is already written for the learner. */
class LearnerFacingError extends Error {}

/** One heading and its files. */
type SourceGroup = { key: string; title: string; note?: string; sources: ProjectFileSource[] }

/** Formats byte sizes without exposing implementation details in the file list. */
export function formatSize(sizeBytes?: number): string | undefined {
  if (sizeBytes === undefined || !Number.isFinite(sizeBytes)) return undefined
  if (sizeBytes < 1024) return `${sizeBytes} B`
  if (sizeBytes < 1024 * 1024) return `${Math.round(sizeBytes / 1024)} KB`
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`
}

/** Returns an accessible label and badge style for each source lifecycle state. */
function sourceStatus(
  source: ProjectFileSource,
  ingestionJob: ProjectFileIngestion | undefined,
  preparationJob: ProjectFilePreparation | undefined
) {
  if (source.unsupported && !preparationJob)
    return { label: "Original saved", variant: "outline" as const }
  if (
    ingestionJob?.status === "failed" ||
    preparationJob?.status === "failed" ||
    preparationJob?.leaseExpired ||
    source.status === "failed"
  )
    return { label: "Needs attention", variant: "destructive" as const }
  if (ingestionJob?.status === "running" || ingestionJob?.status === "queued")
    return {
      label: ingestionJob.status === "queued" ? "Queued" : "Ingesting",
      variant: "outline" as const,
    }
  if (preparationJob?.status === "queued" || preparationJob?.status === "leased")
    return {
      label: preparationJob.status === "queued" ? "Queued" : "Preparing",
      variant: "outline" as const,
    }
  if (preparationJob?.status === "completed")
    return { label: "Ready", variant: "secondary" as const }
  if (source.status === "processing") return { label: "Preparing", variant: "outline" as const }
  return { label: "Ready", variant: "secondary" as const }
}

/** Returns the most useful recoverable error for a source row. */
function sourceError(
  source: ProjectFileSource,
  ingestionJob: ProjectFileIngestion | undefined,
  preparationJob: ProjectFilePreparation | undefined
): string | undefined {
  if (ingestionJob?.error) return ingestionJob.error
  if (preparationJob?.error) return preparationJob.error
  if (preparationJob?.leaseExpired) return "Preparation stopped before it finished. Retry to resume."
  return source.error
}

/** Returns preparation progress as a percentage when a chunk count is known. */
function preparationProgress(preparationJob: ProjectFilePreparation | undefined): number | undefined {
  if (
    preparationJob?.status === "completed" ||
    preparationJob?.totalChunks === undefined ||
    preparationJob.totalChunks <= 0
  )
    return undefined
  return Math.min(100, ((preparationJob.nextChunkOrdinal ?? 0) / preparationJob.totalChunks) * 100)
}

/** Describes a file's type, size, and upload date in one short line. */
function sourceDetails(source: ProjectFileSource): string {
  const added = source.createdAt
    ? `Added ${new Date(source.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })}`
    : undefined
  return [sourceTypeLabel(source), formatSize(source.sizeBytes), added].filter(Boolean).join(" · ")
}

/** Draws the row icon for a file's type: slides, links and web pages, or a plain file. */
function SourceTypeIcon({ source }: { source: ProjectFileSource }) {
  const type = sourceTypeLabel(source)
  const props = { className: "shrink-0 text-muted-foreground", size: 18, "aria-hidden": true } as const
  if (type === "Slides") return <LayersIcon {...props} />
  if (type === "Link" || type === "Web page") return <LinkIcon {...props} />
  return <FileIcon {...props} />
}

/** Lists every unit a file belongs to, home unit first; empty when it is in none. */
function sourceUnitIds(source: ProjectFileSource): string[] {
  const placement = source.placement
  if (placement?.kind !== "unit") return []
  return (placement.unitIds ?? [placement.unitId]).map(String)
}

/**
 * Sorts files into the learning path's units in order, then reference books,
 * files not in a unit, and exam papers. Empty groups are left out.
 */
function groupSources(sources: ProjectFileSource[], units: ProjectFileUnit[]): SourceGroup[] {
  const known = new Set(units.map((unit) => String(unit.id)))
  // A file shared with several units is listed under each of them.
  const inUnit = (unitId: string) => sources.filter((source) => sourceUnitIds(source).includes(unitId))
  const groups: SourceGroup[] = units.map((unit) => ({
    key: String(unit.id),
    title: unit.title,
    sources: inUnit(String(unit.id)),
  }))
  groups.push(
    {
      key: REFERENCE,
      title: "Reference books",
      note: "The tutor searches these for every unit.",
      sources: sources.filter((source) => source.placement?.kind === "reference"),
    },
    {
      key: UNSORTED,
      title: "Not in a unit",
      sources: sources.filter(
        (source) =>
          !source.placement ||
          source.placement.kind === "unsorted" ||
          // Units removed while this page was open: show their files rather than hide them.
          (source.placement.kind === "unit" && !sourceUnitIds(source).some((id) => known.has(id)))
      ),
    },
    {
      key: "exam",
      title: "Exam papers",
      note: "Delete these by deleting their paper in Practice.",
      sources: sources.filter((source) => source.placement?.kind === "exam"),
    }
  )
  return groups.filter((group) => group.sources.length)
}

/**
 * Renders the module's files grouped by unit, with a filter for long lists.
 * In a long list every group starts folded, so the page reads as an index of
 * units; a search opens every group with a match.
 */
export function SourceList({
  projectId,
  sources,
  units,
  ingestion,
  preparation,
  onRetryIngestion,
}: SourceListProps) {
  const [filter, setFilter] = useState("")
  // Groups the learner has opened or closed; untouched groups use the default.
  const [toggled, setToggled] = useState<Record<string, boolean>>({})
  // The open management dialog lives here, not in a row, so it stays open
  // when saving moves the file to another group and its row remounts.
  const [active, setActive] = useState<ActiveDialog | null>(null)
  const query = filter.trim().toLowerCase()
  const shown = query
    ? sources.filter(
        (source) =>
          source.filename.toLowerCase().includes(query) ||
          sourceDisplayName(source.filename).toLowerCase().includes(query)
      )
    : sources
  const groups = groupSources(shown, units)
  const long = sources.length > FILTER_THRESHOLD

  if (!sources.length) return <p className="text-sm text-muted-foreground">No sources yet.</p>

  /**
   * Whether a group's files are showing: short lists stay open, and a search
   * opens every group with a match and pauses folding until it is cleared.
   */
  const isOpen = (key: string) => Boolean(query) || (toggled[key] ?? !long)
  // Looked up in every file, not just those matching the filter, so typing
  // in the filter never closes a dialog. A file deleted elsewhere closes it,
  // and so does one that became an exam paper while its units were open.
  const found = active
    ? sources.find((source) => String(source._id) === active.sourceId)
    : undefined
  const activeSource =
    found && !(active?.dialog === "move" && found.placement?.kind === "exam") ? found : undefined

  return (
    <div className="space-y-4">
      {long ? (
        <div className="relative sm:max-w-sm">
          <label htmlFor="source-filter" className="sr-only">
            Find a file
          </label>
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            id="source-filter"
            type="search"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Find a file"
            className="min-h-11 rounded-full pl-10"
          />
        </div>
      ) : null}
      {groups.length ? (
        <div className="space-y-2">
          {groups.map((group) => (
            <Collapsible
              key={group.key}
              asChild
              open={isOpen(group.key)}
              onOpenChange={(open) => setToggled((current) => ({ ...current, [group.key]: open }))}
              disabled={Boolean(query)}
            >
              <section
                aria-labelledby={`source-group-${group.key}`}
                className="rounded-xl border border-border bg-card"
              >
                <h3 id={`source-group-${group.key}`}>
                  <CollapsibleTrigger className="group flex min-h-12 w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-default disabled:hover:bg-transparent sm:px-4">
                    <ArrowRightIcon
                      aria-hidden="true"
                      className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90 motion-reduce:transition-none"
                    />
                    <span className="min-w-0 flex-1 font-medium break-words">{group.title}</span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {group.sources.length} {group.sources.length === 1 ? "file" : "files"}
                    </span>
                  </CollapsibleTrigger>
                </h3>
                <CollapsibleContent className="border-t border-border/70">
                  {group.note ? (
                    <p className="px-3 pt-2.5 text-xs text-muted-foreground sm:px-4">{group.note}</p>
                  ) : null}
                  <ul className="divide-y divide-border/70">
                    {group.sources.map((source) => (
                      <SourceRow
                        key={String(source._id)}
                        projectId={projectId}
                        source={source}
                        units={units}
                        groupKey={group.key}
                        ingestionJob={ingestion.find((item) => item.sourceId === String(source._id))}
                        preparationJob={preparation.find((item) => item.sourceId === String(source._id))}
                        onRetryIngestion={onRetryIngestion}
                        onOpenDialog={(dialog) =>
                          setActive((current) => ({
                            sourceId: String(source._id),
                            dialog,
                            key: (current?.key ?? 0) + 1,
                          }))
                        }
                      />
                    ))}
                  </ul>
                </CollapsibleContent>
              </section>
            </Collapsible>
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No files match “{filter.trim()}”.</p>
      )}
      {active && activeSource ? (
        <SourceDialog
          key={active.key}
          projectId={projectId}
          source={activeSource}
          units={units}
          dialog={active.dialog}
          onClose={() => setActive(null)}
        />
      ) : null}
    </div>
  )
}

/** Props for one file row. */
type SourceRowProps = {
  projectId: string
  source: ProjectFileSource
  units: ProjectFileUnit[]
  /** The group the row is listed under, so a shared file can name its other units. */
  groupKey: string
  ingestionJob?: ProjectFileIngestion
  preparationJob?: ProjectFilePreparation
  onRetryIngestion?: (sourceId: string) => void | Promise<void>
  /** Opens one of the file's management dialogs. */
  onOpenDialog: (dialog: RowDialog) => void
}

/** A file's management dialogs. */
type RowDialog = "rename" | "move" | "delete"

/**
 * The dialog open on the Sources page and the file it is for. `key` changes
 * on every open, so each one starts from the file's current state.
 */
type ActiveDialog = { sourceId: string; dialog: RowDialog; key: number }

/** Radio value for keeping a file in the units ticked below it. */
const IN_UNITS = "units"

/** Where the units dialog puts a file: ticked units, the reference books, or no unit. */
type Placement = { where: typeof IN_UNITS | typeof REFERENCE | typeof UNSORTED; unitIds: string[] }

/**
 * Returns the units dialog's starting state for a file's current place. Units
 * removed while the page was open are dropped, and a file left with none
 * counts as not in a unit, as it is listed.
 */
function currentPlacement(source: ProjectFileSource, units: ProjectFileUnit[]): Placement {
  if (source.placement?.kind === "reference") return { where: REFERENCE, unitIds: [] }
  const known = new Set(units.map((unit) => String(unit.id)))
  const unitIds = sourceUnitIds(source).filter((id) => known.has(id))
  return unitIds.length ? { where: IN_UNITS, unitIds } : { where: UNSORTED, unitIds: [] }
}

/** Whether two placements put a file in the same place, ignoring unit order. */
function samePlacement(a: Placement, b: Placement): boolean {
  if (a.where !== b.where) return false
  if (a.where !== IN_UNITS) return true
  return a.unitIds.length === b.unitIds.length && a.unitIds.every((id) => b.unitIds.includes(id))
}

/** Renders one file with its state, preparation progress, and actions menu. */
function SourceRow({
  projectId,
  source,
  units,
  groupKey,
  ingestionJob,
  preparationJob,
  onRetryIngestion,
  onOpenDialog,
}: SourceRowProps) {
  const [retrying, setRetrying] = useState(false)
  const [retryError, setRetryError] = useState("")

  const sourceId = String(source._id)
  const isExam = source.placement?.kind === "exam"
  const state = sourceStatus(source, ingestionJob, preparationJob)
  const progress = preparationProgress(preparationJob)
  const href = `/projects/${encodeURIComponent(projectId)}/sources/${encodeURIComponent(sourceId)}`
  const downloadHref = `/api/sources/file?projectId=${encodeURIComponent(projectId)}&sourceId=${encodeURIComponent(sourceId)}`

  /** Retries extraction and keeps a failure visible beside the file. */
  async function retry() {
    if (!onRetryIngestion) return
    setRetrying(true)
    setRetryError("")
    try {
      await onRetryIngestion(sourceId)
    } catch (caught) {
      setRetryError(
        caught instanceof Error && caught.message.trim() ? caught.message : "The source could not be retried."
      )
    } finally {
      setRetrying(false)
    }
  }

  const name = sourceDisplayName(source.filename)
  // A shared file names its other units, in learning-path order.
  const memberOf = new Set(sourceUnitIds(source))
  const alsoIn = units
    .filter((unit) => memberOf.has(String(unit.id)) && String(unit.id) !== groupKey)
    .map((unit) => unit.title)

  return (
    <li className="relative px-3 py-2.5 transition-colors hover:bg-muted/40 sm:px-4">
      <div className="flex items-center gap-3">
        <SourceTypeIcon source={source} />
        <div className="min-w-0 flex-1">
          {/* The link's hit area covers the whole row; the menu sits above it. */}
          <Link
            href={href}
            title={source.filename === name ? undefined : source.filename}
            className="line-clamp-2 text-sm font-medium break-words after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
          >
            {name}
          </Link>
          <p className="mt-0.5 text-xs text-muted-foreground">{sourceDetails(source)}</p>
          {alsoIn.length ? (
            <p className="mt-0.5 text-xs text-muted-foreground">Also in {alsoIn.join(", ")}</p>
          ) : null}
        </div>
        {/* Ready is the normal state, so only states that need a look get a badge. */}
        {state.label !== "Ready" ? (
          <Badge variant={state.variant} className="shrink-0">
            {state.label}
          </Badge>
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              className="relative z-10 -my-1.5 min-h-10 min-w-10 shrink-0 rounded-full"
              aria-label={`Actions for ${name}`}
            >
              ⋯
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem asChild>
              <Link href={href}>Open</Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <a href={downloadHref} download>
                Download
              </a>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onOpenDialog("rename")}>Rename</DropdownMenuItem>
            {!isExam ? (
              <>
                <DropdownMenuItem onSelect={() => onOpenDialog("move")}>Change units…</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive data-[highlighted]:text-destructive"
                  onSelect={() => onOpenDialog("delete")}
                >
                  Delete…
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {progress !== undefined ? (
        <div className="mt-3 space-y-1.5">
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>Preparing study material</span>
            <span>{Math.round(progress)}%</span>
          </div>
          <Progress value={progress} aria-label={`Preparation ${Math.round(progress)} percent complete`} />
        </div>
      ) : null}
      {source.unsupported && !preparationJob ? (
        <p className="mt-1 pl-[30px] text-xs text-muted-foreground">
          Blitz cannot read this file type yet, so it is not used for teaching.
        </p>
      ) : null}
      {state.label === "Needs attention" ? (
        <div className="relative z-10 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          <span>
            {sourceError(source, ingestionJob, preparationJob) ||
              "This file could not be prepared for retrieval."}
          </span>
          {retryError ? <span className="basis-full text-xs">{retryError}</span> : null}
          {onRetryIngestion ? (
            <Button variant="outline" size="sm" disabled={retrying} onClick={() => void retry()}>
              {retrying ? (
                <LoadingIcon className="animate-spin motion-reduce:animate-none" size={14} />
              ) : (
                <RotateLeftIcon size={14} />
              )}
              {retrying ? "Retrying…" : "Retry"}
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  )
}

/** Props for a file's management dialog. */
type SourceDialogProps = {
  projectId: string
  /** The file as it is now; it updates while the dialog is open. */
  source: ProjectFileSource
  units: ProjectFileUnit[]
  dialog: RowDialog
  onClose: () => void
}

/** Returns where the server has a file now, for a units save to check against. */
function serverPlacement(source: ProjectFileSource): {
  place: Placement["where"]
  unitIds: Id<"units">[]
} {
  if (source.placement?.kind === "reference") return { place: REFERENCE, unitIds: [] }
  // Every unit the file is in, including any this page no longer lists.
  const unitIds = sourceUnitIds(source) as Id<"units">[]
  return { place: unitIds.length ? IN_UNITS : UNSORTED, unitIds }
}

/**
 * Renames, places, or deletes one file. It is rendered once by the list
 * rather than inside a row, so it stays open when a save moves the file to
 * another group. It mounts fresh for each open, starting from the file's
 * current state.
 */
function SourceDialog({ projectId, source, units, dialog, onClose }: SourceDialogProps) {
  const rename = useMutation(api.sources.rename)
  const setSourcePlacement = useMutation(api.units.setSourcePlacement)
  const [filename, setFilename] = useState(source.filename)
  const [placement, setPlacement] = useState(() => currentPlacement(source, units))
  // Where the file was when the units dialog opened. Edits are compared with
  // this, not the live data, so a change made elsewhere never looks like the
  // learner's own and is never silently undone by Save.
  const [openedAt, setOpenedAt] = useState(() => ({
    placement: currentPlacement(source, units),
    server: serverPlacement(source),
  }))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const sourceId = String(source._id)
  const name = sourceDisplayName(source.filename)
  // Units deleted while the dialog is open drop out of the choice, so they
  // can't make an empty choice look like a valid one.
  const known = new Set(units.map((unit) => String(unit.id)))
  const ticked = placement.unitIds.filter((id) => known.has(id))
  const chosen: Placement = placement.where === IN_UNITS ? { where: IN_UNITS, unitIds: ticked } : placement
  const changed = !samePlacement(chosen, openedAt.placement)
  const noUnitsTicked = placement.where === IN_UNITS && !ticked.length

  /**
   * Restarts the units dialog from where the file is now after it moved
   * elsewhere. `server` is the place the save was refused against, which can
   * be newer than this page's copy of the list.
   */
  function refreshPlacement(message: string, server = serverPlacement(source)): never {
    const unitIds = server.unitIds.filter((id) => known.has(id))
    const start: Placement =
      server.place === REFERENCE
        ? { where: REFERENCE, unitIds: [] }
        : unitIds.length
          ? { where: IN_UNITS, unitIds }
          : { where: UNSORTED, unitIds: [] }
    setPlacement(start)
    setOpenedAt({ placement: start, server })
    throw new LearnerFacingError(message)
  }

  /** Runs a dialog action, closing on success and keeping the dialog open with an error otherwise. */
  async function run(action: () => Promise<void>, failure: string) {
    setBusy(true)
    setError("")
    try {
      await action()
      onClose()
    } catch (caught) {
      // Convex errors carry request details, so only messages written for
      // the learner are shown as they are.
      if (caught instanceof LearnerFacingError) setError(caught.message)
      else if (caught instanceof ConvexError && typeof caught.data === "string") setError(caught.data)
      else setError(failure)
    } finally {
      setBusy(false)
    }
  }

  /** Saves the new file name. */
  const saveName = () =>
    run(async () => {
      await rename({ sourceId: source._id as Id<"sources">, filename })
    }, "The name could not be saved. Try again.")

  /**
   * Puts the file in the ticked units, the reference books, or out of every
   * unit. When the file moved since the dialog opened, nothing is saved: the
   * dialog reloads where it is and asks the learner to check again. Other
   * failures keep the learner's choice so they can adjust it.
   */
  const saveMove = () =>
    run(async () => {
      const movedElsewhere =
        "This file was moved while you were choosing. Check its units and save again."
      if (!samePlacement(openedAt.placement, currentPlacement(source, units)))
        refreshPlacement(movedElsewhere)
      try {
        await setSourcePlacement({
          sourceId: source._id as Id<"sources">,
          placement: {
            place: chosen.where,
            unitIds: chosen.where === IN_UNITS ? (ticked as Id<"units">[]) : [],
          },
          expected: openedAt.server,
        })
      } catch (caught) {
        const data =
          caught instanceof ConvexError
            ? (caught.data as { code?: unknown; current?: ReturnType<typeof serverPlacement> })
            : undefined
        if (data && typeof data === "object" && data.code === PLACEMENT_CHANGED)
          refreshPlacement(movedElsewhere, data.current)
        throw caught
      }
    }, "The file could not be moved. Try again.")

  /** Deletes the file through the route that also removes the stored original. */
  const confirmDelete = () =>
    run(async () => {
      const response = await fetch("/api/sources/delete", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId, sourceId }),
      })
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string }
        throw new LearnerFacingError(payload.error || "The file could not be deleted. Try again.")
      }
    }, "The file could not be deleted. Try again.")

  /** Ticks or unticks one unit in the units dialog. */
  function toggleUnit(unitId: string, checked: boolean) {
    setPlacement((current) => ({
      where: IN_UNITS,
      unitIds: checked
        ? [...current.unitIds.filter((id) => id !== unitId), unitId]
        : current.unitIds.filter((id) => id !== unitId),
    }))
  }

  return (
      <Dialog open onOpenChange={(next) => !busy && !next && onClose()}>
        <DialogContent>
          {dialog === "rename" ? (
            <form
              onSubmit={(event) => {
                event.preventDefault()
                void saveName()
              }}
              className="space-y-4"
            >
              <DialogHeader>
                <DialogTitle>Rename file</DialogTitle>
              </DialogHeader>
              <label htmlFor={`source-name-${sourceId}`} className="sr-only">
                File name
              </label>
              <Input
                id={`source-name-${sourceId}`}
                value={filename}
                maxLength={200}
                onChange={(event) => setFilename(event.target.value)}
                className="min-h-11"
                autoFocus
              />
              <DialogError message={error} />
              <DialogFooter>
                <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
                  Cancel
                </Button>
                <Button type="submit" disabled={busy || !filename.trim()}>
                  Save
                </Button>
              </DialogFooter>
            </form>
          ) : dialog === "move" ? (
            <div className="space-y-4">
              <DialogHeader>
                <DialogTitle>Units for {name}</DialogTitle>
                <DialogDescription>
                  Tick every unit that should teach this file. A unit you&apos;ve already been
                  taught picks it up when you choose Update lesson.
                </DialogDescription>
              </DialogHeader>
              <RadioGroup
                aria-label="Where this file goes"
                value={placement.where}
                onValueChange={(where) =>
                  setPlacement((current) => ({ ...current, where: where as Placement["where"] }))
                }
                disabled={busy}
              >
                <label
                  htmlFor={`source-in-units-${sourceId}`}
                  className="flex cursor-pointer items-center gap-2 text-sm font-medium"
                >
                  <RadioGroupItem value={IN_UNITS} id={`source-in-units-${sourceId}`} />
                  In units
                </label>
                {placement.where === IN_UNITS ? (
                  <fieldset className="ml-6 space-y-1">
                    <legend className="sr-only">Units</legend>
                    {units.length ? (
                      <div className="max-h-64 space-y-1 overflow-y-auto pr-1">
                        {units.map((unit) => {
                          const id = String(unit.id)
                          const inputId = `source-unit-${sourceId}-${id}`
                          return (
                            <label
                              key={id}
                              htmlFor={inputId}
                              className="flex min-h-10 cursor-pointer items-center gap-3 rounded-md px-2 text-sm hover:bg-muted/50"
                            >
                              <Checkbox
                                id={inputId}
                                checked={placement.unitIds.includes(id)}
                                onCheckedChange={(checked) => toggleUnit(id, checked === true)}
                                disabled={busy}
                              />
                              <span className="min-w-0 break-words">{unit.title}</span>
                            </label>
                          )
                        })}
                      </div>
                    ) : (
                      <p className="px-2 text-sm text-muted-foreground">This module has no units yet.</p>
                    )}
                  </fieldset>
                ) : null}
                <label
                  htmlFor={`source-reference-${sourceId}`}
                  className="flex cursor-pointer items-center gap-2 text-sm font-medium"
                >
                  <RadioGroupItem value={REFERENCE} id={`source-reference-${sourceId}`} />
                  Reference books
                </label>
                <label
                  htmlFor={`source-unsorted-${sourceId}`}
                  className="flex cursor-pointer items-center gap-2 text-sm font-medium"
                >
                  <RadioGroupItem value={UNSORTED} id={`source-unsorted-${sourceId}`} />
                  Not in a unit
                </label>
              </RadioGroup>
              {noUnitsTicked ? (
                <p className="text-xs text-muted-foreground">Tick at least one unit.</p>
              ) : null}
              <DialogError message={error} />
              <DialogFooter>
                <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  disabled={busy || !changed || noUnitsTicked}
                  onClick={() => void saveMove()}
                >
                  {busy ? "Saving…" : "Save units"}
                </Button>
              </DialogFooter>
            </div>
          ) : dialog === "delete" ? (
            <div className="space-y-4">
              <DialogHeader>
                <DialogTitle>Delete {name}?</DialogTitle>
                <DialogDescription>
                  This deletes the file from Blitz and from the module&apos;s folder on this
                  computer. Questions made only from it leave your drills. Your answers and XP
                  still count.
                </DialogDescription>
              </DialogHeader>
              <DialogError message={error} />
              <DialogFooter>
                <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
                  Cancel
                </Button>
                <Button type="button" variant="destructive" disabled={busy} onClick={() => void confirmDelete()}>
                  {busy ? "Deleting…" : "Delete file"}
                </Button>
              </DialogFooter>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
  )
}

/** Shows a dialog action's failure, or nothing. */
function DialogError({ message }: { message: string }) {
  return message ? (
    <p role="alert" className="text-sm text-destructive">
      {message}
    </p>
  ) : null
}
