"use client"

/**
 * The small bar at the top of a phone's sheet. Dragging it down pulls the sheet
 * with the finger and lets it go once it is far enough, or quick enough. It is a
 * shortcut to the sheet's own close button, so screen readers skip it.
 */

import { useRef, type PointerEvent } from "react"

import { play } from "@/lib/client/motion"
import { cn } from "@/lib/utils"

/** How far down a sheet is dragged before letting go closes it, in pixels. */
const CLOSE_DISTANCE = 96

/** How fast it is moving before a short drag closes it, in pixels a millisecond. */
const CLOSE_SPEED = 0.5

/** How long a sheet that was let go has to start closing before it goes back up, in milliseconds. */
const SETTLE_MS = 60

/** One drag as it happens. */
type Drag = { pointer: number; sheet: HTMLElement; startY: number; lastY: number; lastAt: number; speed: number }

/**
 * Renders the bar. Its parent sheet needs a `data-slot` of `dialog-content` or
 * `side-panel`, a `data-state` of `open` for as long as it is, and 20 pixels of
 * space at the top, so the bar never covers something to press.
 * @param onClose Closes the sheet. One that refuses, such as while saving, slides back up.
 */
export function SheetGrip({
  onClose,
  className,
}: {
  onClose: (sheet: HTMLElement) => void
  className?: string
}) {
  const drag = useRef<Drag | null>(null)

  /** Puts the sheet back where it belongs. */
  function settle(sheet: HTMLElement): void {
    const from = sheet.style.transform
    sheet.style.transform = ""
    if (from) play(sheet, [{ transform: from }, { transform: "none" }], { duration: 320 })
  }

  /** Starts following the finger. */
  function onPointerDown(event: PointerEvent<HTMLDivElement>): void {
    const sheet = event.currentTarget.closest<HTMLElement>(
      '[data-slot="dialog-content"], [data-slot="side-panel"]'
    )
    if (!sheet || !event.isPrimary || event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = {
      pointer: event.pointerId,
      sheet,
      startY: event.clientY,
      lastY: event.clientY,
      lastAt: event.timeStamp,
      speed: 0,
    }
  }

  /** Moves the sheet with the finger, never above where it belongs. */
  function onPointerMove(event: PointerEvent<HTMLDivElement>): void {
    const now = drag.current
    if (event.pointerId !== now?.pointer) return
    const elapsed = event.timeStamp - now.lastAt
    if (elapsed > 0) now.speed = (event.clientY - now.lastY) / elapsed
    now.lastY = event.clientY
    now.lastAt = event.timeStamp
    now.sheet.style.transform = `translateY(${Math.max(0, event.clientY - now.startY)}px)`
  }

  /** Closes the sheet or lets it back up. */
  function onPointerUp(event: PointerEvent<HTMLDivElement>): void {
    const now = drag.current
    if (event.pointerId !== now?.pointer) return
    drag.current = null
    const distance = event.clientY - now.startY
    const { sheet } = now
    if (distance < CLOSE_DISTANCE && !(now.speed > CLOSE_SPEED && distance > 16)) return settle(sheet)
    onClose(sheet)
    window.setTimeout(() => {
      if (sheet.isConnected && sheet.dataset.state === "open") settle(sheet)
    }, SETTLE_MS)
  }

  return (
    <div
      aria-hidden="true"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={(event) => {
        const now = drag.current
        if (event.pointerId !== now?.pointer) return
        drag.current = null
        settle(now.sheet)
      }}
      className={cn(
        "absolute top-0 left-1/2 z-10 flex h-5 w-40 -translate-x-1/2 cursor-grab touch-none justify-center pt-2",
        className
      )}
    >
      <span className="h-1 w-9 rounded-full bg-foreground/20" />
    </div>
  )
}
