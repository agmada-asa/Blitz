"use client"

/**
 * The Mock exam half of the Practice tab: say what the paper should be like in
 * the chat's composer and Blitz writes it. A timed test or written answers are
 * only kinds of mock exam, so they are ideas under the box rather than formats
 * of their own. Files attached here are added to the project's sources when the
 * request is sent, and the paper draws on them.
 */
import { useQuery } from "convex/react"
import { useRef, useState } from "react"

import { DropOverlay, useComposerAttachments } from "@/components/chat/composer-attachments"
import { RequestComposer, type ComposedRequest } from "@/components/chat/request-composer"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import {
  isReadableSource,
  responseError,
  SOURCE_ACCEPT,
  uploadSource,
} from "@/lib/client/upload-source"
import { MAX_MOCK_GUIDANCE_CHARS, MAX_MOCK_SOURCES, MAX_STYLE_EXAMPLES } from "@/lib/exam-scoring"

/** Kinds of paper offered under the box. */
const IDEAS = [
  { label: "Timed test", request: "10 quick multiple choice questions in 10 minutes." },
  { label: "Written", request: "Written questions only, where I explain ideas in my own words." },
  { label: "Full paper", request: "A full paper like the real exam, 90 minutes long." },
] as const

/** Shown when a mock is already being written, since a project has one written at a time. */
const ALREADY_WRITING = "Blitz is still writing your last mock exam. Send this when it's ready."

/**
 * Keeps a file with the box until the request is sent, so one taken off again
 * is never added to the project.
 * @throws With a learner-facing message for a file with no text to read.
 */
async function keepFile(file: File) {
  if (!isReadableSource(file.name)) throw new Error("Attach a PDF, a document or a text file.")
  return { label: file.name, file }
}

/** Says whose style new mocks follow, or null when the project has no past papers. */
function styleNote(pastPapers: number): string | null {
  if (!pastPapers) return null
  if (pastPapers === 1) return "Matches the style of your past paper."
  return pastPapers > MAX_STYLE_EXAMPLES
    ? `Matches the style of your ${MAX_STYLE_EXAMPLES} newest past papers.`
    : `Matches the style of your ${pastPapers} past papers.`
}

/** Renders the panel that asks for a mock exam. */
export function MockExamPanel({ projectId }: { projectId: Id<"projects"> }) {
  const units = useQuery(api.units.listForProject, { projectId })?.units
  const papers = useQuery(api.exam.listPapers, { projectId })
  const [error, setError] = useState("")
  const [status, setStatus] = useState("")
  const [sending, setSending] = useState(false)
  const sent = useRef(false)
  const composer = useComposerAttachments({
    uploadProject: () => projectId,
    saveFile: keepFile,
    onError: setError,
  })
  const written = (units ?? []).filter((unit) => unit.sources.some((source) => source.hasText))
  const note = styleNote(
    (papers ?? []).filter((paper) => paper.kind === "past" && paper.status === "ready").length
  )

  /**
   * Adds the attached files to the project's sources.
   * @param unitId The unit the paper is on, which they are filed under. For the whole project they go in no unit.
   * @returns The source IDs.
   * @throws With a learner-facing message for the first that can't be used.
   */
  async function addSources(unitId: Id<"units"> | undefined): Promise<string[]> {
    const files = composer.attachments.flatMap(({ file }) => file ?? [])
    const ids: string[] = []
    for (const [index, file] of files.entries()) {
      setStatus(`Adding ${files.length > 1 ? `file ${index + 1} of ${files.length}` : file.name} to this project…`)
      const result = await uploadSource(projectId, file, unitId)
      if (result.status === "unsupported")
        throw new Error(
          `${file.name} is in this project's sources, but it has no text a mock exam can use. Remove it here to carry on.`
        )
      if (result.status === "pending")
        throw new Error(`${file.name} is still being read. Try again in a moment.`)
      ids.push(result.sourceId)
    }
    return [...new Set(ids)]
  }

  /** Has Blitz start on the paper, and clears the box once it has. */
  async function send({ text, unitId }: ComposedRequest<Id<"units">>, clear: () => void) {
    // Two presses can come before the box shows that it is sending.
    if (sent.current) return
    if (papers?.some((paper) => paper.kind === "mock" && paper.status === "processing"))
      return setError(ALREADY_WRITING)
    if (composer.attachments.length > MAX_MOCK_SOURCES)
      return setError(`Attach at most ${MAX_MOCK_SOURCES} files.`)
    if (!written.length && !composer.attachments.length)
      return setError("Add material to a unit first, or attach a file here.")
    sent.current = true
    setSending(true)
    setError("")
    try {
      const attachedSourceIds = await addSources(unitId)
      setStatus("")
      const response = await fetch("/api/practice/exam/mock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          unitIds: unitId ? [unitId] : written.map((unit) => unit.id),
          attachedSourceIds,
          generationGuidance: text,
        }),
      }).catch(() => null)
      if (!response?.ok)
        throw new Error(await responseError(response, "The mock exam couldn't be started. Try again."))
      const { alreadyRunning } = (await response.json()) as { alreadyRunning?: boolean }
      if (alreadyRunning) throw new Error(ALREADY_WRITING)
      clear()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The mock exam couldn't be started. Try again.")
    } finally {
      sent.current = false
      setStatus("")
      setSending(false)
    }
  }

  return (
    <section
      aria-labelledby="mock-heading"
      data-tour="mock-exam"
      className="relative flex min-w-0 flex-col rounded-3xl bg-card p-5 ring-1 ring-border [--message-box:var(--muted)] @3xl:p-6"
      {...composer.dropArea(sending)}
    >
      {composer.dragging ? <DropOverlay message="Drop files to use in this exam" /> : null}
      <h2 id="mock-heading" className="font-heading text-2xl font-semibold tracking-[-0.02em]">
        Mock exam
      </h2>
      <p className="mt-1 mb-5 text-base text-muted-foreground">Say what you want and Blitz writes it</p>
      <RequestComposer
        projectId={projectId}
        label="Describe a mock exam"
        addLabel="Attach files to this exam"
        sendLabel="Write mock exam"
        attachedLabel="Attached to this exam"
        maxLength={MAX_MOCK_GUIDANCE_CHARS}
        model={{ task: "cardGeneration", label: "Question model", heading: "Model that writes questions" }}
        accept={SOURCE_ACCEPT}
        ideas={IDEAS}
        units={written}
        composer={{
          ...composer,
          // What was said about a file goes with it.
          remove: (attachment) => {
            composer.remove(attachment)
            setError("")
          },
        }}
        error={error}
        sending={sending}
        status={status}
        onSubmit={(request, clear) => void send(request, clear)}
        note={note ? <p className="mt-2.5 px-1 text-sm text-muted-foreground">{note}</p> : null}
        className="bg-muted"
      />
    </section>
  )
}
