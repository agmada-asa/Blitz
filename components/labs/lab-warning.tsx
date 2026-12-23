"use client"

/** Says what making a lab lets an agent do, the first time a browser asks for one. */
import { useState, type ReactNode } from "react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { LAB_WARNING, useLabConsent } from "@/hooks/use-lab-consent"

/**
 * Holds back work that needs full access until the warning has been accepted.
 * @returns `ask`, which runs the work at once or after the warning, and the `dialog` to render.
 */
export function useLabWarning(): { ask: (action: string, work: () => void) => void; dialog: ReactNode } {
  const consent = useLabConsent()
  /** What is waiting. It is kept while the dialog closes, so its button doesn't change on the way out. */
  const [waiting, setWaiting] = useState<{ action: string; work: () => void }>()
  const [open, setOpen] = useState(false)

  /** Runs `work`, showing the warning first if it hasn't been read. `action` names the button that goes ahead. */
  function ask(action: string, work: () => void) {
    if (consent.accepted) return work()
    setWaiting({ action, work })
    setOpen(true)
  }

  /** Accepts the warning and goes ahead. A second press while the dialog closes does nothing. */
  function accept() {
    if (!open) return
    consent.accept()
    setOpen(false)
    waiting?.work()
  }

  return {
    ask,
    dialog: (
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Labs are real apps</DialogTitle>
            <DialogDescription>{LAB_WARNING}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" className="h-11" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="button" className="h-11" onClick={accept}>
              {waiting?.action}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    ),
  }
}
