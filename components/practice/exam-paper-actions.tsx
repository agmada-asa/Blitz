"use client"

/**
 * The actions menu for one exam paper, shared by the Exam prep list and the
 * paper's own page: a link to edit its questions, sharing it and a confirmed deletion.
 * Deleting is refused while the paper is being prepared or an attempt is
 * being marked, and the dialog says why instead of offering the button.
 */

import { TaskDone01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import Link from "next/link"
import { useMutation } from "convex/react"
import { ConvexError } from "convex/values"
import { useRef, useState } from "react"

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
import { DeleteIcon, EditIcon, LoadingIcon, MoreIcon, ShareIcon } from "@/components/ui/icon"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { openShare } from "@/lib/client/share"
import { EXAM_CHANGE_LOCK_MESSAGES, type ExamChangeLock } from "@/lib/exam-scoring"

/** What the menu needs to know about a paper. */
export type ExamPaperActionTarget = {
  id: Id<"examPapers">
  title: string
  status: "processing" | "ready" | "failed"
  /** Why the paper can't be changed right now, if anything. */
  changeLock: ExamChangeLock | null
  /** Whether an attempt has been started and not submitted. */
  hasOpenAttempt: boolean
}

/**
 * Renders the "⋯" menu with Review last attempt (when given), Edit questions and
 * Share paper (ready papers only) and Delete paper, and the confirmation dialog for deleting.
 * @param editHref Link to the paper's question editor.
 * @param reviewHref Link to the latest marked attempt, when there is one.
 * @param onDeleted Called once the paper is deleted, such as to leave its page.
 */
export function ExamPaperActions({
  projectId,
  paper,
  editHref,
  reviewHref,
  onDeleted,
}: {
  projectId: string
  paper: ExamPaperActionTarget
  editHref: string
  reviewHref?: string
  onDeleted?: () => void
}) {
  const deletePaper = useMutation(api.exam.deletePaper)
  const trigger = useRef<HTMLButtonElement>(null)
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState("")
  const descriptionId = `delete-paper-${paper.id}`

  /** Deletes the paper once; keeps the dialog open with the reason when the server refuses. */
  async function confirmDelete() {
    if (deleting || paper.changeLock) return
    setDeleting(true)
    setError("")
    try {
      await deletePaper({ paperId: paper.id })
      setConfirming(false)
      onDeleted?.()
    } catch (cause) {
      setError(
        cause instanceof ConvexError && typeof cause.data === "string"
          ? cause.data
          : "The paper could not be deleted. Try again."
      )
    } finally {
      setDeleting(false)
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={trigger}
            type="button"
            variant="ghost"
            size="icon-pill"
            className="shrink-0 text-muted-foreground"
            aria-label={`Actions for ${paper.title}`}
          >
            <MoreIcon aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuGroup>
            {reviewHref ? (
              <DropdownMenuItem asChild>
                <Link href={reviewHref}>
                  <HugeiconsIcon icon={TaskDone01Icon} aria-hidden="true" />
                  Review last attempt
                </Link>
              </DropdownMenuItem>
            ) : null}
            {paper.status === "ready" ? (
              <DropdownMenuItem asChild>
                <Link href={editHref}>
                  <EditIcon aria-hidden="true" />
                  Edit questions
                </Link>
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuGroup>
          <DropdownMenuGroup>
            {paper.status === "ready" ? (
              <DropdownMenuItem
                onSelect={() => openShare({ kind: "paper", projectId, id: paper.id, title: paper.title })}
              >
                <ShareIcon aria-hidden="true" />
                Share paper
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuGroup>
          <DropdownMenuGroup>
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => {
                setError("")
                setConfirming(true)
              }}
            >
              <DeleteIcon aria-hidden="true" />
              Delete paper
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog
        open={confirming}
        onOpenChange={(next) => {
          if (!next && !deleting) setConfirming(false)
        }}
      >
        <DialogContent
          aria-describedby={descriptionId}
          showCloseButton={!deleting}
          onCloseAutoFocus={(event) => {
            // The menu item that opened the dialog is gone, so return focus to the menu button.
            event.preventDefault()
            trigger.current?.focus()
          }}
        >
          <DialogHeader>
            <DialogTitle>Delete this paper?</DialogTitle>
            <DialogDescription id={descriptionId} className="break-words">
              {`“${paper.title}” and all its attempts and marks are removed${paper.hasOpenAttempt ? ", including the attempt you haven't submitted" : ""}. Answers you already gave still count toward your topic strengths. This can't be undone.`}
            </DialogDescription>
          </DialogHeader>
          {paper.changeLock ? (
            <p role="status" className="text-muted-foreground">
              {EXAM_CHANGE_LOCK_MESSAGES[paper.changeLock]}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              autoFocus
              disabled={deleting}
              onClick={() => setConfirming(false)}
            >
              {paper.changeLock ? "Close" : "Cancel"}
            </Button>
            {paper.changeLock ? null : (
              <Button
                type="button"
                variant="destructive"
                disabled={deleting}
                onClick={() => void confirmDelete()}
              >
                {deleting ? (
                  <>
                    <LoadingIcon aria-hidden="true" className="motion-safe:animate-spin" /> Deleting
                  </>
                ) : (
                  "Delete paper"
                )}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
