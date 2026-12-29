"use client"

/**
 * The row under the search field that narrows results: a chip for each kind
 * with something in it, the most used first, and a menu of projects. On a
 * phone the projects are a sheet, with room for long names.
 */

import { useState, type ReactNode } from "react"

import { useIconsShown } from "@/components/projects/icon-visibility"
import { ProjectIcon } from "@/components/projects/project-icon"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ArrowDownIcon, CheckIcon, FolderIcon } from "@/components/ui/icon"
import type { Doc } from "@/convex/_generated/dataModel"
import { SEARCH_KIND_NAMES, SEARCH_KINDS, type SearchFilters, type SearchKind } from "@/lib/search"
import { cn } from "@/lib/utils"

/** The menu's value for no project in particular. */
const ALL = "all"

/** One chip. */
function Chip({ chosen, onChoose, children }: { chosen: boolean; onChoose: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={chosen}
      // The field keeps the keyboard, so typing can carry on.
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" })
        onChoose()
      }}
      className={cn(
        "h-10 shrink-0 cursor-pointer rounded-full px-3.5 text-[15px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset md:h-9",
        chosen ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted hover:text-foreground"
      )}
    >
      {children}
    </button>
  )
}

/** A project's own icon, or a folder where icons are turned off or for all of them. */
function ProjectMark({ project }: { project?: Doc<"projects"> }) {
  const icons = useIconsShown("projects")
  return project && icons ? (
    <ProjectIcon project={project} size="sm" />
  ) : (
    <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center text-muted-foreground">
      <FolderIcon className="size-4.5" />
    </span>
  )
}

/** Props for choosing a project. */
type ProjectChoiceProps = {
  /** The projects with something found in them. */
  projects: readonly Doc<"projects">[]
  chosen: Doc<"projects"> | undefined
  onChoose: (projectId: string | null) => void
}

/** The look of the button that opens the projects. */
function projectButton(chosen: boolean): string {
  return cn(
    "ml-1 h-10 max-w-[45%] shrink-0 gap-1.5 rounded-full pr-2.5 pl-3.5 text-[15px] md:h-9 md:max-w-60",
    chosen && "bg-accent text-accent-foreground hover:bg-accent aria-expanded:bg-accent aria-expanded:text-accent-foreground"
  )
}

/** The projects in a menu, on a computer. */
function ProjectMenu({ projects, chosen, onChoose, onDone }: ProjectChoiceProps & { onDone: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="secondary" className={cn(projectButton(Boolean(chosen)), "max-md:hidden")}>
          <span className="truncate">{chosen?.title ?? "All projects"}</span>
          <ArrowDownIcon className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="max-h-[60vh] w-80 overflow-y-auto"
        onCloseAutoFocus={(event) => {
          // Back to typing, rather than to the button.
          event.preventDefault()
          onDone()
        }}
      >
        <DropdownMenuRadioGroup
          value={chosen?._id ?? ALL}
          onValueChange={(value) => onChoose(value === ALL ? null : value)}
        >
          <DropdownMenuRadioItem value={ALL}>
            <ProjectMark />
            <span className="min-w-0 flex-1 truncate">All projects</span>
          </DropdownMenuRadioItem>
          {projects.map((project) => (
            <DropdownMenuRadioItem key={project._id} value={project._id}>
              <ProjectMark project={project} />
              <span className="min-w-0 flex-1 truncate">{project.title}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The projects in a sheet, on a phone. It stays up, so the choice can be seen and changed. */
function ProjectSheet({ projects, chosen, onChoose }: ProjectChoiceProps) {
  const [open, setOpen] = useState(false)
  /** One project, or all of them. */
  const row = (project?: Doc<"projects">) => {
    const picked = project?._id === chosen?._id
    return (
      <button
        key={project?._id ?? ALL}
        type="button"
        role="radio"
        aria-checked={picked}
        onClick={() => onChoose(project?._id ?? null)}
        className="flex min-h-13 w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-base active:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <ProjectMark project={project} />
        <span className="min-w-0 flex-1 break-words">{project?.title ?? "All projects"}</span>
        {picked ? <CheckIcon aria-hidden="true" className="size-5 shrink-0 text-brand" /> : null}
      </button>
    )
  }
  return (
    <>
      <Button
        type="button"
        variant="secondary"
        aria-haspopup="dialog"
        className={cn(projectButton(Boolean(chosen)), "md:hidden")}
        onClick={() => setOpen(true)}
      >
        <span className="truncate">{chosen?.title ?? "Project"}</span>
        <ArrowDownIcon className="size-4" />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent showCloseButton={false} aria-describedby={undefined} className="gap-0 p-0 max-sm:max-h-[80dvh]">
          <DialogTitle className="sr-only">Project</DialogTitle>
          <div role="radiogroup" aria-label="Project" className="min-h-0 overflow-y-auto px-2 pt-6 pb-2">
            {row()}
            {projects.map(row)}
          </div>
          <div className="sticky bottom-0 bg-popover p-3">
            <Button type="button" variant="brand" size="pill-lg" className="w-full" onClick={() => setOpen(false)}>
              Show results
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

/**
 * Draws the row.
 * @param kinds - Kinds with something found, in the order they show.
 * @param onDone - Returns the keyboard to the field once a menu has closed.
 */
export function SearchFilterRow({
  filters,
  kinds,
  projects,
  chosenProject,
  onKind,
  onProject,
  onDone,
}: {
  filters: SearchFilters
  kinds: readonly SearchKind[]
  projects: readonly Doc<"projects">[]
  chosenProject: Doc<"projects"> | undefined
  onKind: (kind: SearchKind | null) => void
  onProject: (projectId: string | null) => void
  onDone: () => void
}) {
  // The chosen one stays when it finds nothing, so it can be taken off.
  const shown = SEARCH_KINDS.filter((kind) => kinds.includes(kind) || kind === filters.kind)
  const offered = chosenProject && !projects.includes(chosenProject) ? [chosenProject, ...projects] : projects
  const choice = { projects: offered, chosen: chosenProject, onChoose: onProject }
  return (
    <div className="flex shrink-0 items-center px-3 pb-2">
      <div
        role="group"
        aria-label="Type"
        className="flex min-w-0 flex-1 gap-0.5 overflow-x-auto overscroll-x-contain [scrollbar-width:none]"
      >
        <Chip chosen={!filters.kind} onChoose={() => onKind(null)}>
          All
        </Chip>
        {shown.map((kind) => (
          <Chip key={kind} chosen={filters.kind === kind} onChoose={() => onKind(filters.kind === kind ? null : kind)}>
            {SEARCH_KIND_NAMES[kind].many}
          </Chip>
        ))}
      </div>
      <ProjectMenu {...choice} onDone={onDone} />
      <ProjectSheet {...choice} />
    </div>
  )
}
