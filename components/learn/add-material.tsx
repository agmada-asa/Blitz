"use client"

/**
 * Adds course material to a module: files, pasted notes, or a public link,
 * filed under a new unit (the default, one per week or lecture) or an
 * existing one. Every entry method goes through the upload route, so each
 * source gets the same extraction, passages, and citations.
 *
 * Material is ready to teach as soon as it is extracted, usually within
 * seconds, so the dialog ends with a direct `Start learning` action. A file
 * another upload is still reading comes back pending; its row waits on the
 * saved status, and `Start learning` appears only once nothing is still
 * being read and something teachable landed in the unit. A failed row offers
 * Try again when trying again could succeed.
 */

import { useMutation, useQueries } from "convex/react"
import { useRouter } from "next/navigation"
import { useEffect, useMemo, useRef, useState, type DragEvent } from "react"

import { Button } from "@/components/ui/button"
import { CutText } from "@/components/ui/cut-text"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { CheckIcon, FileIcon, LoadingIcon } from "@/components/ui/icon"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { TabPanels, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { extractSourceResponse } from "@/lib/client/extract-source"
import { SOURCE_ACCEPT } from "@/lib/client/upload-source"
import {
  savedStates,
  statusReads,
  uploadRow,
  withSavedState,
  type UploadRow,
} from "@/lib/client/upload-rows"
import { MAX_STATUS_SOURCES, type SourceUploadResult } from "@/lib/source-upload"
import { suggestUnitTitle } from "@/lib/teach"
import { cn } from "@/lib/utils"

/** Value of the unit picker that creates a new unit. */
const NEW_UNIT = "new"

/** One body to add: a chosen file, pasted notes, or a fetched link's text. */
type UploadItem = { file: File; sourceUrl?: string }

/**
 * A progress row. One whose upload failed keeps what it sent and the unit it
 * was sent to, for Try again: the server may already have saved the file
 * there before failing to prepare it.
 */
type MaterialRow = UploadRow & { retryItem?: UploadItem; retryUnitId?: Id<"units"> }

/** Props for the dialog. */
type AddMaterialProps = {
  projectId: Id<"projects">
  units: Array<{ id: Id<"units">; title: string }>
  /** Pre-selects an existing unit instead of creating one. */
  defaultUnitId?: Id<"units">
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Reads a JSON `error` from a failed response, with a fallback. */
async function responseError(response: Response, fallback: string): Promise<string> {
  const payload = (await response.json().catch(() => null)) as { error?: unknown } | null
  return typeof payload?.error === "string" ? payload.error : fallback
}

/**
 * Uploads one file or text body to a unit and returns its row.
 * @throws With a learner-facing message when the upload fails.
 */
async function uploadToUnit(
  projectId: Id<"projects">,
  unitId: Id<"units">,
  { file, sourceUrl }: UploadItem
): Promise<UploadRow> {
  const response = await fetch("/api/sources/upload", {
    method: "POST",
    headers: {
      "x-blitz-project-id": String(projectId),
      "x-blitz-unit-id": String(unitId),
      "x-blitz-filename": encodeURIComponent(file.name),
      ...(sourceUrl ? { "x-blitz-source-url": encodeURIComponent(sourceUrl) } : {}),
      ...(file.type ? { "content-type": file.type } : {}),
    },
    body: file,
  })
  if (!response.ok)
    throw new Error(await responseError(response, "This file could not be uploaded."))
  return uploadRow(file.name, String(unitId), (await response.json()) as SourceUploadResult)
}

/** Renders the add-material dialog. */
export function AddMaterial({
  projectId,
  units,
  defaultUnitId,
  open,
  onOpenChange,
}: AddMaterialProps) {
  const router = useRouter()
  const createUnit = useMutation(api.units.create)
  const removeIfEmpty = useMutation(api.units.removeIfEmpty)
  const inputRef = useRef<HTMLInputElement>(null)
  const [target, setTarget] = useState<string>(defaultUnitId ?? NEW_UNIT)
  const [rows, setRows] = useState<MaterialRow[]>([])
  const [paste, setPaste] = useState("")
  const [url, setUrl] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [dragging, setDragging] = useState(false)
  const [doneUnitId, setDoneUnitId] = useState<Id<"units">>()
  // The unit this visit created, which it may remove again if it stays empty.
  const [createdUnitId, setCreatedUnitId] = useState<Id<"units">>()
  const cleanupTried = useRef("")
  // Rows still being read follow their saved status until it settles, in
  // reads small enough to stay within Convex's read limit.
  // `useQueries` resubscribes, setting state during render, whenever its
  // argument changes identity, so the queries are rebuilt only when the
  // reads themselves change. A fresh object on every render loops forever.
  const readsKey = JSON.stringify(statusReads(rows, MAX_STATUS_SOURCES))
  const { reads, queries } = useMemo(() => {
    const reads = JSON.parse(readsKey) as Record<string, string[]>
    const queries = Object.fromEntries(
      Object.entries(reads).map(([key, sourceIds]) => [
        key,
        {
          query: api.preparation.sourceStates,
          args: {
            projectId,
            sourceIds: sourceIds as Id<"sources">[],
            ...(doneUnitId ? { unitId: doneUnitId } : {}),
          },
        },
      ])
    )
    return { reads, queries }
  }, [readsKey, projectId, doneUnitId])
  const results = useQueries(queries)
  const saved = savedStates(reads, results)
  const shownRows = rows.map((row) =>
    withSavedState(row, row.sourceId ? saved.get(row.sourceId) : undefined)
  )
  const reading = shownRows.some((row) => row.state === "reading")
  const teachable = shownRows.some((row) => row.teachable)

  // A unit this visit created that ends up with nothing to teach, such as
  // when every file failed or a file still being read turned out to be a
  // reference book, is removed and New unit is picked again. The server
  // refuses while anything points at the unit, so material is never lost.
  useEffect(() => {
    const attempt = `${createdUnitId}:${rows.length}`
    if (!createdUnitId || busy || reading || teachable || cleanupTried.current === attempt) return
    cleanupTried.current = attempt
    void removeIfEmpty({ unitId: createdUnitId }).then(
      (removed) => {
        if (!removed) return
        // This request can finish after the dialog has reopened on another unit.
        setCreatedUnitId((id) => id === createdUnitId ? undefined : id)
        setDoneUnitId((id) => id === createdUnitId ? undefined : id)
        setTarget((id) => id === createdUnitId ? NEW_UNIT : id)
      },
      () => undefined
    )
  }, [createdUnitId, busy, reading, teachable, rows.length, removeIfEmpty])

  /** Clears progress when the dialog closes so the next visit starts fresh. */
  function changeOpen(next: boolean) {
    if (busy) return
    if (!next) {
      setRows([])
      setPaste("")
      setUrl("")
      setError("")
      setDoneUnitId(undefined)
      setCreatedUnitId(undefined)
      setTarget(defaultUnitId ?? NEW_UNIT)
    }
    onOpenChange(next)
  }

  /** Returns the chosen unit, creating a new one titled from the material. */
  async function resolveUnit(names: string[]): Promise<Id<"units">> {
    if (target !== NEW_UNIT) return target as Id<"units">
    const unitId = await createUnit({
      projectId,
      title: suggestUnitTitle(names, units.length + 1),
      titleSource: "auto",
    })
    // Further additions in this visit go to the same new unit.
    setTarget(unitId)
    setCreatedUnitId(unitId)
    return unitId
  }

  /** Runs one add action with the dialog locked, so actions never overlap. */
  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError("")
    try {
      await action()
    } finally {
      setBusy(false)
    }
  }

  /**
   * Uploads bodies one at a time so a failure never blocks the rest, and
   * records each row's outcome. Files, notes and links all end here. Rows
   * from earlier adds in this visit stay, so one still being read keeps
   * holding back `Start learning`.
   *
   * @param earlier - Rows to keep above the new ones; Try again passes the
   *   rows without the failed one it replaces.
   * @param toUnit - Sends to this unit instead of the one chosen now; Try
   *   again passes the unit the failed upload went to.
   * @returns Whether any body was accepted, so its input can be cleared.
   */
  async function upload(
    items: UploadItem[],
    earlier: MaterialRow[] = rows,
    toUnit?: Id<"units">
  ): Promise<boolean> {
    const next: MaterialRow[] = items.map(({ file }) => ({ name: file.name, state: "waiting" }))
    setRows([...earlier, ...next])
    let unitId: Id<"units">
    try {
      unitId = toUnit ?? (await resolveUnit(items.map(({ file }) => file.name)))
    } catch {
      // Nothing was sent, so each body stays ready to be tried again from its row.
      const detail = "A unit could not be created for this material."
      setRows([
        ...earlier,
        ...items.map(
          (item): MaterialRow => ({ name: item.file.name, state: "failed", detail, retryItem: item })
        ),
      ])
      return false
    }
    for (const [index, item] of items.entries()) {
      next[index] = { ...next[index], state: "uploading" }
      setRows([...earlier, ...next])
      next[index] = await uploadToUnit(projectId, unitId, item).catch(
        (uploadError: unknown): MaterialRow => ({
          name: item.file.name,
          state: "failed",
          detail: uploadError instanceof Error ? uploadError.message : "Upload failed",
          retryItem: item,
          retryUnitId: unitId,
        })
      )
      setRows([...earlier, ...next])
    }
    const accepted = next.some((row) => row.state !== "failed")
    if (!accepted && items.length > 1) setError("None of these files could be added.")
    // A new unit left empty is removed once the dialog settles; see above.
    if (accepted) setDoneUnitId(unitId)
    return accepted
  }

  /**
   * Reports whether a row (as stored, before its saved status is applied) can
   * be tried again: an upload that failed before reaching Blitz, or a file
   * that arrived but whose preparation failed. Unreadable file types and
   * files deleted meanwhile cannot, since trying again would fail the same way.
   */
  function canRetry(row: MaterialRow): boolean {
    if (row.retryItem) return true
    return (
      row.state === "reading" &&
      !!row.sourceId &&
      saved.get(row.sourceId)?.readiness === "failed"
    )
  }

  /**
   * Tries a failed row again. A failed upload is sent again, its row replaced
   * by a fresh one at the end of the list. Once something has landed, the
   * dialog is locked to that unit (its picker, readiness and Start learning
   * all follow it), so the retry goes there too. Before that, it goes to the
   * unit it first went to, even if another unit is chosen now: the server may
   * have saved the file there before failing, and sending it elsewhere would
   * share it into that unit. Only when that unit is gone (such as a new one
   * removed for being empty) does it go to the unit chosen now. A file that
   * arrived but could not be prepared is prepared again from its saved
   * original, and its row follows the saved status as before.
   */
  function retryRow(index: number) {
    const row = rows[index]
    if (!row || !canRetry(row)) return
    const item = row.retryItem
    if (item) {
      const unit = row.retryUnitId
      const unitStillThere =
        unit && (unit === createdUnitId || units.some((option) => option.id === unit))
      void run(async () => {
        await upload(
          [item],
          rows.filter((_, rowIndex) => rowIndex !== index),
          doneUnitId ?? (unitStillThere ? unit : undefined)
        )
      })
      return
    }
    const sourceId = row.sourceId
    if (!sourceId) return
    const failure = `${row.name} could not be prepared again. Try again.`
    void run(async () => {
      try {
        const response = await fetch("/api/sources/retry", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ projectId, sourceId }),
        })
        if (!response.ok) setError(await responseError(response, failure))
      } catch {
        // The request never reached Blitz, for example after a dropped connection.
        setError(failure)
      }
    })
  }

  /** Uploads chosen or dropped files. */
  function addFiles(files: File[]) {
    if (!files.length) return
    void run(async () => {
      await upload(files.map((file) => ({ file })))
    })
  }

  /** Saves pasted notes as a Markdown source named after their first line. */
  function addPaste() {
    const text = paste.trim()
    if (!text) return
    const firstLine = text.split("\n")[0].replace(/^#+\s*/, "").trim().slice(0, 60)
    const file = new File([text], `${firstLine || "Pasted notes"}.md`, { type: "text/markdown" })
    void run(async () => {
      if (await upload([{ file }])) setPaste("")
    })
  }

  /** Fetches a public link, extracts its text, and saves it as a source. */
  function addLink() {
    const link = url.trim()
    if (!link) return
    void run(async () => {
      let item: UploadItem
      try {
        const response = await fetch("/api/sources/fetch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: link }),
        })
        if (!response.ok)
          throw new Error(await responseError(response, "That link could not be fetched."))
        const finalUrl = response.headers.get("x-source-url") ?? link
        const source = await extractSourceResponse(response, finalUrl)
        const name = `${source.filename.replace(/\.[A-Za-z0-9]{1,5}$/, "")}.md`
        item = { file: new File([source.text], name, { type: "text/markdown" }), sourceUrl: finalUrl }
      } catch (linkError) {
        setError(linkError instanceof Error ? linkError.message : "That link could not be added.")
        return
      }
      if (await upload([item])) setUrl("")
    })
  }

  /** Accepts files dropped on the drop zone. */
  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDragging(false)
    addFiles(Array.from(event.dataTransfer.files))
  }

  // Teach only once nothing is still being read and something teachable landed here.
  const teachHref =
    doneUnitId && teachable && !reading
      ? `/projects/${encodeURIComponent(String(projectId))}/learn/${encodeURIComponent(String(doneUnitId))}`
      : undefined

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add material</DialogTitle>
          <DialogDescription className="text-base">
            Add a week&apos;s slides, transcripts and notes together.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <Label htmlFor="material-unit" className="text-[15px]">Add to</Label>
          <Select value={target} onValueChange={setTarget} disabled={busy || Boolean(doneUnitId)}>
            <SelectTrigger id="material-unit" className="h-11 w-full rounded-xl px-3.5 text-base">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NEW_UNIT}>New unit</SelectItem>
              {units.map((unit) => (
                <SelectItem key={unit.id} value={unit.id}>
                  {unit.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <Tabs defaultValue="files" className="min-w-0">
          <TabsList className="h-11 w-full rounded-full">
            <TabsTrigger value="files" className="h-9 flex-1 rounded-full text-[15px]">Files</TabsTrigger>
            <TabsTrigger value="paste" className="h-9 flex-1 rounded-full text-[15px]">Paste</TabsTrigger>
            <TabsTrigger value="link" className="h-9 flex-1 rounded-full text-[15px]">Link</TabsTrigger>
          </TabsList>
          <TabPanels>
            <TabsContent value="files" className="mt-3">
              <div
                onDragEnter={(event) => {
                  if (!event.dataTransfer.types.includes("Files")) return
                  event.preventDefault()
                  setDragging(true)
                }}
                onDragOver={(event) => event.preventDefault()}
                onDragLeave={() => setDragging(false)}
                onDrop={onDrop}
                className={cn(
                  "flex flex-col items-center gap-3 rounded-2xl border border-dashed border-input px-4 py-8 text-center transition-colors",
                  dragging && "border-brand bg-brand/5"
                )}
              >
                <FileIcon aria-hidden="true" className="size-6 text-muted-foreground" />
                <p className="text-base text-pretty text-muted-foreground">
                  Drop PDFs, slides, transcripts (.txt, .vtt, .srt) or notes here
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  size="pill"
                  disabled={busy}
                  onClick={() => inputRef.current?.click()}
                >
                  Choose files
                </Button>
                <input
                  ref={inputRef}
                  type="file"
                  multiple
                  accept={SOURCE_ACCEPT}
                  className="sr-only"
                  tabIndex={-1}
                  aria-hidden="true"
                  onChange={(event) => {
                    addFiles(Array.from(event.target.files ?? []))
                    event.target.value = ""
                  }}
                />
              </div>
            </TabsContent>
            <TabsContent value="paste" className="mt-3 space-y-3">
              <label htmlFor="material-paste" className="sr-only">
                Notes to add
              </label>
              <Textarea
                id="material-paste"
                value={paste}
                onChange={(event) => setPaste(event.target.value)}
                placeholder="Paste lecture notes or a transcript"
                className="min-h-40 rounded-xl px-3.5 text-base md:text-base"
                disabled={busy}
              />
              <Button
                type="button"
                variant="brand"
                size="pill"
                disabled={busy || !paste.trim()}
                onClick={addPaste}
              >
                Add notes
              </Button>
            </TabsContent>
            <TabsContent value="link" className="mt-3 space-y-3">
              <label htmlFor="material-link" className="sr-only">
                Link to add
              </label>
              <Input
                id="material-link"
                type="url"
                inputMode="url"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="https://"
                className="h-11 rounded-xl px-3.5 text-base md:text-base"
                disabled={busy}
              />
              <Button
                type="button"
                variant="brand"
                size="pill"
                disabled={busy || !url.trim()}
                onClick={addLink}
              >
                Add link
              </Button>
            </TabsContent>
          </TabPanels>
        </Tabs>

        {shownRows.length ? (
          <ul aria-label="Upload progress" aria-live="polite" className="space-y-1.5">
            {shownRows.map((row, index) => (
              <li key={`${row.name}-${index}`} className="flex items-start gap-2.5 text-base">
                <span aria-hidden="true" className="mt-1 size-4 shrink-0">
                  {row.state === "uploading" || row.state === "reading" ? (
                    <LoadingIcon className="size-4 motion-safe:animate-spin" />
                  ) : row.state === "ready" ? (
                    <CheckIcon className="size-4 text-brand" />
                  ) : row.state === "failed" ? (
                    <span className="text-destructive">!</span>
                  ) : null}
                </span>
                <span className="min-w-0 flex-1">
                  <CutText text={row.name} />
                  {row.detail ? (
                    <span
                      className={cn(
                        "block text-[15px]",
                        row.state === "failed" ? "text-destructive" : "text-muted-foreground"
                      )}
                    >
                      {row.detail}
                    </span>
                  ) : null}
                </span>
                <span className="sr-only">
                  {row.state === "ready" ? "added" : row.state}
                </span>
                {rows[index] && canRetry(rows[index]) ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="pill-sm"
                    className="-my-1 shrink-0"
                    aria-label={`Try again: ${row.name}`}
                    disabled={busy}
                    onClick={() => retryRow(index)}
                  >
                    Try again
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}

        {error ? (
          <p role="alert" className="text-base text-destructive">
            {error}
          </p>
        ) : null}

        {teachHref && !busy ? (
          <Button
            type="button"
            onClick={() => {
              onOpenChange(false)
              router.push(teachHref)
            }}
            variant="brand"
            size="pill"
            className="w-full"
          >
            Start learning
          </Button>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
