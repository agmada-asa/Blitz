"use client"

/** The project menu used by the library cards and the project page: rename, icon and colour, share, archive and confirmed deletion. */

import { PaintBoardIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useRef, useState } from "react"
import { useMutation } from "convex/react"
import { ConvexError } from "convex/values"
import { useRouter } from "next/navigation"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useBackgroundNotice } from "@/components/background-notices"
import { ProjectLookDialog } from "@/components/projects/project-look-dialog"
import { Button } from "@/components/ui/button"
import { stopLabApps } from "@/lib/client/labs"
import { openShare } from "@/lib/client/share"
import { isArchived } from "@/lib/projects"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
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
  ArchiveIcon,
  DeleteIcon,
  EditIcon,
  MoreIcon,
  ShareIcon,
  UnarchiveIcon,
} from "@/components/ui/icon"

/**
 * Opens project actions, reports mutation failures, and returns to the library after deletion when requested.
 * Archive and restore run at once without a dialog because they are reversible; a failure shows a background notice.
 */
export function ProjectActions({
  project,
  returnToLibrary = false,
}: {
  project: { _id: string; title: string; archivedAt?: number; colour?: string; icon?: string }
  returnToLibrary?: boolean
}) {
  const router = useRouter()
  const rename = useMutation(api.projects.renameProject)
  const remove = useMutation(api.projects.deleteProject)
  const setArchived = useMutation(api.projects.setProjectArchived)
  const notify = useBackgroundNotice()
  const trigger = useRef<HTMLButtonElement>(null)
  const [action, setAction] = useState<"rename" | "delete" | null>(null)
  const [lookOpen, setLookOpen] = useState(false)
  const [title, setTitle] = useState(project.title)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")

  /** Archives an active project or restores an archived one; reports failure without changing the dialog state. */
  async function toggleArchive() {
    const archive = !isArchived(project)
    try {
      await setArchived({ projectId: project._id as Id<"projects">, archived: archive })
    } catch {
      notify(`Could not ${archive ? "archive" : "unarchive"} “${project.title}”. Try again.`)
    }
  }

  /** Opens a fresh form with the latest persisted project title. */
  function open(next: "rename" | "delete") {
    setTitle(project.title)
    setError("")
    setAction(next)
  }

  /** Saves the selected action once; keeps the dialog open when the server rejects it. */
  async function submit() {
    if (pending || !action) return
    setPending(true)
    setError("")
    try {
      const projectId = project._id as Id<"projects">
      if (action === "rename") await rename({ projectId, title: title.trim() })
      else {
        // Its labs run on their own, and can't be found once the project has gone. One that won't stop ends by itself later.
        await stopLabApps(projectId)
        await remove({ projectId })
      }
      setAction(null)
      if (action === "delete" && returnToLibrary) router.replace("/")
    } catch (cause) {
      setError(
        cause instanceof ConvexError && typeof cause.data === "string"
          ? cause.data
          : `Could not ${action} this project. Try again.`
      )
    } finally {
      setPending(false)
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={trigger}
            variant="ghost"
            size="icon-pill"
            className="text-muted-foreground"
            aria-label={`Actions for ${project.title}`}
          >
            <MoreIcon aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuGroup>
            <DropdownMenuItem onSelect={() => open("rename")}>
              <EditIcon aria-hidden="true" />
              Rename project
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setLookOpen(true)}>
              <HugeiconsIcon icon={PaintBoardIcon} aria-hidden="true" />
              Icon and colour
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuGroup>
            <DropdownMenuItem
              onSelect={() => openShare({ kind: "project", projectId: project._id, id: project._id, title: project.title })}
            >
              <ShareIcon aria-hidden="true" />
              Share project
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void toggleArchive()}>
              {isArchived(project) ? <UnarchiveIcon aria-hidden="true" /> : <ArchiveIcon aria-hidden="true" />}
              {isArchived(project) ? "Unarchive project" : "Archive project"}
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuGroup>
            <DropdownMenuItem variant="destructive" onSelect={() => open("delete")}>
              <DeleteIcon aria-hidden="true" />
              Delete project
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <ProjectLookDialog
        project={project}
        open={lookOpen}
        onOpenChange={setLookOpen}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          trigger.current?.focus()
        }}
      />
      <Dialog
        open={action !== null}
        onOpenChange={(next) => {
          if (!next && !pending) setAction(null)
        }}
      >
        <DialogContent
          aria-describedby={
            action === "delete"
              ? `delete-description-${project._id}`
              : undefined
          }
          showCloseButton={!pending}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            trigger.current?.focus()
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {action === "delete" ? "Delete project?" : "Rename project"}
            </DialogTitle>
            {action === "delete" && (
              <DialogDescription
                id={`delete-description-${project._id}`}
                className="break-words"
              >{`This permanently deletes “${project.title}”, its sources, study content, conversations, and study history. This cannot be undone.`}</DialogDescription>
            )}
          </DialogHeader>
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void submit()
            }}
            className="grid gap-4"
          >
            {action === "rename" && (
              <div className="grid gap-2">
                <Label htmlFor={`rename-${project._id}`}>Project name</Label>
                <Input
                  id={`rename-${project._id}`}
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  maxLength={200}
                  disabled={pending}
                  autoFocus
                  className="h-11"
                />
              </div>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                autoFocus={action === "delete"}
                disabled={pending}
                onClick={() => setAction(null)}
                className="h-11"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant={action === "delete" ? "destructive" : "default"}
                disabled={
                  pending ||
                  (action === "rename" &&
                    (!title.trim() || title.trim() === project.title))
                }
                className="h-11"
              >
                {pending
                  ? action === "delete"
                    ? "Deleting…"
                    : "Saving…"
                  : action === "delete"
                    ? "Delete project"
                    : "Save name"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
