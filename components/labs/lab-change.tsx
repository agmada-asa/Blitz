"use client"

/** The dialog on a lab's page that asks what to change about it. */
import { useState, type FormEvent } from "react"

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
import { Textarea } from "@/components/ui/textarea"
import { MAX_LAB_REQUEST_CHARACTERS } from "@/lib/labs/app"

/** Asks what to change about a lab. */
export function ChangeDialog({
  open,
  description,
  onOpenChange,
  onChange,
}: {
  open: boolean
  /** Says what a change means for the learner's work. */
  description: string
  onOpenChange: (open: boolean) => void
  /** Starts the change; resolves to whether it did. */
  onChange: (request: string) => Promise<boolean>
}) {
  const [request, setRequest] = useState("")
  const [sending, setSending] = useState(false)

  /** Sends the change and closes. What was typed stays if it couldn't start. */
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (sending || !request.trim()) return
    setSending(true)
    const started = await onChange(request)
    setSending(false)
    if (started) setRequest("")
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change this lab</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="lab-change">What should be different?</Label>
            <Textarea
              id="lab-change"
              value={request}
              maxLength={MAX_LAB_REQUEST_CHARACTERS}
              // What is typed while it is sent would go when the box clears.
              readOnly={sending}
              placeholder="Make it harder, add another round, use a different text"
              onChange={(event) => setRequest(event.target.value)}
              className="min-h-24 rounded-xl px-3.5 text-base md:text-base"
              autoFocus
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" className="h-11" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" className="h-11" disabled={sending || !request.trim()}>
              {sending ? "Starting…" : "Change lab"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
