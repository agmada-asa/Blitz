"use client"

/**
 * The dialogs for a `.blitz` file someone sent: what is in it and where to add
 * it, or why it can't be added.
 */
import { useQuery } from "convex/react"
import { usePathname, useRouter } from "next/navigation"
import { useEffect, useRef, useState } from "react"

import { useBackgroundNotice } from "@/components/background-notices"
import { projectHref, unitHref } from "@/components/projects/project-page"
import { ShareFileLine } from "@/components/share/share-file-line"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { api } from "@/convex/_generated/api"
import { addOpenedShare, dropOpenedShare, openShareFile, type AddedShare, type OpenedShare } from "@/lib/client/share"
import { isArchived } from "@/lib/projects"
import { shareFilename, shareSize, type ShareFileProblem, type ShareKind } from "@/lib/share/format"
import { SHARE_NOUNS, shareContentRows } from "@/lib/share/words"

/** The choice that makes a project for the file. No project has this ID. */
const NEW_PROJECT = "new"

/** Where new versions are, for a browser, which can't update Blitz itself. */
const RELEASES = "https://github.com/agmada-asa/Blitz/releases/latest"

/** The page that shows what was just added. */
function addedHref(kind: ShareKind, added: AddedShare): string {
  const { projectId, unitId, paperId, labId } = added
  if (kind === "unit" && unitId) return unitHref(projectId, unitId)
  if (kind === "paper" && paperId) return `${projectHref(projectId)}/practice/exam/${paperId}`
  if (kind === "lab" && labId) return `${projectHref(projectId)}/labs/${labId}`
  return projectHref(projectId, kind === "recording" ? "listen" : "units")
}

/** Shows what is in a file and asks where to put it. */
export function ImportDialog({ opened, onClose }: { opened: OpenedShare; onClose: () => void }) {
  const { manifest, token, size } = opened
  const { kind, title } = manifest
  const router = useRouter()
  const pathname = usePathname()
  const notify = useBackgroundNotice()
  const projects = useQuery(api.projects.listProjects)?.filter((project) => !isArchived(project))
  const [choice, setChoice] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // A whole project is usually new. Anything smaller usually belongs with the course that is open.
  const current = /^\/projects\/([^/]+)/.exec(pathname)?.[1]
  const usual =
    kind === "project"
      ? NEW_PROJECT
      : (projects?.find((project) => project._id === current)?._id ?? projects?.[0]?._id ?? NEW_PROJECT)
  const target = choice ?? usual

  /** Closes without adding anything. */
  function cancel() {
    if (adding) return
    dropOpenedShare(token)
    onClose()
  }

  /** Adds the file and goes to it. */
  async function add() {
    setAdding(true)
    setError(null)
    const result = await addOpenedShare(token, target === NEW_PROJECT ? null : target)
    if (!result.data) {
      setAdding(false)
      setError(result.error)
      return
    }
    onClose()
    notify(`Added “${title}”`)
    router.push(addedHref(kind, result.data))
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : cancel())}>
      <DialogContent
        className="max-sm:gap-4 sm:max-w-lg"
        aria-describedby={undefined}
        showCloseButton={!adding}
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className="pr-8 wrap-anywhere">{`Add “${title}”?`}</DialogTitle>
        </DialogHeader>
        <ShareFileLine name={shareFilename(title)} detail={size ? shareSize(size) : undefined} />
        <ul aria-label="What's in it" className="divide-y divide-border">
          {shareContentRows(manifest).map((row) => (
            <li key={row.label} className="py-2.5 leading-snug">
              <span className="block text-base">{row.label}</span>
              <span className="mt-0.5 line-clamp-3 block text-[15px] wrap-anywhere text-muted-foreground">{row.detail}</span>
            </li>
          ))}
        </ul>
        <div className="space-y-2">
          <Label htmlFor="import-to" className="text-[15px]">
            Add to
          </Label>
          <Select value={target} onValueChange={setChoice} disabled={adding || !projects}>
            <SelectTrigger id="import-to" className="h-11 w-full rounded-xl px-3.5 text-base">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NEW_PROJECT}>New project</SelectItem>
              {projects?.map((project) => (
                <SelectItem key={project._id} value={project._id}>
                  {project.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {error ? (
          <p role="alert" className="text-[15px] text-destructive">
            {error}
          </p>
        ) : null}
        <DialogFooter className="max-sm:sticky max-sm:-bottom-5 max-sm:-mb-5 max-sm:bg-popover max-sm:pb-5">
          <Button variant="secondary" disabled={adding} onClick={cancel}>
            Cancel
          </Button>
          <Button variant="brand" disabled={adding || !projects} onClick={() => void add()}>
            {adding ? "Adding…" : `Add ${SHARE_NOUNS[kind]}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Sends a chosen file to Blitz, which can take a moment from a phone. */
export function OpeningDialog({
  file,
  onOpened,
  onProblem,
  onClose,
}: {
  file: File
  onOpened: (opened: OpenedShare) => void
  onProblem: (problem: ShareFileProblem) => void
  onClose: () => void
}) {
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const handlers = useRef({ onOpened, onProblem })
  useEffect(() => {
    handlers.current = { onOpened, onProblem }
  })
  useEffect(() => {
    const controller = new AbortController()
    openShareFile(file, controller.signal)
      .then((answer) => {
        if (controller.signal.aborted) {
          if ("token" in answer) dropOpenedShare(answer.token)
        } else if ("token" in answer) handlers.current.onOpened(answer)
        else if ("problem" in answer) handlers.current.onProblem(answer.problem)
        else setError(answer.error)
      })
      .catch(() => undefined)
    return () => controller.abort()
  }, [file, attempt])
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent onOpenAutoFocus={(event) => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="pr-8 wrap-anywhere">{`Opening “${file.name}”`}</DialogTitle>
          <DialogDescription role={error ? "alert" : "status"}>{error ?? "Reading what's in it."}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          {error ? (
            <Button
              variant="brand"
              onClick={() => {
                setError(null)
                setAttempt(attempt + 1)
              }}
            >
              Try again
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Says why a file can't be added. */
export function ImportProblem({ problem, name, onClose }: { problem: ShareFileProblem; name: string; onClose: () => void }) {
  const newer = problem === "newer"
  const update = globalThis.window?.blitzDesktop?.checkForUpdates
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent onOpenAutoFocus={(event) => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="pr-8">
            {newer ? "Update Blitz to open this file" : "Blitz can't open this file"}
          </DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {newer
              ? `“${name}” was made with a newer version of Blitz. Update, then open it again.`
              : problem === "damaged"
                ? `“${name}” is damaged or incomplete. Ask for it to be sent again.`
                : `“${name}” isn't a file Blitz made.`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            {newer ? "Not now" : "Close"}
          </Button>
          {!newer ? null : update ? (
            <Button
              variant="brand"
              onClick={() => {
                void update()
                onClose()
              }}
            >
              Update Blitz
            </Button>
          ) : (
            <Button variant="brand" asChild>
              <a href={RELEASES} target="_blank" rel="noreferrer" onClick={onClose}>
                Update Blitz
              </a>
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
