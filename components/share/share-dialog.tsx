"use client"

/**
 * The dialog that makes a `.blitz` file of a project, a unit, a paper, a lab or
 * a recording. Every Share menu item opens it (`openShare`).
 */
import { useEffect, useRef, useState } from "react"

import { useBackgroundNotice } from "@/components/background-notices"
import { RollingLabel } from "@/components/motion/rolling-label"
import { ShareFileLine } from "@/components/share/share-file-line"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { ArrowDownIcon } from "@/components/ui/icon"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Skeleton } from "@/components/ui/skeleton"
import { downloadShareFile, loadShareContents, makeShareFile, type ShareRequest } from "@/lib/client/share"
import { chosenContents, contentsSize, hasContents, type ShareContents } from "@/lib/share/contents"
import { SHARE_PARTS, shareFilename, shareSize, type SharePart } from "@/lib/share/format"
import { sharePartRows, shareSummary, type SharePartRow } from "@/lib/share/words"

/** What is ticked to begin with: everything but the original files, which can be large. */
const FIRST_PARTS = SHARE_PARTS.filter((part) => part !== "originals")

/** A tick box with a name and a quieter line under it. */
function PartRow({
  row,
  checked,
  disabled,
  onChange,
}: {
  row: SharePartRow
  checked: boolean
  disabled: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <li>
      <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl px-2 py-2 hover:bg-muted">
        <Checkbox
          checked={checked}
          disabled={disabled}
          onCheckedChange={(next) => onChange(next === true)}
          className="mt-0.5"
        />
        <span className="min-w-0 leading-snug wrap-anywhere">
          <span className="block text-base">{row.label}</span>
          <span className="mt-0.5 block text-[15px] text-muted-foreground">{row.detail}</span>
        </span>
      </label>
    </li>
  )
}

/** The units of a project, in a dropdown for when someone wants fewer than all of them. */
function UnitChoice({
  units,
  chosen,
  disabled,
  onChange,
}: {
  units: ShareContents["units"]
  chosen: ReadonlySet<string>
  disabled: boolean
  onChange: (chosen: ReadonlySet<string>) => void
}) {
  return (
    // Modal, so a long list can be scrolled over the dialog.
    <Popover modal>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="group flex h-11 w-full cursor-pointer items-center justify-between rounded-xl border border-input px-3.5 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-input/30"
        >
          <RollingLabel
            text={
              chosen.size === units.length ? `All ${units.length} units` : `${chosen.size} of ${units.length} units`
            }
          />
          <ArrowDownIcon
            aria-hidden="true"
            className="size-4 text-muted-foreground transition-[rotate] duration-250 ease-out group-aria-expanded:rotate-180 motion-reduce:transition-none"
          />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        collisionPadding={16}
        aria-label="Units to include"
        className="max-h-(--radix-popover-content-available-height) w-(--radix-popover-trigger-width) overflow-y-auto overscroll-contain p-1.5"
      >
        <ul>
          {units.map((unit) => (
            <li key={unit.id}>
              <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-2 py-2 hover:bg-muted">
                <Checkbox
                  checked={chosen.has(unit.id)}
                  disabled={disabled}
                  onCheckedChange={(checked) => {
                    const next = new Set(chosen)
                    if (checked === true) next.add(unit.id)
                    else next.delete(unit.id)
                    onChange(next)
                  }}
                />
                <span className="min-w-0 text-base leading-snug wrap-anywhere">{unit.title}</span>
              </label>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}

/**
 * Shows what would be in the file and makes it.
 * @param request What to share.
 * @param onClose Closes the dialog.
 */
export function ShareDialog({ request, onClose }: { request: ShareRequest; onClose: () => void }) {
  const notify = useBackgroundNotice()
  const [contents, setContents] = useState<ShareContents | null>(null)
  const [units, setUnits] = useState<ReadonlySet<string>>(new Set())
  const [parts, setParts] = useState<ReadonlySet<SharePart>>(new Set(FIRST_PARTS))
  const [making, setMaking] = useState<"download" | "share" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const work = useRef<AbortController | null>(null)
  const { kind, projectId, id } = request

  useEffect(() => {
    const controller = new AbortController()
    loadShareContents({ kind, projectId, id }, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        if (!result.data) return setError(result.error)
        setContents(result.data)
        setUnits(new Set(result.data.units.map((unit) => unit.id)))
      })
      .catch(() => undefined)
    return () => controller.abort()
  }, [kind, projectId, id, attempt])

  // A file being made when the dialog closes is no use to anyone.
  useEffect(() => () => work.current?.abort(), [])

  const unitIds = [...units]
  const rows = contents ? sharePartRows(chosenContents(contents, { unitIds, parts: [...SHARE_PARTS] })) : []
  const choosable = kind === "project" || kind === "unit"
  const chosen = contents && chosenContents(contents, { unitIds, parts: [...parts] })
  const ready = Boolean(chosen && hasContents(chosen))
  const nothing = Boolean(contents && !hasContents(contents))
  const title = contents?.title ?? request.title

  /** Ticks or unticks a part. The files themselves only go along with their text, which is what gets read. */
  function change(part: SharePart, checked: boolean) {
    const next = new Set(parts)
    if (checked) next.add(part)
    else next.delete(part)
    if (part === "originals" && checked) next.add("text")
    if (part === "text" && !checked) next.delete("originals")
    setParts(next)
  }

  /** Makes the file, then downloads it or opens the Mac's share menu. */
  async function make(how: "download" | "share") {
    const controller = new AbortController()
    work.current = controller
    setMaking(how)
    setError(null)
    try {
      const made = await makeShareFile(request, { unitIds, parts: [...parts] }, controller.signal)
      if (controller.signal.aborted) return
      if (!made.data) {
        setError(made.error)
        return
      }
      const { token, filename } = made.data
      if (how === "share") await window.blitzDesktop?.shareFile?.(token)
      else {
        downloadShareFile(token)
        // The Mac app asks where to save it, so it can't be said to be saved yet.
        if (!window.blitzDesktop) notify(`Downloaded “${filename}”`)
      }
      onClose()
    } catch {
      if (!controller.signal.aborted) setError("The file couldn't be shared. Try again.")
    } finally {
      if (!controller.signal.aborted) setMaking(null)
    }
  }

  const canShare = Boolean(globalThis.window?.blitzDesktop?.shareFile)
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-sm:gap-4 sm:max-w-lg" onOpenAutoFocus={(event) => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="pr-8 wrap-anywhere">{`Share “${title}”`}</DialogTitle>
          <DialogDescription>
            {nothing
              ? "There's nothing to share here yet. Add material or start a lesson first."
              : contents
                ? shareSummary(contents)
                : error
                  ? "Blitz couldn't open this."
                  : "Looking at what there is to share."}
          </DialogDescription>
        </DialogHeader>
        {!contents && !error ? (
          <div aria-hidden="true" className="space-y-3">
            <Skeleton className="h-11 rounded-xl" />
            <Skeleton className="h-11 rounded-xl" />
          </div>
        ) : null}
        {contents && !nothing ? (
          <>
            {kind === "project" && contents.units.length > 1 ? (
              <UnitChoice units={contents.units} chosen={units} disabled={making !== null} onChange={setUnits} />
            ) : null}
            {choosable && rows.length ? (
              <ul aria-label="What to include" className="-mx-2">
                {rows.map((row) => (
                  <PartRow
                    key={row.part}
                    row={row}
                    checked={parts.has(row.part)}
                    disabled={making !== null}
                    onChange={(checked) => change(row.part, checked)}
                  />
                ))}
              </ul>
            ) : null}
            <ShareFileLine
              name={shareFilename(title)}
              detail={ready && chosen ? `about ${shareSize(contentsSize(chosen))}` : undefined}
            />
          </>
        ) : null}
        {error ? (
          <p role="alert" className="text-[15px] text-destructive">
            {error}
          </p>
        ) : null}
        <DialogFooter className="max-sm:sticky max-sm:-bottom-5 max-sm:-mb-5 max-sm:bg-popover max-sm:pb-5">
          {nothing ? (
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
          ) : !contents && error ? (
            <Button
              variant="secondary"
              onClick={() => {
                setError(null)
                setAttempt(attempt + 1)
              }}
            >
              Try again
            </Button>
          ) : (
            <>
              {/* Only the Mac app can hand a file to another app. A browser saves it. */}
              <Button
                variant={canShare ? "secondary" : "brand"}
                disabled={!ready || making !== null}
                onClick={() => void make("download")}
              >
                {making === "download" ? "Making the file…" : "Download"}
              </Button>
              {canShare ? (
                <Button variant="brand" disabled={!ready || making !== null} onClick={() => void make("share")}>
                  {making === "share" ? "Making the file…" : "Share"}
                </Button>
              ) : null}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
