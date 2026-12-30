"use client"

/**
 * A lab's ⋯ menu with its dialogs: rename it, edit its description, share it
 * and delete it. The Labs page has one on each lab, and an open lab has it in its header.
 */
import { BubbleChatIcon, MagicWand01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import Link from "next/link"
import { useRef, useState, type FormEvent } from "react"

import { chatHref } from "@/components/labs/lab-app-status"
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
import { DeleteIcon, EditIcon, MoreIcon, ShareIcon } from "@/components/ui/icon"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import type { LabAppState } from "@/convex/labApps"
import { editLabApp, removeLabApp } from "@/lib/client/labs"
import { openShare } from "@/lib/client/share"
import { MANIFEST_LIMITS } from "@/lib/labs/app"
import { cn } from "@/lib/utils"

/** The lab a menu is for. It has no title until it has been made. */
export type LabActionsTarget = {
  id: string
  title: string | null
  summary: string | null
  app: LabAppState
}

/**
 * Asks for a lab's name and description, starting from the ones it has.
 * @param saving Whether they are being saved, when the dialog has to stay so a failure is seen.
 * @param onCancel Closes the dialog without saving.
 * @param onSaved Closes it once they are saved.
 */
function EditForm({
  lab,
  saving,
  onSaving,
  onCancel,
  onSaved,
}: {
  lab: LabActionsTarget
  saving: boolean
  onSaving: (saving: boolean) => void
  onCancel: () => void
  onSaved: () => void
}) {
  const [title, setTitle] = useState(lab.title ?? "")
  const [summary, setSummary] = useState(lab.summary ?? "")
  const [error, setError] = useState("")
  const unchanged = title.trim() === lab.title && summary.trim() === (lab.summary ?? "")

  /** Saves both and closes. What was typed stays, with the reason, when it can't be saved. */
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (saving || !title.trim() || unchanged) return
    onSaving(true)
    setError("")
    const result = await editLabApp(lab.id, title, summary)
    onSaving(false)
    if (result.error) setError(result.error)
    else onSaved()
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="grid gap-4">
      <div className="grid gap-2">
        <Label htmlFor="lab-name">Name</Label>
        <Input
          id="lab-name"
          value={title}
          maxLength={MANIFEST_LIMITS.title}
          readOnly={saving}
          onChange={(event) => setTitle(event.target.value)}
          className="h-11 rounded-xl px-3.5 text-base md:text-base"
          autoFocus
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="lab-description">Description</Label>
        <Textarea
          id="lab-description"
          value={summary}
          maxLength={MANIFEST_LIMITS.summary}
          readOnly={saving}
          placeholder="What you do in it"
          onChange={(event) => setSummary(event.target.value)}
          className="min-h-24 rounded-xl px-3.5 text-base md:text-base"
        />
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" className="h-11" disabled={saving} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" className="h-11" disabled={saving || !title.trim() || unchanged}>
          {saving ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </form>
  )
}

/** Says what goes when a lab is deleted, and what stops. */
function deletionWarning(lab: LabActionsTarget, working: boolean): string {
  const name = lab.title ? `“${lab.title}”` : "The lab"
  return [
    working ? "Blitz is still working in its chat, and this stops that." : "",
    `${name}, its folder and everything you've done in it will be deleted. This can't be undone.`,
    lab.app.chatId ? "The chat that made it is kept." : "",
  ]
    .filter(Boolean)
    .join(" ")
}

/**
 * Renders the menu.
 * @param working Whether an agent is working on the lab, which can then be deleted but not edited.
 * @param onChange Opens the way to have an agent change the lab, where the page has one.
 * @param onDeleting Hears when deleting begins, and when it has failed.
 * @param onDeleted Runs once the lab has gone.
 */
export function LabActions({
  projectId,
  lab,
  working,
  className,
  onChange,
  onDeleting,
  onDeleted,
}: {
  projectId: string
  lab: LabActionsTarget
  working: boolean
  className?: string
  onChange?: () => void
  onDeleting?: (deleting: boolean) => void
  onDeleted?: () => void
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  /** Which dialog it is. Kept while it closes, so it doesn't turn into the other one as it fades. */
  const [dialog, setDialog] = useState<"edit" | "delete">("edit")
  /** The warning in the delete dialog while the lab is being deleted. Deleting holds the lab the way work does, which would change it. */
  const [deleting, setDeleting] = useState<string | null>(null)
  /** Whether a new name and description are being saved. */
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const busy = saving || deleting !== null

  /** Opens one of the dialogs afresh. */
  function show(next: "edit" | "delete") {
    setError("")
    setDialog(next)
    setOpen(true)
  }

  /** Closes the dialog, unless it still has an answer to show. */
  function close() {
    if (!busy) setOpen(false)
  }

  /** Deletes the lab. The dialog stays with the reason when it can't be. */
  async function remove() {
    if (deleting) return
    setDeleting(deletionWarning(lab, working))
    setError("")
    onDeleting?.(true)
    const result = await removeLabApp(lab.id)
    if (!result.error) return onDeleted?.()
    setDeleting(null)
    onDeleting?.(false)
    setError(result.error)
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={trigger}
            variant="ghost"
            size="icon-pill"
            className={cn("text-muted-foreground", className)}
            aria-label={lab.title ? `Actions for ${lab.title}` : "Lab actions"}
          >
            <MoreIcon aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuGroup>
            {lab.app.chatId ? (
              <DropdownMenuItem asChild>
                <Link href={chatHref(lab.app.chatId)}>
                  <HugeiconsIcon icon={BubbleChatIcon} aria-hidden="true" />
                  Open its chat
                </Link>
              </DropdownMenuItem>
            ) : null}
            {lab.title && onChange ? (
              <DropdownMenuItem disabled={working} onSelect={onChange}>
                <HugeiconsIcon icon={MagicWand01Icon} aria-hidden="true" />
                Change this lab
              </DropdownMenuItem>
            ) : null}
            {lab.title ? (
              <DropdownMenuItem disabled={working} onSelect={() => show("edit")}>
                <EditIcon aria-hidden="true" />
                Edit name and description
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuGroup>
          <DropdownMenuGroup>
            {lab.title ? (
              <DropdownMenuItem
                disabled={working}
                onSelect={() => openShare({ kind: "lab", projectId, id: lab.id, title: lab.title ?? "" })}
              >
                <ShareIcon aria-hidden="true" />
                Share lab
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuGroup>
          <DropdownMenuGroup>
            <DropdownMenuItem variant="destructive" onSelect={() => show("delete")}>
              <DeleteIcon aria-hidden="true" />
              Delete lab
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={open} onOpenChange={(next) => (next ? undefined : close())}>
        <DialogContent
          showCloseButton={!busy}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            trigger.current?.focus()
          }}
        >
          <DialogHeader>
            <DialogTitle>{dialog === "delete" ? "Delete this lab?" : "Edit name and description"}</DialogTitle>
            <DialogDescription className="break-words">
              {dialog === "delete"
                ? (deleting ?? deletionWarning(lab, working))
                : "This is how Blitz lists it. The lab itself stays the same."}
            </DialogDescription>
          </DialogHeader>
          {dialog === "delete" ? (
            <>
              {error ? (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              ) : null}
              <DialogFooter>
                <Button variant="outline" className="h-11" disabled={deleting !== null} onClick={close}>
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  className="h-11"
                  disabled={deleting !== null}
                  onClick={() => void remove()}
                >
                  {deleting ? "Deleting…" : "Delete lab"}
                </Button>
              </DialogFooter>
            </>
          ) : (
            <EditForm
              lab={lab}
              saving={saving}
              onSaving={setSaving}
              onCancel={close}
              onSaved={() => setOpen(false)}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
