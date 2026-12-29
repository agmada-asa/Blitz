"use client"

/**
 * The dialog that names and creates a project, then opens it so its first
 * material can be added. Beside the name it shows the icon and colour the
 * project will get, which change as the name is typed. `/#new-project` opens
 * it too, which the walkthrough links to.
 */

import { useMutation, useQuery } from "convex/react"
import { useRouter } from "next/navigation"
import { useCallback, useEffect, useState, type FormEvent } from "react"

import { useIconsShown } from "@/components/projects/icon-visibility"
import { ProjectIcon } from "@/components/projects/project-icon"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { api } from "@/convex/_generated/api"
import { iconForText, leastUsedColour } from "@/lib/project-look"

/** The address fragment that opens the dialog. */
const HASH = "#new-project"

/** Keeps the dialog's open state in step with the page's address. */
export function useNewProjectDialog(): { open: boolean; setOpen: (open: boolean) => void } {
  const [open, setOpenState] = useState(false)

  useEffect(() => {
    /** Opens the dialog when the address asks for it. */
    const openFromHash = () => {
      if (window.location.hash === HASH) setOpenState(true)
    }
    openFromHash()
    window.addEventListener("hashchange", openFromHash)
    return () => window.removeEventListener("hashchange", openFromHash)
  }, [])

  const setOpen = useCallback((next: boolean) => {
    setOpenState(next)
    // Drop the fragment on closing, so a reload doesn't open the dialog again.
    if (!next && window.location.hash === HASH)
      window.history.replaceState(null, "", window.location.pathname + window.location.search)
  }, [])

  return { open, setOpen }
}

/** Renders the dialog; it can't be closed while the project is being created. */
export function NewProjectDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const router = useRouter()
  const createProject = useMutation(api.projects.createProject)
  const [title, setTitle] = useState("")
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState("")
  const showIcon = useIconsShown("projects")
  // The same rules `createProject` uses, so the preview is the look it will save.
  const projects = useQuery(api.projects.listProjects, open && showIcon ? {} : "skip")
  const preview = {
    _id: "new",
    title: title.trim(),
    colour: leastUsedColour((projects ?? []).map((project) => project.colour)),
    icon: iconForText(title.trim()),
  }

  /** Creates the project and opens it. */
  async function create(event: FormEvent): Promise<void> {
    event.preventDefault()
    const value = title.trim()
    if (!value || creating) return
    setCreating(true)
    setError("")
    try {
      const projectId = await createProject({ title: value })
      setTitle("")
      onOpenChange(false)
      router.push(`/projects/${encodeURIComponent(projectId)}`)
    } catch {
      setError("The project couldn't be created. Try again.")
    } finally {
      setCreating(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (creating) return
        if (!next) setError("")
        onOpenChange(next)
      }}
    >
      <DialogContent showCloseButton={!creating} aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
        </DialogHeader>
        <form onSubmit={(event) => void create(event)} className="grid gap-5">
          <div className="grid gap-2">
            <label htmlFor="project-title" className="font-medium">
              Name
            </label>
            <div className="flex items-center gap-3">
              {showIcon ? <ProjectIcon project={preview} size="lg" /> : null}
              <Input
                id="project-title"
                disabled={creating}
                autoFocus
                maxLength={200}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Course or module"
                className="h-11 rounded-xl px-3.5 text-base md:text-base"
              />
            </div>
            {error ? (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="secondary" disabled={creating} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="brand" disabled={!title.trim() || creating}>
              {creating ? "Creating" : "Create project"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
