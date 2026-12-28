"use client"

/**
 * The box for asking for a lab. It is the chat's composer, from the same
 * parts: files, images and other projects can be attached, and the model that
 * makes labs is chosen in place. The unit to base the lab on is chosen beside
 * it, and a few ideas to start from sit underneath.
 */
import { ArrowDown01Icon, SendIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "convex/react"
import { useEffect, useRef, useState, type FormEvent } from "react"

import { AttachmentList } from "@/components/chat/attachment-list"
import {
  AddToMessageMenu,
  AttachProjectDialog,
  COMPOSER_BOX,
  COMPOSER_OPTIONS,
  COMPOSER_OPTIONS_BUTTON,
  COMPOSER_TEXT,
  UploadStatus,
  type ComposerAttachments,
} from "@/components/chat/composer-attachments"
import { ReplyModelName, ReplyModelPicker } from "@/components/chat/reply-model-picker"
import { DictationButton, DictationStatus, useDictation } from "@/components/learn/teach-voice"
import { useLabWarning } from "@/components/labs/lab-warning"
import type { ProjectUnit } from "@/components/projects/project-page"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { api } from "@/convex/_generated/api"
import { createLabApp } from "@/lib/client/labs"
import { MAX_LAB_REQUEST_CHARACTERS } from "@/lib/labs/app"
import { cn } from "@/lib/utils"

/** Select value for a lab about the whole project. */
const WHOLE_PROJECT = "project"

/** Ideas offered under the box; pressing one puts its request in the box to edit or send. */
const IDEAS = [
  { label: "Exam practice", request: "Make an exam practice that marks my answers and shows where I lost marks." },
  { label: "A game", request: "Make a short game I can only win by knowing this material." },
  { label: "A simulator", request: "Build a simulator where I can change things and see what happens." },
] as const

/**
 * Asks for a lab. The first one in a browser shows what making it allows.
 * @param units The project's units, empty until they load.
 * @param composer What is attached. The page keeps it, so files can be dropped anywhere on it.
 * @param error Why the lab or a file was turned down, or an empty string.
 * @param sending Whether a lab is being started, when nothing can be changed.
 */
export function LabRequest({
  projectId,
  units,
  composer,
  error,
  onError,
  sending,
  onSendingChange,
}: {
  projectId: string
  units: readonly ProjectUnit[]
  composer: ComposerAttachments
  error: string
  onError: (message: string) => void
  sending: boolean
  onSendingChange: (sending: boolean) => void
}) {
  const box = useRef<HTMLTextAreaElement>(null)
  const [request, setRequest] = useState("")
  const [unitId, setUnitId] = useState(WHOLE_PROJECT)
  const [choosingProject, setChoosingProject] = useState(false)
  const [savingModel, setSavingModel] = useState(false)
  const sent = useRef(false)
  const warning = useLabWarning()
  // The agent works in this project's folder already, so it isn't one to attach.
  const projects = useQuery(api.projects.listProjects)?.filter((project) => project._id !== projectId)
  const { attachments } = composer

  // Spoken words join what was typed before them. Each update is all that has been said so far.
  const typed = useRef<string | null>(null)
  const dictation = useDictation((text, final) => {
    typed.current ??= request.trim()
    setRequest(`${typed.current} ${text}`.trim().slice(0, MAX_LAB_REQUEST_CHARACTERS))
    if (final) typed.current = null
  })
  useEffect(() => {
    if (dictation.state === "idle") typed.current = null
  }, [dictation.state])

  const ready =
    Boolean(request.trim()) && !sending && !composer.uploading && !savingModel && dictation.state === "idle"

  /** Starts the lab, after the warning the first time. */
  function submit(event?: FormEvent) {
    event?.preventDefault()
    if (ready) warning.ask("Make lab", () => void make())
  }

  /** Has an agent start on the lab, and clears the box once it has. */
  async function make() {
    // Two presses can come before the box shows that it is sending.
    if (sent.current) return
    sent.current = true
    onSendingChange(true)
    onError("")
    const result = await createLabApp(projectId, request, {
      ...(unitId === WHOLE_PROJECT ? {} : { unitId }),
      projectIds: attachments.flatMap((attachment) =>
        attachment.kind === "project" && attachment.projectId ? [attachment.projectId] : []
      ),
      files: attachments.flatMap(({ documentId, label, mimeType }) =>
        documentId ? [{ documentId, label, ...(mimeType ? { mimeType } : {}) }] : []
      ),
    })
    sent.current = false
    onSendingChange(false)
    if (result.error) return onError(result.error)
    setRequest("")
    composer.revokePreviews()
    composer.setAttachments([])
  }

  /** Puts an idea in the box, after anything the learner wrote themselves. */
  function use(idea: string) {
    const own = IDEAS.some((other) => other.request === request) ? "" : request.trim()
    setRequest(`${own} ${idea}`.trim().slice(0, MAX_LAB_REQUEST_CHARACTERS))
    box.current?.focus()
  }

  return (
    <div className="mx-auto w-full max-w-174">
      {attachments.length ? (
        <AttachmentList
          label="Attached to this lab"
          className="mb-2"
          items={attachments.map((attachment) => ({
            id: attachment.id,
            kind: attachment.kind,
            label: attachment.label,
            previewUrl: attachment.previewUrl,
            foldable: Boolean(attachment.documentId || attachment.url),
            onRemove: sending ? undefined : () => composer.remove(attachment),
          }))}
        />
      ) : null}
      <form onSubmit={submit} className={cn(COMPOSER_BOX, composer.dragging && "ring-2 ring-brand")}>
        <Textarea
          ref={box}
          aria-label="Describe a lab"
          placeholder="Describe a lab"
          rows={1}
          value={request}
          maxLength={MAX_LAB_REQUEST_CHARACTERS}
          // What is typed while it is sent would go when the box clears.
          readOnly={sending}
          onChange={(event) => setRequest(event.target.value)}
          onPaste={(event) => composer.paste(event, sending)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.altKey) return
            // Enter that picks a word while writing in Japanese, say. Safari only marks it with this key code.
            if (event.nativeEvent.isComposing || event.keyCode === 229) return
            event.preventDefault()
            submit()
          }}
          className={cn(COMPOSER_TEXT, "max-h-60")}
        />
        {/* On a phone the unit has a line of its own, so its name and the model's both fit. */}
        <div className="flex items-center pt-1 max-sm:flex-wrap">
          {/* Half the width to start from, not none, or it would stay on the unit's line and off the screen. */}
          <div className="flex min-w-0 items-center max-sm:grow max-sm:basis-1/2">
            <AddToMessageMenu
              label="Add to this lab"
              disabled={sending}
              onFiles={(files) => void composer.chooseFiles(files)}
              onProject={() => setChoosingProject(true)}
            />
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="pill-sm"
                  className={COMPOSER_OPTIONS_BUTTON}
                  disabled={sending}
                >
                  <span className="sr-only">Lab model, </span>
                  <ReplyModelName task="lab" />
                  <HugeiconsIcon icon={ArrowDown01Icon} aria-hidden="true" />
                </Button>
              </PopoverTrigger>
              <PopoverContent side="top" align="start" className={COMPOSER_OPTIONS}>
                <section className="space-y-2.5">
                  <h2 className="text-[15px] font-medium">Model that makes labs</h2>
                  <ReplyModelPicker task="lab" disabled={sending} onSaveStateChange={setSavingModel} />
                </section>
              </PopoverContent>
            </Popover>
          </div>
          {units.length ? (
            <div className="flex min-w-0 max-sm:order-first max-sm:w-full">
              <Select value={unitId} onValueChange={setUnitId} disabled={sending}>
                <SelectTrigger
                  variant="ghost"
                  aria-label="Based on"
                  className="h-10 w-auto max-w-full min-w-0 rounded-full px-3 text-[15px] text-muted-foreground hover:bg-foreground/10 hover:text-foreground dark:hover:bg-foreground/10"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="start" className="w-auto max-w-[min(26rem,calc(100vw-2rem))]">
                  <SelectItem value={WHOLE_PROJECT}>Whole project</SelectItem>
                  {units.map((unit) => (
                    <SelectItem key={unit.id} value={String(unit.id)}>
                      {unit.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          <div className="ml-auto flex shrink-0 items-center gap-1 pl-2">
            <DictationButton dictation={dictation} disabled={sending} />
            <Button type="submit" variant="brand" size="icon-pill" aria-label="Make lab" disabled={!ready}>
              <HugeiconsIcon icon={SendIcon} size={18} strokeWidth={2} aria-hidden="true" />
            </Button>
          </div>
        </div>
      </form>
      <DictationStatus dictation={dictation} />
      {composer.uploading ? (
        <p role="status" className="mt-2 text-sm text-muted-foreground">
          <UploadStatus {...composer.progress} />
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-[15px] text-destructive">
          {error}
        </p>
      ) : null}

      <ul aria-label="Ideas" className="mt-4 flex flex-wrap justify-center gap-2">
        {IDEAS.map((idea) => (
          <li key={idea.label}>
            {/* Smaller on a phone, so all three stay on one line. */}
            <Button
              type="button"
              variant="secondary"
              size="pill-sm"
              className="max-md:px-3 max-md:text-sm"
              // The next words heard would replace it.
              disabled={sending || dictation.state !== "idle"}
              onClick={() => use(idea.request)}
            >
              {idea.label}
            </Button>
          </li>
        ))}
      </ul>

      <AttachProjectDialog
        open={choosingProject}
        onOpenChange={setChoosingProject}
        projects={projects}
        attachments={attachments}
        onSelect={(project) => {
          composer.add({
            id: `project:${project._id}`,
            kind: "project",
            label: project.title,
            projectId: project._id,
          })
          setChoosingProject(false)
        }}
      />
      {warning.dialog}
    </div>
  )
}
