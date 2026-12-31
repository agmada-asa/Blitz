"use client"

/**
 * The question editor for one exam paper, at `?edit=1` on the paper's page. It
 * lists every question with its answer, and each opens in a dialog that saves
 * through `POST /api/practice/exam/questions` or deletes the question after
 * confirming. Editing is blocked while the paper is being prepared or an
 * attempt is being marked; earlier attempts are marked again on the server.
 */

import Link from "next/link"
import { useMutation, useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { ConvexError } from "convex/values"
import { useId, useRef, useState, type ReactNode } from "react"

import { EmptyPage, PageContainer, PageLead, PageTitle } from "@/components/page-container"
import { PageHeader } from "@/components/page-header"
import { PaperQuestionHeading } from "@/components/practice/exam-paper"
import { MarkScheme } from "@/components/practice/exam-results"
import { projectHref } from "@/components/projects/project-page"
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
import { CancelIcon, CheckIcon, PlusIcon } from "@/components/ui/icon"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { examMarkdownRenderer } from "@/components/ui/markdown"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { ExamQuestionEditInput } from "@/lib/exam"
import {
  EXAM_CHANGE_LOCK_MESSAGES,
  EXAM_LIMITS,
  EXAM_MARK_RANGE,
  type ExamQuestionType,
} from "@/lib/exam-scoring"
import { cn } from "@/lib/utils"

/** The editor's data for one paper. */
type EditorData = NonNullable<FunctionReturnType<typeof api.exam.editorSession>>

/** One question with its answer key, as the editor shows it. */
type EditorQuestion = EditorData["questions"][number]

/** An option being edited; `previousId` ties it to the saved option it came from. */
type OptionDraft = { key: string; text: string; previousId: string | null }

/** A mark scheme point being edited, with marks as typed. */
type PointDraft = { key: string; point: string; marks: string }

/** The edit dialog's form state. Numbers stay as typed until saving. */
type Draft = {
  number: string
  marks: string
  type: ExamQuestionType
  prompt: string
  concept: string
  options: OptionDraft[]
  /** Keys of the options marked correct. */
  correct: string[]
  answer: "true" | "false"
  explanation: string
  modelAnswer: string
  markScheme: PointDraft[]
}

/** One size and shape for every single-line field in the dialog. */
const FIELD = "h-11 rounded-xl px-3.5 text-base md:text-base"

/** The same for longer text. */
const TEXT_FIELD = "rounded-xl px-3.5 py-2.5 text-base md:text-base"

/** Joins a count and a noun, adding "s" for anything but one. */
function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`
}

/** Returns the letter printed beside an option: A, B, C, … */
function letter(index: number): string {
  return String.fromCharCode(65 + index)
}

/** Counter behind `draftKey`; only uniqueness within the page matters. */
let draftKeyCount = 0

/** Returns a key that identifies a draft row across re-renders, independent of its position. */
function draftKey(): string {
  draftKeyCount += 1
  return `row-${draftKeyCount}`
}

/** Builds the form state for a saved question. */
function draftFrom(question: EditorQuestion): Draft {
  const options =
    question.type === "true-false"
      ? []
      : question.options.map((option) => ({ key: draftKey(), text: option.text, previousId: option.id }))
  return {
    number: question.number,
    marks: String(question.marks),
    type: question.type,
    prompt: question.prompt,
    concept: question.concept,
    options,
    correct: options
      .filter((option) => option.previousId && question.correctOptionIds.includes(option.previousId))
      .map((option) => option.key),
    answer: question.correctOptionIds[0] === "false" ? "false" : "true",
    explanation: question.explanation,
    modelAnswer: question.modelAnswer,
    markScheme: question.markScheme.map((point) => ({
      key: draftKey(),
      point: point.point,
      marks: String(point.marks),
    })),
  }
}

/**
 * Converts form state into the edit the questions route validates. Blank
 * numbers become 0 and unreadable ones NaN (sent as null), which the server
 * rejects with a message saying what to fix. How many options are ticked
 * decides whether the question asks for one answer or several.
 */
function toEdit(draft: Draft): ExamQuestionEditInput {
  const base = {
    number: draft.number,
    marks: Number(draft.marks),
    type: draft.type,
    prompt: draft.prompt,
    concept: draft.concept,
  }
  if (draft.type === "written")
    return {
      ...base,
      modelAnswer: draft.modelAnswer,
      markScheme: draft.markScheme.map((point) => ({ point: point.point, marks: Number(point.marks) })),
    }
  if (draft.type === "true-false")
    return { ...base, answer: draft.answer === "true", explanation: draft.explanation }
  return {
    ...base,
    type: draft.correct.length > 1 ? "multiple-answer" : "single-choice",
    options: draft.options.map((option) => ({ text: option.text, previousId: option.previousId })),
    correctIndices: draft.options.flatMap((option, index) =>
      draft.correct.includes(option.key) ? [index] : []
    ),
    explanation: draft.explanation,
  }
}

/** Renders the question editor for one paper. */
export function ExamEditor({ projectId, paperId }: { projectId: string; paperId: string }) {
  const editor = useQuery(api.exam.editorSession, { paperId: paperId as Id<"examPapers"> })
  const deleteQuestion = useMutation(api.exam.deleteQuestion)
  const [editing, setEditing] = useState<EditorQuestion | null>(null)
  // The question last chosen for deletion stays set while the dialog closes, so its title doesn't change mid-animation.
  const [removing, setRemoving] = useState<EditorQuestion | null>(null)
  const [removeOpen, setRemoveOpen] = useState(false)
  const [removePending, setRemovePending] = useState(false)
  const [removeError, setRemoveError] = useState("")
  const [notice, setNotice] = useState("")
  const headingRef = useRef<HTMLHeadingElement>(null)
  const practiceHref = projectHref(projectId, "practice")
  const paperHref = `${practiceHref}/exam/${encodeURIComponent(paperId)}`

  if (editor === undefined)
    return (
      <>
        <PageHeader back={{ href: paperHref, label: "Exam" }} title="Exam" />
        <PageContainer width="narrow">
          <div role="status" aria-label="Loading questions" className="space-y-3">
            <Skeleton className="h-10 w-1/2" />
            <Skeleton className="mt-8 h-6 w-1/4" />
            <Skeleton className="h-8 w-4/5" />
            <Skeleton className="h-28 w-full rounded-2xl" />
          </div>
        </PageContainer>
      </>
    )

  if (editor === null)
    return (
      <>
        <PageHeader back={{ href: practiceHref, label: "Practice" }} title="Exam" />
        <EmptyPage title="Exam not found" detail="It may have been deleted.">
          <Button asChild variant="brand" size="pill">
            <Link href={practiceHref}>Back to Practice</Link>
          </Button>
        </EmptyPage>
      </>
    )

  const { paper, questions } = editor
  const lock = paper.changeLock

  /** Deletes the question being confirmed and announces the result. */
  async function confirmRemove() {
    if (!removing || !removeOpen || removePending) return
    setRemovePending(true)
    setRemoveError("")
    try {
      await deleteQuestion({ paperId: paper.id, questionId: removing.id })
      setNotice(`Question ${removing.number} deleted`)
      setRemoveOpen(false)
    } catch (cause) {
      setRemoveError(
        cause instanceof ConvexError && typeof cause.data === "string"
          ? cause.data
          : "The question couldn't be deleted. Try again."
      )
    } finally {
      setRemovePending(false)
    }
  }

  return (
    <>
      <PageHeader back={{ href: paperHref, label: paper.title }} title={paper.title} />
      <PageContainer width="narrow">
        <PageTitle ref={headingRef} tabIndex={-1} className="outline-none">
          Edit questions
        </PageTitle>
        {lock ? (
          <PageLead role="status">{EXAM_CHANGE_LOCK_MESSAGES[lock]}</PageLead>
        ) : paper.status !== "ready" ? (
          <PageLead>This paper has no questions yet. Prepare it again in Practice.</PageLead>
        ) : (
          <PageLead>
            Answers are shown on this page.
            {paper.submittedAttemptCount ? " Changing one marks your earlier attempts again." : ""}
          </PageLead>
        )}
        <p role="status" className="mt-3 text-base text-success empty:hidden">
          {notice}
        </p>

        {questions.length ? (
          <ol aria-label="Questions" className="mt-8 divide-y divide-border md:mt-11">
            {questions.map((question) => (
              <li key={question.id} className="py-8 first:pt-0 last:pb-0 md:py-9">
                <QuestionSummary
                  question={question}
                  redrawn={paper.kind === "past"}
                  disabled={Boolean(lock)}
                  onEdit={() => {
                    setNotice("")
                    setEditing(question)
                  }}
                />
              </li>
            ))}
          </ol>
        ) : null}
      </PageContainer>

      {editing ? (
        <QuestionEditDialog
          key={editing.id}
          paperId={paper.id}
          question={editing}
          onClose={() => setEditing(null)}
          onSaved={(number) => {
            setEditing(null)
            setNotice(`Question ${number} saved`)
          }}
          onDelete={() => {
            setRemoveError("")
            setRemoving(editing)
            setEditing(null)
            setRemoveOpen(true)
          }}
        />
      ) : null}

      <Dialog
        open={removeOpen}
        onOpenChange={(next) => {
          if (!next && !removePending) setRemoveOpen(false)
        }}
      >
        <DialogContent
          showCloseButton={!removePending}
          onCloseAutoFocus={(event) => {
            // The dialog that opened this one is gone, and so may the question be.
            event.preventDefault()
            headingRef.current?.focus()
          }}
        >
          <DialogHeader>
            <DialogTitle>Delete question {removing?.number}?</DialogTitle>
            <DialogDescription>
              {questions.length > 1
                ? "It is removed from the paper, and earlier attempts lose its marks. This can't be undone."
                : "A paper needs at least one question. Delete the whole paper from its menu instead."}
            </DialogDescription>
          </DialogHeader>
          {removeError ? (
            <p role="alert" className="text-destructive">
              {removeError}
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="secondary" autoFocus disabled={removePending} onClick={() => setRemoveOpen(false)}>
              {questions.length > 1 ? "Cancel" : "Close"}
            </Button>
            {questions.length > 1 ? (
              <Button variant="destructive" disabled={removePending} onClick={() => void confirmRemove()}>
                {removePending ? "Deleting…" : "Delete question"}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

/**
 * Shows one question with its answer and the button to edit it.
 * @param redrawn Whether its figures were redrawn from a past paper.
 * @param disabled Set while the paper is locked against changes.
 */
function QuestionSummary({
  question,
  redrawn,
  disabled,
  onEdit,
}: {
  question: EditorQuestion
  redrawn: boolean
  disabled: boolean
  onEdit: () => void
}) {
  const headingId = `edit-${question.id}`
  return (
    // The number's line is as tall as the button, so the question starts below both.
    <article aria-labelledby={headingId} className="relative [&>h2]:min-h-10 [&>h2]:pr-20">
      <PaperQuestionHeading id={headingId} question={question} redrawn={redrawn} />
      <Button
        variant="secondary"
        size="pill-sm"
        disabled={disabled}
        onClick={onEdit}
        aria-label={`Edit question ${question.number}`}
        className="absolute top-0 right-0"
      >
        Edit
      </Button>

      {question.type === "written" ? (
        <>
          <AnswerPart title="Model answer">{examMarkdownRenderer(question.modelAnswer)}</AnswerPart>
          {question.markScheme.length ? (
            <AnswerPart title="Mark scheme">
              <MarkScheme points={question.markScheme} />
            </AnswerPart>
          ) : null}
        </>
      ) : (
        <>
          <ul className="mt-4 grid grid-cols-1 gap-2.5 text-[17px] leading-snug">
            {question.options.map((option) => {
              const correct = question.correctOptionIds.includes(option.id)
              return (
                <li
                  key={option.id}
                  className={cn("flex items-start gap-3 text-muted-foreground", correct && "text-success")}
                >
                  <span className="flex h-[1.375em] w-4.5 shrink-0 items-center">
                    {correct ? <CheckIcon aria-hidden="true" className="size-4.5" /> : null}
                  </span>
                  <span className="min-w-0 flex-1 break-words">
                    {examMarkdownRenderer(option.text, { inline: true })}
                    {correct ? <span className="sr-only"> (correct)</span> : null}
                  </span>
                </li>
              )
            })}
          </ul>
          {question.explanation ? (
            <div className="mt-4 min-w-0 text-base">{examMarkdownRenderer(question.explanation)}</div>
          ) : null}
        </>
      )}

      {question.answerSource === "inferred" ? (
        <p className="mt-4 text-[15px] text-muted-foreground">
          The mark scheme didn&apos;t cover this question, so Blitz worked out the answer.
        </p>
      ) : null}
    </article>
  )
}

/** A labelled part of a written question's answer. */
function AnswerPart({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-5">
      <h3 className="mb-1.5 text-[15px] font-medium text-muted-foreground">{title}</h3>
      <div className="min-w-0 text-[17px] leading-relaxed">{children}</div>
    </div>
  )
}

/** One labelled field of the dialog, with an optional hint under it. */
function Field({
  id,
  label,
  hint,
  children,
}: {
  /** The field's id; its hint is `${id}-hint`. */
  id: string
  label: string
  hint?: string
  children: ReactNode
}) {
  return (
    <div className="grid content-start gap-2">
      <Label htmlFor={id} className="text-[15px]">
        {label}
      </Label>
      {children}
      {hint ? (
        <p id={`${id}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

/**
 * Dialog that edits one question and saves it through the questions route.
 * It stays open with the server's message when the edit is refused.
 * @param onSaved Called with the saved question's number.
 * @param onDelete Asks to delete the question instead.
 */
function QuestionEditDialog({
  paperId,
  question,
  onClose,
  onSaved,
  onDelete,
}: {
  paperId: Id<"examPapers">
  question: EditorQuestion
  onClose: () => void
  onSaved: (number: string) => void
  onDelete: () => void
}) {
  const [draft, setDraft] = useState(() => draftFrom(question))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const id = useId()
  const isOptionList = draft.type === "single-choice" || draft.type === "multiple-answer"

  /** Merges changed fields into the draft. */
  function update(patch: Partial<Draft>) {
    setDraft((current) => ({ ...current, ...patch }))
  }

  /** Sends the edit; closes on success and shows the server's reason otherwise. */
  async function save() {
    if (saving) return
    setSaving(true)
    setError("")
    const response = await fetch("/api/practice/exam/questions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paperId, questionId: question.id, question: toEdit(draft) }),
    }).catch(() => null)
    const payload = (await response?.json().catch(() => null)) as { error?: unknown } | null
    setSaving(false)
    if (!response?.ok) {
      setError(
        typeof payload?.error === "string" ? payload.error : "The question couldn't be saved. Try again."
      )
      return
    }
    onSaved(draft.number.trim() || question.number)
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !saving) onClose()
      }}
    >
      <DialogContent className="sm:max-w-xl" aria-describedby={undefined} showCloseButton={!saving}>
        <DialogHeader>
          <DialogTitle>Question {question.number}</DialogTitle>
        </DialogHeader>
        <form
          className="grid min-w-0 gap-5"
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <Field id={`${id}-prompt`} label="Question">
            <Textarea
              id={`${id}-prompt`}
              value={draft.prompt}
              maxLength={EXAM_LIMITS.promptChars}
              onChange={(event) => update({ prompt: event.target.value })}
              className={cn(TEXT_FIELD, "min-h-24")}
            />
          </Field>

          {isOptionList ? <OptionsEditor draft={draft} onChange={update} /> : null}

          {draft.type === "true-false" ? (
            <fieldset>
              <legend className="mb-1 text-[15px] font-medium">Correct answer</legend>
              <RadioGroup
                value={draft.answer}
                onValueChange={(value) => update({ answer: value === "false" ? "false" : "true" })}
                className="gap-0"
              >
                {(["true", "false"] as const).map((value) => (
                  <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3 text-base">
                    <RadioGroupItem value={value} />
                    {value === "true" ? "True" : "False"}
                  </label>
                ))}
              </RadioGroup>
            </fieldset>
          ) : null}

          {draft.type === "written" ? (
            <>
              <Field id={`${id}-model`} label="Model answer">
                <Textarea
                  id={`${id}-model`}
                  value={draft.modelAnswer}
                  maxLength={EXAM_LIMITS.modelAnswerChars}
                  onChange={(event) => update({ modelAnswer: event.target.value })}
                  className={cn(TEXT_FIELD, "min-h-28")}
                />
              </Field>
              <MarkSchemeEditor points={draft.markScheme} onChange={(markScheme) => update({ markScheme })} />
            </>
          ) : (
            <Field id={`${id}-explanation`} label="Explanation">
              <Textarea
                id={`${id}-explanation`}
                value={draft.explanation}
                maxLength={EXAM_LIMITS.explanationChars}
                onChange={(event) => update({ explanation: event.target.value })}
                className={cn(TEXT_FIELD, "min-h-20")}
              />
            </Field>
          )}

          <div className="grid grid-cols-2 gap-3">
            <Field id={`${id}-marks`} label="Marks">
              <Input
                id={`${id}-marks`}
                type="number"
                inputMode="decimal"
                min={EXAM_MARK_RANGE.min}
                max={EXAM_MARK_RANGE.max}
                step={0.5}
                value={draft.marks}
                onChange={(event) => update({ marks: event.target.value })}
                className={FIELD}
              />
            </Field>
            <Field id={`${id}-number`} label="Number">
              <Input
                id={`${id}-number`}
                value={draft.number}
                maxLength={EXAM_LIMITS.numberChars}
                onChange={(event) => update({ number: event.target.value })}
                className={FIELD}
              />
            </Field>
          </div>

          <Field id={`${id}-concept`} label="Topic" hint="Results group questions by topic.">
            <Input
              id={`${id}-concept`}
              value={draft.concept}
              maxLength={EXAM_LIMITS.conceptChars}
              aria-describedby={`${id}-concept-hint`}
              onChange={(event) => update({ concept: event.target.value })}
              className={FIELD}
            />
          </Field>

          {error ? (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="destructive" disabled={saving} onClick={onDelete} className="sm:mr-auto">
              Delete
            </Button>
            <Button type="button" variant="secondary" disabled={saving} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="brand" disabled={saving}>
              {saving ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** A small round button that removes one row of a list being edited. */
function RemoveRowButton({ label, disabled, onClick }: { label: string; disabled: boolean; onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-pill"
      disabled={disabled}
      onClick={onClick}
      aria-label={label}
      className="text-muted-foreground"
    >
      <CancelIcon aria-hidden="true" />
    </Button>
  )
}

/** Edits a choice question's options, with a tick beside each correct one. */
function OptionsEditor({ draft, onChange }: { draft: Draft; onChange: (patch: Partial<Draft>) => void }) {
  const hintId = useId()
  return (
    <fieldset aria-describedby={hintId}>
      <legend className="text-[15px] font-medium">Options</legend>
      <p id={hintId} role="status" className="mt-1 mb-2 text-sm text-muted-foreground">
        {draft.correct.length > 1
          ? `${draft.correct.length} answers are ticked, so all of them must be chosen to be correct.`
          : "Tick the correct answer, or more than one."}
      </p>
      <div className="grid gap-2">
        {draft.options.map((option, index) => (
          <div key={option.key} className="flex items-center gap-1.5">
            <span className="flex size-9 shrink-0 items-center">
              <Checkbox
                checked={draft.correct.includes(option.key)}
                onCheckedChange={(checked) =>
                  onChange({
                    correct: [
                      ...draft.correct.filter((entry) => entry !== option.key),
                      ...(checked === true ? [option.key] : []),
                    ],
                  })
                }
                aria-label={`Option ${letter(index)} is correct`}
              />
            </span>
            <Input
              aria-label={`Option ${letter(index)}`}
              value={option.text}
              maxLength={EXAM_LIMITS.optionChars}
              onChange={(event) =>
                onChange({
                  options: draft.options.map((entry) =>
                    entry.key === option.key ? { ...entry, text: event.target.value } : entry
                  ),
                })
              }
              className={cn(FIELD, "flex-1")}
            />
            <RemoveRowButton
              label={`Remove option ${letter(index)}`}
              disabled={draft.options.length <= 2}
              onClick={() =>
                onChange({
                  options: draft.options.filter((entry) => entry.key !== option.key),
                  correct: draft.correct.filter((entry) => entry !== option.key),
                })
              }
            />
          </div>
        ))}
      </div>
      <Button
        type="button"
        variant="secondary"
        size="pill-sm"
        disabled={draft.options.length >= EXAM_LIMITS.maxOptions}
        onClick={() => onChange({ options: [...draft.options, { key: draftKey(), text: "", previousId: null }] })}
        className="mt-2.5"
      >
        <PlusIcon aria-hidden="true" /> Add option
      </Button>
    </fieldset>
  )
}

/** Edits what earns marks in a written answer, and how many each point is worth. */
function MarkSchemeEditor({
  points,
  onChange,
}: {
  points: PointDraft[]
  onChange: (points: PointDraft[]) => void
}) {
  const hintId = useId()
  const total = points.reduce((sum, point) => sum + (Number(point.marks) || 0), 0)

  /** Updates one point. */
  function change(key: string, patch: Partial<PointDraft>) {
    onChange(points.map((point) => (point.key === key ? { ...point, ...patch } : point)))
  }

  return (
    <fieldset aria-describedby={hintId}>
      <legend className="text-[15px] font-medium">Mark scheme</legend>
      <p id={hintId} className="mt-1 mb-2 text-sm text-muted-foreground tabular-nums">
        {plural(total, "mark")} in total
      </p>
      <ol className="grid gap-2">
        {points.map((point, index) => (
          <li key={point.key} className="flex items-center gap-1.5">
            <Input
              aria-label={`Point ${index + 1}`}
              value={point.point}
              maxLength={EXAM_LIMITS.markPointChars}
              onChange={(event) => change(point.key, { point: event.target.value })}
              className={cn(FIELD, "flex-1")}
            />
            <Input
              aria-label={`Marks for point ${index + 1}`}
              type="number"
              inputMode="decimal"
              min={EXAM_MARK_RANGE.min}
              max={EXAM_MARK_RANGE.max}
              step={0.5}
              value={point.marks}
              onChange={(event) => change(point.key, { marks: event.target.value })}
              className={cn(FIELD, "w-18 shrink-0")}
            />
            <RemoveRowButton
              label={`Remove point ${index + 1}`}
              disabled={points.length <= 1}
              onClick={() => onChange(points.filter((entry) => entry.key !== point.key))}
            />
          </li>
        ))}
      </ol>
      <Button
        type="button"
        variant="secondary"
        size="pill-sm"
        disabled={points.length >= EXAM_LIMITS.maxMarkPoints}
        onClick={() => onChange([...points, { key: draftKey(), point: "", marks: "1" }])}
        className="mt-2.5"
      >
        <PlusIcon aria-hidden="true" /> Add point
      </Button>
    </fieldset>
  )
}
