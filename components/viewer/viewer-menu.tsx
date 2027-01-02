"use client"

/**
 * The part of a file's ⋯ menu that moves around in it: its size, and going to a
 * page by number. A pinch and the grid of pages do the same, so these are for a
 * mouse, the keyboard, and a long document whose page is already known.
 */

import { useState, type FormEvent } from "react"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenuGroup, DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { ArrowRightIcon, MinusIcon, PlusIcon } from "@/components/ui/icon"
import { Input } from "@/components/ui/input"
import { useViewerState, type ViewerControls } from "@/components/viewer/viewer-context"

/**
 * Renders the rows. Put them at the top of a `DropdownMenuContent`.
 * @param onGoTo Opens `GoToPage`, which has to be outside the menu.
 */
export function ViewerMenuRows({ controls, onGoTo }: { controls: ViewerControls; onGoTo: () => void }) {
  const { scale, pages, ready } = useViewerState(controls)
  if (!ready) return null
  /** Changes the size and leaves the menu open, to press again. */
  const zoom = (way: 1 | -1 | 0) => (event: Event) => {
    event.preventDefault()
    controls.zoom(way)
  }
  return (
    <DropdownMenuGroup>
      <div className="flex items-center gap-1">
        <DropdownMenuItem aria-label="Zoom out" className="size-10 shrink-0 justify-center px-0" onSelect={zoom(-1)}>
          <MinusIcon aria-hidden="true" />
        </DropdownMenuItem>
        <DropdownMenuItem
          aria-label={`Zoom is ${Math.round(scale * 100)}%. Go back to 100%`}
          className="min-h-10 flex-1 justify-center tabular-nums"
          onSelect={zoom(0)}
        >
          {Math.round(scale * 100)}%
        </DropdownMenuItem>
        <DropdownMenuItem aria-label="Zoom in" className="size-10 shrink-0 justify-center px-0" onSelect={zoom(1)}>
          <PlusIcon aria-hidden="true" />
        </DropdownMenuItem>
      </div>
      {pages > 1 ? (
        <DropdownMenuItem onSelect={onGoTo}>
          <ArrowRightIcon aria-hidden="true" />
          Go to page
        </DropdownMenuItem>
      ) : null}
    </DropdownMenuGroup>
  )
}

/** Asks for a page's number, and goes there. */
export function GoToPage({
  controls,
  open,
  onOpenChange,
}: {
  controls: ViewerControls
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { pages } = useViewerState(controls)
  const [typed, setTyped] = useState("")
  const page = Number(typed)
  const valid = Number.isInteger(page) && page >= 1 && page <= pages
  /** Goes to the page, when there is one of that number. */
  function submit(event: FormEvent): void {
    event.preventDefault()
    if (!valid) return
    controls.openPage(page)
    onOpenChange(false)
    setTyped("")
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined} className="sm:max-w-xs">
        <form onSubmit={submit} className="grid gap-5">
          <DialogHeader>
            <DialogTitle>Go to page</DialogTitle>
          </DialogHeader>
          <Input
            autoFocus
            inputMode="numeric"
            aria-label={`Page, from 1 to ${pages}`}
            placeholder={`1 to ${pages}`}
            className="h-11 rounded-xl px-3.5"
            value={typed}
            onChange={(event) => setTyped(event.target.value.replace(/\D/g, ""))}
          />
          <DialogFooter>
            <Button type="submit" size="pill" disabled={!valid}>
              Go
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
