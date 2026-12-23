"use client"

/** The dialogs opened from a unit's ⋯ menu: its sources, restarting the lesson and ending the session. */

import Link from "next/link"

import type { UnitContext } from "@/components/learn/unit-header"
import { SessionSummary } from "@/components/progress/session-summary"
import { projectHref } from "@/components/projects/project-page"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { FileIcon } from "@/components/ui/icon"
import type { Id } from "@/convex/_generated/dataModel"
import { restartSitting } from "@/lib/client/teach-sitting"
import { sourceDisplayName } from "@/lib/source-display"

/** What every dialog here needs to open, close and give focus back. */
type UnitDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCloseAutoFocus: (event: Event) => void
}

/** One of the unit's files. */
type UnitSource = { id: Id<"sources">; filename: string; hasText: boolean }

/** Styles a file's row, whether it opens beside the lesson or on its own page. */
const SOURCE_ROW =
  "flex min-h-13 w-full items-center gap-3 rounded-xl px-2 text-left text-base outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"

/**
 * Lists the unit's files.
 * @param onOpen Opens a file beside the lesson; without it each file links to its own page.
 */
export function UnitSourcesDialog({
  projectId,
  sources,
  onOpen,
  ...dialog
}: UnitDialogProps & {
  projectId: string
  sources: readonly UnitSource[]
  onOpen?: (source: UnitSource) => void
}) {
  /** Renders a file's icon and name. */
  const name = (source: UnitSource) => (
    <>
      <FileIcon aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 py-2.5 leading-snug break-words">{sourceDisplayName(source.filename)}</span>
    </>
  )
  return (
    <Dialog open={dialog.open} onOpenChange={dialog.onOpenChange}>
      <DialogContent onCloseAutoFocus={dialog.onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>Sources</DialogTitle>
          <DialogDescription>
            {sources.length ? "The files this lesson is taught from." : "This unit has no files yet."}
          </DialogDescription>
        </DialogHeader>
        {sources.length ? (
          <ul className="-mx-2">
            {sources.map((source) => (
              <li key={source.id}>
                {onOpen ? (
                  <button
                    type="button"
                    disabled={!source.hasText}
                    className={SOURCE_ROW}
                    onClick={() => {
                      dialog.onOpenChange(false)
                      onOpen(source)
                    }}
                  >
                    {name(source)}
                  </button>
                ) : (
                  <Link
                    href={`${projectHref(projectId, "sources")}/${encodeURIComponent(String(source.id))}`}
                    className={SOURCE_ROW}
                  >
                    {name(source)}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        ) : null}
        <DialogFooter>
          <Button asChild variant="secondary">
            <Link href={projectHref(projectId, "sources")}>All sources</Link>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Asks before the lesson is planned and taught again from the beginning. */
export function RestartLessonDialog({ onRestart, ...dialog }: UnitDialogProps & { onRestart: () => void }) {
  return (
    <Dialog open={dialog.open} onOpenChange={dialog.onOpenChange}>
      <DialogContent onCloseAutoFocus={dialog.onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>Restart lesson?</DialogTitle>
          <DialogDescription>
            The lesson is planned and taught again from the beginning. Your answers stay in Practice.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="secondary" onClick={() => dialog.onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              dialog.onOpenChange(false)
              onRestart()
            }}
          >
            Restart lesson
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Shows what this session added up to before the learner leaves.
 * @param since When the learner sat down with the unit.
 */
export function EndSessionDialog({ unit, since, ...dialog }: UnitDialogProps & { unit: UnitContext; since: number }) {
  return (
    <Dialog open={dialog.open} onOpenChange={dialog.onOpenChange}>
      <DialogContent className="sm:max-w-lg" onCloseAutoFocus={dialog.onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>This session</DialogTitle>
          <DialogDescription className="sr-only">What you covered since you opened this unit.</DialogDescription>
        </DialogHeader>
        <SessionSummary projectId={String(unit.projectId)} unitId={String(unit.id)} since={since} />
        <DialogFooter>
          <Button variant="secondary" onClick={() => dialog.onOpenChange(false)}>
            Continue lesson
          </Button>
          <Button asChild variant="brand">
            <Link
              href={projectHref(String(unit.projectId))}
              onClick={() => restartSitting(String(unit.id), Date.now())}
            >
              End session
            </Link>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
