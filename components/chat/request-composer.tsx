"use client"

/**
 * The chat's composer for asking Blitz to make one thing: a lab on the Labs
 * tab, a mock exam on the Practice tab. It is built from the same parts as the
 * chat's own, so files attach, words can be spoken and the model is chosen in
 * the same way. The unit to base it on is chosen in the box, and a few ideas to
 * start from sit underneath. What sending does belongs to its owner.
 */
import { ArrowDown01Icon, SendIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "convex/react"
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react"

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
import { MESSAGE_BOX_FILL, useMessageBoxStyle } from "@/components/chat/message-box-style"
import { ReplyModelName, ReplyModelPicker, type PickerTask } from "@/components/chat/reply-model-picker"
import { DictationButton, DictationStatus, useDictation } from "@/components/learn/teach-voice"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { cn } from "@/lib/utils"

/** Select value for the whole project rather than one unit. */
export const WHOLE_PROJECT = "project"

/** An idea offered under the box; pressing it puts its request in the box to edit or send. */
export type RequestIdea = { label: string; request: string }

/** What is asked for when the box is sent. */
export type ComposedRequest<UnitId extends string> = {
  text: string
  /** The unit to base it on, or nothing for the whole project. */
  unitId?: UnitId
}

/**
 * Renders the box with its ideas and messages.
 *
 * @param label Names the box and is its placeholder, such as "Describe a lab".
 * @param addLabel Accessible name of the + button.
 * @param sendLabel Accessible name of the send button.
 * @param attachedLabel Accessible name of the list of what is attached.
 * @param model Which saved model makes it, and what that model does in words.
 * @param accept File types it takes, which also limits the + button to files. Without it, any file or another project can be attached.
 * @param units The units it can be based on, empty until they load.
 * @param composer What is attached. The owner keeps it, so files can be dropped on more than the box.
 * @param error Why the request or a file was turned down, or an empty string.
 * @param sending Whether a request is being sent, when nothing can be changed.
 * @param status What sending is doing, while it takes long enough to say.
 * @param onSubmit Sends the request. Call `clear` once it is on its way; until then the box keeps it.
 * @param note A line between the box and its ideas.
 * @param className Classes for the box itself.
 * @param ideasClassName Classes for the row of ideas.
 */
export function RequestComposer<UnitId extends string>({
  projectId,
  label,
  addLabel,
  sendLabel,
  attachedLabel,
  maxLength,
  model,
  accept,
  ideas,
  units,
  composer,
  error,
  sending,
  status,
  onSubmit,
  note,
  className,
  ideasClassName,
}: {
  projectId: Id<"projects">
  label: string
  addLabel: string
  sendLabel: string
  attachedLabel: string
  maxLength: number
  model: { task: PickerTask; label: string; heading: string }
  accept?: string
  ideas: readonly RequestIdea[]
  units: ReadonlyArray<{ id: UnitId; title: string }>
  composer: ComposerAttachments
  error: string
  sending: boolean
  status?: string
  onSubmit: (request: ComposedRequest<UnitId>, clear: () => void) => void
  note?: ReactNode
  className?: string
  ideasClassName?: string
}) {
  const box = useRef<HTMLTextAreaElement>(null)
  const boxStyle = useMessageBoxStyle()
  const [request, setRequest] = useState("")
  const [chosenUnit, setChosenUnit] = useState<string>(WHOLE_PROJECT)
  const [choosingProject, setChoosingProject] = useState(false)
  const [savingModel, setSavingModel] = useState(false)
  // The agent works in this project's folder already, so it isn't one to attach.
  const projects = useQuery(api.projects.listProjects, accept ? "skip" : {})?.filter(
    (project) => project._id !== projectId
  )
  const { attachments } = composer
  // A unit deleted since it was chosen leaves the whole project.
  const unit = units.find((candidate) => candidate.id === chosenUnit)

  // Spoken words join what was typed before them. Each update is all that has been said so far.
  const typed = useRef<string | null>(null)
  const dictation = useDictation((text, final) => {
    typed.current ??= request.trim()
    setRequest(`${typed.current} ${text}`.trim().slice(0, maxLength))
    if (final) typed.current = null
  })
  useEffect(() => {
    if (dictation.state === "idle") typed.current = null
  }, [dictation.state])

  const ready =
    Boolean(request.trim()) && !sending && !composer.uploading && !savingModel && dictation.state === "idle"

  /** Hands the request to the owner, which clears the box once it is on its way. */
  function submit(event?: FormEvent) {
    event?.preventDefault()
    if (!ready) return
    onSubmit({ text: request, ...(unit ? { unitId: unit.id } : {}) }, () => {
      setRequest("")
      composer.revokePreviews()
      composer.setAttachments([])
    })
  }

  /** Puts an idea in the box, after anything the learner wrote themselves. */
  function use(idea: string) {
    const own = ideas.some((other) => other.request === request) ? "" : request.trim()
    setRequest(`${own} ${idea}`.trim().slice(0, maxLength))
    box.current?.focus()
  }

  return (
    <div className="@container w-full min-w-0">
      {attachments.length ? (
        <AttachmentList
          label={attachedLabel}
          className="mb-2"
          items={attachments.map((attachment) => ({
            id: attachment.id,
            kind: attachment.kind,
            label: attachment.label,
            previewUrl: attachment.previewUrl,
            foldable: Boolean(attachment.documentId || attachment.url || attachment.file),
            onRemove: sending ? undefined : () => composer.remove(attachment),
          }))}
        />
      ) : null}
      <form
        onSubmit={submit}
        className={cn(
          COMPOSER_BOX,
          MESSAGE_BOX_FILL[boxStyle],
          className,
          composer.dragging && "ring-2 ring-brand"
        )}
      >
        <Textarea
          ref={box}
          aria-label={label}
          placeholder={label}
          rows={1}
          value={request}
          maxLength={maxLength}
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
        {/* In a narrow box the unit has a line of its own, so its name and the model's both fit. */}
        <div className="flex items-center pt-1 @max-md:flex-wrap">
          {/* Half the width to start from, not none, or it would stay on the unit's line and off the screen. */}
          <div className="flex min-w-0 items-center @max-md:grow @max-md:basis-1/2">
            <AddToMessageMenu
              label={addLabel}
              accept={accept}
              disabled={sending}
              onFiles={(files) => void composer.chooseFiles(files)}
              onProject={accept ? undefined : () => setChoosingProject(true)}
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
                  <span className="sr-only">{model.label}, </span>
                  <ReplyModelName task={model.task} />
                  <HugeiconsIcon icon={ArrowDown01Icon} aria-hidden="true" />
                </Button>
              </PopoverTrigger>
              <PopoverContent side="top" align="start" className={COMPOSER_OPTIONS}>
                <section className="space-y-2.5">
                  <h2 className="text-[15px] font-medium">{model.heading}</h2>
                  <ReplyModelPicker task={model.task} disabled={sending} onSaveStateChange={setSavingModel} />
                </section>
              </PopoverContent>
            </Popover>
          </div>
          {units.length ? (
            <div className="flex min-w-0 @max-md:order-first @max-md:w-full">
              <Select value={unit?.id ?? WHOLE_PROJECT} onValueChange={setChosenUnit} disabled={sending}>
                <SelectTrigger
                  variant="ghost"
                  aria-label="Based on"
                  className="h-10 w-auto max-w-full min-w-0 rounded-full px-3 text-[15px] text-muted-foreground hover:bg-foreground/10 hover:text-foreground dark:hover:bg-foreground/10"
                >
                  <SelectValue />
                </SelectTrigger>
                <UnitOptions units={units} />
              </Select>
            </div>
          ) : null}
          <div className="ml-auto flex shrink-0 items-center gap-1 pl-2">
            <DictationButton dictation={dictation} disabled={sending} />
            <Button type="submit" variant="brand" size="icon-pill" aria-label={sendLabel} disabled={!ready}>
              <HugeiconsIcon icon={SendIcon} size={18} strokeWidth={2} aria-hidden="true" />
            </Button>
          </div>
        </div>
      </form>
      <DictationStatus dictation={dictation} />
      {composer.uploading || status ? (
        <p role="status" className="mt-2 text-sm text-muted-foreground">
          {composer.uploading ? <UploadStatus {...composer.progress} /> : status}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-[15px] text-destructive">
          {error}
        </p>
      ) : null}
      {note}

      <ul aria-label="Ideas" className={cn("mt-4 flex flex-wrap gap-2", ideasClassName)}>
        {ideas.map((idea) => (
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

      {accept ? null : (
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
      )}
    </div>
  )
}

/** The menu for choosing the whole project or one of its units, for any `Select` that asks. */
export function UnitOptions({ units }: { units: ReadonlyArray<{ id: string; title: string }> }) {
  return (
    <SelectContent align="start" className="w-auto max-w-[min(26rem,calc(100vw-2rem))]">
      <SelectItem value={WHOLE_PROJECT}>Whole project</SelectItem>
      {units.map((unit) => (
        <SelectItem key={unit.id} value={unit.id}>
          {unit.title}
        </SelectItem>
      ))}
    </SelectContent>
  )
}
