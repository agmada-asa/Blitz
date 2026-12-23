"use client"

/**
 * The New exam dialog on the Practice page, with a tab for each way to get a
 * paper: a mock exam written from chosen units, or a past paper with its mark
 * scheme if there is one. Both start work in the background and close once it
 * has started; the Exams list follows the paper's progress.
 */

import { useId, useRef, useState, type DragEvent, type ReactNode } from "react"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { CancelIcon, FileIcon, LoadingIcon } from "@/components/ui/icon"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { MAX_MOCK_GUIDANCE_CHARS, MOCK_EXAM_MINUTES } from "@/lib/exam-scoring"
import { cn } from "@/lib/utils"

/** File types accepted for a paper or its mark scheme, matching what the upload route can read. */
const PAPER_ACCEPT = ".pdf,.txt,.md,.markdown"

/** Reads a JSON `error` from a failed response, with a fallback. */
async function responseError(response: Response | null, fallback: string): Promise<string> {
  const payload = (await response?.json().catch(() => null)) as { error?: unknown } | null
  return typeof payload?.error === "string" ? payload.error : fallback
}

/**
 * Uploads one file as a module source with no unit, so it is stored and
 * read like any source but never taught. A PDF with no text layer, such as a
 * scan, is kept: question writing reads it from its pages where the chosen
 * provider can.
 * @returns The source ID.
 * @throws With a learner-facing message when the upload fails, or when a
 *   file other than a PDF has no readable text.
 */
async function uploadPaperFile(projectId: string, file: File): Promise<string> {
  const response = await fetch("/api/sources/upload", {
    method: "POST",
    headers: {
      "x-blitz-project-id": projectId,
      "x-blitz-filename": encodeURIComponent(file.name),
      ...(file.type ? { "content-type": file.type } : {}),
    },
    body: file,
  }).catch(() => null)
  if (!response?.ok)
    throw new Error(await responseError(response, `${file.name} couldn't be uploaded. Try again.`))
  const result = (await response.json().catch(() => null)) as {
    sourceId?: unknown
    unsupported?: unknown
  } | null
  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name)
  if (result?.unsupported && !isPdf)
    throw new Error(`${file.name} couldn't be read. Upload a PDF or a text file.`)
  if (typeof result?.sourceId !== "string")
    throw new Error(`${file.name} couldn't be uploaded. Try again.`)
  return result.sourceId
}

/**
 * Lets the learner choose how long a paper lasts. Shared by the New exam
 * dialog and the start page of a past paper that states no time.
 * @param value Selected minutes, as a string.
 */
export function LengthSelect({
  id,
  options,
  value,
  onChange,
  disabled,
  className,
}: {
  id: string
  options: readonly number[]
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  className?: string
}) {
  return (
    <div className={cn("space-y-2", className)}>
      <Label htmlFor={id} className="text-[15px]">
        Length
      </Label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id={id} className="h-11 w-full rounded-xl px-3.5 text-base">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((minutes) => (
            <SelectItem key={minutes} value={String(minutes)}>
              {minutes} minutes
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

/** A unit the learner can include in a mock exam. */
export type MockUnitOption = { id: string; title: string }

/** What each tab of the dialog needs to finish or get out of the way. */
type ExamFormProps = {
  projectId: string
  /** Stops the dialog closing or changing tab while work is being started. */
  busy: boolean
  onBusy: (busy: boolean) => void
  /** Closes the dialog, from Cancel or once the work has started. */
  onClose: () => void
}

/**
 * Renders the New exam dialog.
 * @param units Units that have readable material, which a mock exam can cover.
 */
export function NewExamDialog({
  projectId,
  units,
  open,
  onOpenChange,
}: {
  projectId: string
  units: readonly MockUnitOption[]
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [busy, setBusy] = useState(false)
  const form = { projectId, busy, onBusy: setBusy, onClose: () => onOpenChange(false) }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next)
      }}
    >
      {/* The forms unmount with the content, so each opening starts empty. */}
      <DialogContent className="sm:max-w-lg" aria-describedby={undefined} showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>New exam</DialogTitle>
        </DialogHeader>
        <Tabs defaultValue={units.length ? "mock" : "past"} className="min-w-0 gap-5">
          <TabsList className="h-11 w-full rounded-full">
            <TabsTrigger value="mock" disabled={busy} className="h-9 flex-1 rounded-full text-[15px]">
              Mock exam
            </TabsTrigger>
            <TabsTrigger value="past" disabled={busy} className="h-9 flex-1 rounded-full text-[15px]">
              Past paper
            </TabsTrigger>
          </TabsList>
          <TabsContent value="mock" className="min-w-0">
            <MockExamForm units={units} {...form} />
          </TabsContent>
          <TabsContent value="past" className="min-w-0">
            <PastPaperForm {...form} />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}

/** The Cancel button and the tab's own action, with the reason above when it failed. */
function FormActions({
  error,
  busy,
  onClose,
  children,
}: {
  error: string
  busy: boolean
  onClose: () => void
  children: ReactNode
}) {
  return (
    <>
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
      <DialogFooter>
        <Button variant="secondary" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        {children}
      </DialogFooter>
    </>
  )
}

/** Writes a mock exam from chosen units, a length and optional instructions. */
function MockExamForm({
  projectId,
  units,
  busy,
  onBusy,
  onClose,
}: ExamFormProps & { units: readonly MockUnitOption[] }) {
  const id = useId()
  const [left, setLeft] = useState<readonly string[]>([])
  const [minutes, setMinutes] = useState("60")
  const [guidance, setGuidance] = useState("")
  const [error, setError] = useState("")
  // Units are left out rather than put in, so one added meanwhile is included.
  const chosen = units.filter((unit) => !left.includes(unit.id))

  /** Starts writing the exam and closes once it has started. */
  async function create() {
    if (!chosen.length || busy) return
    onBusy(true)
    setError("")
    const response = await fetch("/api/practice/exam/mock", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId,
        unitIds: chosen.map((unit) => unit.id),
        minutes: Number(minutes),
        generationGuidance: guidance,
      }),
    }).catch(() => null)
    onBusy(false)
    if (response?.ok) onClose()
    else setError(await responseError(response, "The exam couldn't be created. Try again."))
  }

  if (!units.length)
    return (
      <div className="space-y-5">
        <p className="text-base text-muted-foreground">
          A mock exam is written from your units. Add material to a unit first.
        </p>
        <FormActions error="" busy={false} onClose={onClose}>
          <Button variant="brand" disabled>
            Create exam
          </Button>
        </FormActions>
      </div>
    )

  return (
    <div className="space-y-5">
      <fieldset>
        <legend className="mb-1 text-[15px] font-medium">Units</legend>
        <ul className="-mx-2 max-h-60 overflow-y-auto">
          {units.map((unit) => (
            <li key={unit.id}>
              <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-2 py-2 hover:bg-muted">
                <Checkbox
                  checked={!left.includes(unit.id)}
                  disabled={busy}
                  onCheckedChange={(checked) =>
                    setLeft(checked === true ? left.filter((entry) => entry !== unit.id) : [...left, unit.id])
                  }
                />
                <span className="min-w-0 text-base leading-snug break-words">{unit.title}</span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      <LengthSelect
        id={`${id}-length`}
        options={MOCK_EXAM_MINUTES}
        value={minutes}
        onChange={setMinutes}
        disabled={busy}
      />
      <div className="space-y-2">
        <Label htmlFor={`${id}-guidance`} className="text-[15px]">
          Instructions <span className="font-normal text-muted-foreground">Optional</span>
        </Label>
        <Textarea
          id={`${id}-guidance`}
          value={guidance}
          onChange={(event) => setGuidance(event.target.value)}
          placeholder="For example, 5 multiple choice questions and 1 essay"
          maxLength={MAX_MOCK_GUIDANCE_CHARS}
          disabled={busy}
          className="min-h-20 rounded-xl px-3.5 text-base md:text-base"
        />
      </div>
      <FormActions error={error} busy={busy} onClose={onClose}>
        <Button variant="brand" disabled={!chosen.length || busy} onClick={() => void create()}>
          {busy ? "Starting…" : "Create exam"}
        </Button>
      </FormActions>
    </div>
  )
}

/** Uploads a past paper, with its mark scheme when given, and starts reading its questions. */
function PastPaperForm({ projectId, busy, onBusy, onClose }: ExamFormProps) {
  const [paper, setPaper] = useState<File | null>(null)
  const [scheme, setScheme] = useState<File | null>(null)
  const [step, setStep] = useState("")
  const [error, setError] = useState("")

  /** Uploads the files, records the paper, and closes once reading has started. */
  async function add() {
    if (!paper || busy) return
    onBusy(true)
    setError("")
    try {
      setStep("Uploading the paper")
      const sourceId = await uploadPaperFile(projectId, paper)
      let solutionsSourceId: string | undefined
      if (scheme) {
        setStep("Uploading the mark scheme")
        solutionsSourceId = await uploadPaperFile(projectId, scheme)
      }
      setStep("Starting")
      const response = await fetch("/api/practice/exam/papers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, sourceId, solutionsSourceId }),
      }).catch(() => null)
      if (!response?.ok)
        throw new Error(await responseError(response, "The paper couldn't be added. Try again."))
      onClose()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The paper couldn't be added. Try again.")
    } finally {
      setStep("")
      onBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      <div className="grid gap-2.5">
        <FileDrop label="Paper" file={paper} disabled={busy} onFile={setPaper} />
        <FileDrop label="Mark scheme" optional file={scheme} disabled={busy} onFile={setScheme} />
      </div>
      {step ? (
        <p role="status" className="flex items-center gap-2.5 text-muted-foreground">
          <LoadingIcon aria-hidden="true" className="size-5 motion-safe:animate-spin" />
          {step}
        </p>
      ) : null}
      <FormActions error={error} busy={busy} onClose={onClose}>
        <Button variant="brand" disabled={!paper || busy} onClick={() => void add()}>
          Add paper
        </Button>
      </FormActions>
    </div>
  )
}

/**
 * A box for one file, by dropping it or choosing it. The optional one is a
 * single row, so the paper itself stands out.
 */
function FileDrop({
  label,
  optional = false,
  file,
  disabled,
  onFile,
}: {
  label: string
  optional?: boolean
  file: File | null
  disabled: boolean
  /** Told the chosen file, or null when an optional one is removed. */
  onFile: (file: File | null) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const chooseRef = useRef<HTMLButtonElement>(null)
  const [over, setOver] = useState(false)

  /** Takes the first file dropped on the box. */
  function onDrop(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault()
    setOver(false)
    const dropped = event.dataTransfer.files[0]
    if (dropped && !disabled) onFile(dropped)
  }

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      className={cn(
        "flex min-w-0 items-center gap-3 rounded-2xl border border-dashed border-input transition-colors",
        optional ? "py-2.5 pr-2.5 pl-4" : "flex-col px-4 py-6 text-center",
        over && "border-brand bg-brand/10"
      )}
    >
      {optional ? null : <FileIcon aria-hidden="true" className="size-6 text-muted-foreground" />}
      <p className={cn("max-w-full min-w-0 text-base break-words", optional && "flex-1")}>
        {file ? (
          file.name
        ) : (
          <span className="text-muted-foreground">
            {label}
            {optional ? ", optional" : ""}
          </span>
        )}
      </p>
      <input
        ref={inputRef}
        type="file"
        accept={PAPER_ACCEPT}
        disabled={disabled}
        aria-label={label}
        tabIndex={-1}
        className="sr-only"
        onChange={(event) => {
          const next = event.target.files?.[0]
          if (next) onFile(next)
          // Lets the same file be chosen again after a failure.
          event.target.value = ""
        }}
      />
      <Button
        ref={chooseRef}
        variant="secondary"
        size="pill-sm"
        disabled={disabled}
        aria-label={`${file ? "Change" : "Choose"} file for ${label.toLowerCase()}`}
        onClick={() => inputRef.current?.click()}
      >
        {file ? "Change" : "Choose file"}
      </Button>
      {optional && file ? (
        <Button
          variant="ghost"
          size="icon-pill"
          disabled={disabled}
          aria-label={`Remove ${label.toLowerCase()}`}
          onClick={() => {
            onFile(null)
            // The button goes with the file, so focus moves to the one that stays.
            chooseRef.current?.focus()
          }}
        >
          <CancelIcon aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  )
}
