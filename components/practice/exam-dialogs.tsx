"use client"

/**
 * The dialog on the Practice page that adds a past paper, with its mark scheme
 * if there is one. It starts work in the background and closes once that has
 * started; the exams list follows the paper's progress. The choice of a paper's
 * length is here too.
 */

import { useRef, useState, type DragEvent } from "react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { responseError, uploadSource } from "@/lib/client/upload-source"
import { cn } from "@/lib/utils"

/** File types accepted for a paper or its mark scheme, matching what the upload route can read. */
const PAPER_ACCEPT = ".pdf,.txt,.md,.markdown"

/**
 * Uploads a paper or its mark scheme as a source with no unit, so it is stored
 * and read like any source but never taught. A PDF with no text layer, such as a
 * scan, is kept: question writing reads it from its pages where the chosen
 * provider can.
 * @returns The source ID.
 * @throws With a learner-facing message when the upload fails, or when a
 *   file other than a PDF has no readable text.
 */
async function uploadPaperFile(projectId: string, file: File): Promise<string> {
  const result = await uploadSource(projectId, file)
  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name)
  if (result.status === "unsupported" && !isPdf)
    throw new Error(`${file.name} couldn't be read. Upload a PDF or a text file.`)
  return result.sourceId
}

/**
 * Lets the learner choose how long a paper lasts. For the start page
 * of a past paper that states no time.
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

/** Renders the dialog that adds a past paper, with its mark scheme if there is one. */
export function PastPaperDialog({
  projectId,
  open,
  onOpenChange,
}: {
  projectId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  // Stops the dialog closing while the paper is being uploaded.
  const [busy, setBusy] = useState(false)
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next)
      }}
    >
      {/* The form unmounts with the content, so each opening starts empty. */}
      <DialogContent className="sm:max-w-lg" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>Add a past paper</DialogTitle>
          <DialogDescription>
            Sit it here against the clock. New mock exams match its style.
          </DialogDescription>
        </DialogHeader>
        <PastPaperForm projectId={projectId} busy={busy} onBusy={setBusy} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

/** Uploads a past paper, with its mark scheme when given, and starts reading its questions. */
function PastPaperForm({
  projectId,
  busy,
  onBusy,
  onClose,
}: {
  projectId: string
  busy: boolean
  onBusy: (busy: boolean) => void
  /** Closes the dialog, from Cancel or once the work has started. */
  onClose: () => void
}) {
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
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
      <DialogFooter>
        <Button variant="secondary" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button variant="brand" disabled={!paper || busy} onClick={() => void add()}>
          Add paper
        </Button>
      </DialogFooter>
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
