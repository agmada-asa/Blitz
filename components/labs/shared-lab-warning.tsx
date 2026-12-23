"use client"

/** Asks before the first run of a lab that came in a `.blitz` file. */
import { useState } from "react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { acceptLabApp } from "@/lib/client/labs"

/**
 * Says whose code a shared lab is and what it can do. Agreeing is saved with the
 * lab, which its page then opens.
 * @param onCancel Leaves the lab without running it.
 */
export function SharedLabWarning({
  labId,
  title,
  onCancel,
}: {
  labId: string
  title: string
  onCancel: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  /** Saves the answer. The dialog goes when the lab says it is agreed to. */
  async function run() {
    setSaving(true)
    setError("")
    const result = await acceptLabApp(labId)
    if (!result.error) return
    setSaving(false)
    setError(result.error)
  }

  return (
    <Dialog open onOpenChange={(open) => (open || saving ? undefined : onCancel())}>
      <DialogContent showCloseButton={!saving} onOpenAutoFocus={(event) => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Run this lab?</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            “{title}” came from a file someone shared. It runs their code on the computer running Blitz, and can read
            and change your files there. Only run it if you trust whoever made it.
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" className="h-11" disabled={saving} onClick={onCancel}>
            Cancel
          </Button>
          <Button type="button" className="h-11" disabled={saving} onClick={() => void run()}>
            {saving ? "Starting…" : "Run lab"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
