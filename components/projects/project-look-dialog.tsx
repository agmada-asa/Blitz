"use client"

/**
 * The "Icon and colour" window from a project's menu. Each choice is saved as
 * soon as it is pressed and shows everywhere at once, the tile at the top
 * included, so the window only needs a Done button. Choosing an icon, or
 * letters, stops Blitz changing the icon on its own.
 */

import { HugeiconsIcon } from "@hugeicons/react"
import { useMutation } from "convex/react"
import { ConvexError } from "convex/values"
import { useState } from "react"

import {
  PROJECT_ICON_SVGS,
  ProjectIcon,
  projectColour,
  projectTileStyle,
  type ProjectLook,
} from "@/components/projects/project-icon"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import {
  PROJECT_COLOURS,
  PROJECT_ICON_GROUPS,
  projectLetters,
} from "@/lib/project-look"
import { cn } from "@/lib/utils"

/** The look of one option button: a square the size of a comfortable tap, quiet until chosen. */
const OPTION =
  "grid h-10 min-w-0 cursor-pointer place-items-center rounded-[10px] outline-none focus-visible:ring-2 focus-visible:ring-ring"

/**
 * Renders the window.
 * @param project The project as saved; the window shows its choices before the save comes back.
 * @param open Whether the window is open.
 * @param onOpenChange Called to close it.
 * @param onCloseAutoFocus Where focus goes when it closes, such as back to the menu's button.
 */
export function ProjectLookDialog({
  project,
  open,
  onOpenChange,
  onCloseAutoFocus,
}: {
  project: ProjectLook
  open: boolean
  onOpenChange: (open: boolean) => void
  onCloseAutoFocus?: (event: Event) => void
}) {
  const save = useMutation(api.projects.setProjectLook)
  // Choices pressed in this window, shown until the saved project catches up.
  const [chosen, setChosen] = useState<{ colour?: string; icon?: string }>({})
  const [error, setError] = useState("")
  const look: ProjectLook = {
    ...project,
    colour: chosen.colour ?? project.colour,
    icon: chosen.icon === undefined ? project.icon : chosen.icon || undefined,
  }
  const colour = projectColour(look)
  const tile = projectTileStyle(colour)

  /** Saves one choice, and puts it back if the save fails. An empty icon means letters. */
  async function choose(change: { colour?: string; icon?: string }) {
    const before = chosen
    setChosen({ ...chosen, ...change })
    setError("")
    try {
      await save({ projectId: project._id as Id<"projects">, ...change })
    } catch (cause) {
      setChosen(before)
      setError(
        cause instanceof ConvexError && typeof cause.data === "string"
          ? cause.data
          : "That change couldn't be saved. Try again."
      )
    }
  }

  /** Closes the window and forgets its unsaved view, so it opens on the saved look next time. */
  function close() {
    setChosen({})
    setError("")
    onOpenChange(false)
  }

  /** Draws one icon option, or the letters option when `icon` is empty. */
  const option = (icon: string, label: string) => {
    const selected = (look.icon ?? "") === icon
    return (
      <button
        key={icon || "letters"}
        type="button"
        aria-label={label}
        title={label}
        aria-pressed={selected}
        onClick={() => void choose({ icon })}
        className={cn(
          OPTION,
          !selected &&
            "text-muted-foreground hover:bg-muted hover:text-foreground",
          !icon && "text-[15px] font-semibold"
        )}
        style={selected ? tile : undefined}
      >
        {icon ? (
          <HugeiconsIcon
            icon={PROJECT_ICON_SVGS[icon]}
            size={21}
            strokeWidth={1.8}
          />
        ) : (
          projectLetters(project.title)
        )}
      </button>
    )
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => (next ? onOpenChange(true) : close())}
    >
      <DialogContent
        aria-describedby={undefined}
        onCloseAutoFocus={onCloseAutoFocus}
        // One column no wider than the window, so a long project name truncates instead of widening it.
        className="grid-cols-[minmax(0,1fr)]"
      >
        <DialogHeader>
          <DialogTitle className="flex min-w-0 items-center gap-3 pr-10">
            <ProjectIcon project={look} size="lg" />
            <span className="min-w-0 truncate">{project.title}</span>
          </DialogTitle>
        </DialogHeader>
        <div
          role="group"
          aria-label="Colour"
          className="flex justify-between gap-1.5 sm:justify-start sm:gap-3"
        >
          {PROJECT_COLOURS.map((option) => (
            <button
              key={option}
              type="button"
              aria-label={option[0].toUpperCase() + option.slice(1)}
              aria-pressed={colour === option}
              onClick={() => void choose({ colour: option })}
              className={cn(
                "relative size-7.5 shrink-0 cursor-pointer rounded-full outline-none after:absolute after:-inset-1.5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-3 focus-visible:ring-offset-popover",
                colour === option &&
                  "ring-2 ring-foreground ring-offset-3 ring-offset-popover"
              )}
              style={{ backgroundColor: `var(--project-${option})` }}
            />
          ))}
        </div>
        <div className="grid gap-3">
          <div
            role="group"
            aria-label="Letters"
            className="grid grid-cols-8 gap-0.5"
          >
            {option("", `Letters (${projectLetters(project.title)})`)}
          </div>
          {PROJECT_ICON_GROUPS.map((group) => (
            <section key={group.name} aria-label={group.name}>
              <h3 className="pb-1 text-sm font-medium text-muted-foreground">
                {group.name}
              </h3>
              <div className="grid grid-cols-8 gap-0.5">
                {group.icons.map((icon) => option(icon.key, icon.label))}
              </div>
            </section>
          ))}
        </div>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button
            type="button"
            variant="brand"
            className="h-11"
            onClick={close}
          >
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
