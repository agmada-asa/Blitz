"use client"

/**
 * What a message box can take besides text: files, images and projects. The
 * chat's composer and the box for asking for a lab or a mock exam share it, so
 * all attach things the same way: from the + menu, by pasting a screenshot or by dropping
 * files.
 *
 * `useComposerAttachments` keeps what is attached and saves uploads;
 * `AddToMessageMenu` and `AttachProjectDialog` are the controls. The box's own
 * look is shared as class names, since what goes in it differs.
 */
import { AtIcon, File01Icon, Folder01Icon, PlusIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  useRef,
  useState,
  type ClipboardEvent,
  type Dispatch,
  type DragEvent,
  type HTMLAttributes,
  type SetStateAction,
} from "react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import type { Id } from "@/convex/_generated/dataModel"
import type { ChatMention } from "@/lib/chat-mentions"
import {
  clipboardImageFiles,
  droppedFiles,
  isComposerImageFile,
} from "@/lib/client/chat-composer-input"
import { failedFilesMessage } from "@/lib/attachment-groups"
import { messageForError } from "@/lib/utils"

/** Maximum project collections accepted with one message. */
export const MAX_PROJECT_ATTACHMENTS = 3

/** The rounded box around the text and its controls. Its fill is the learner's choice, from `components/panel-style.ts`. */
export const COMPOSER_BOX = "message-box rounded-3xl p-2"

/** The text itself, which has no edge of its own inside the box. */
export const COMPOSER_TEXT =
  "min-h-11 resize-none border-0 bg-transparent px-3 py-2 text-base shadow-none focus-visible:ring-0 md:text-base dark:bg-transparent dark:disabled:bg-transparent"

/** The button in the box that names the model and opens its options. */
export const COMPOSER_OPTIONS_BUTTON =
  "min-w-0 shrink px-3 font-normal max-sm:gap-1 max-sm:px-2 text-muted-foreground hover:bg-foreground/10 hover:text-foreground aria-expanded:bg-foreground/10 dark:hover:bg-foreground/10"

/** The popover those options open in. */
export const COMPOSER_OPTIONS = "w-[min(32rem,calc(100vw-2rem))] rounded-2xl p-5"

/** One unsent card, project, file, or public link shown above the composer. */
export type DraftAttachment = {
  documentId?: Id<"chatDocuments">
  ownerToken?: string
  id: string
  kind: "card" | "project" | "file" | "link"
  label: string
  projectId?: Id<"projects">
  itemId?: Id<"learningItems">
  mimeType?: string
  previewUrl?: string
  text?: string
  url?: string
  /** The file itself, in a box that keeps files until it is sent. */
  file?: File
  /** Set on something the chat's message mentions with `@`, which shows in its text. */
  mention?: ChatMention
}

/** What `useComposerAttachments` returns. */
export type ComposerAttachments = {
  attachments: DraftAttachment[]
  setAttachments: Dispatch<SetStateAction<DraftAttachment[]>>
  /** Adds one, unless the same project or link is there already. */
  add: (attachment: DraftAttachment) => void
  /** Takes one off, letting go of its preview. */
  remove: (attachment: DraftAttachment) => void
  /** Lets go of every image preview, for when what is attached is cleared. */
  revokePreviews: () => void
  /** Saves files and attaches them, saying which couldn't be. */
  chooseFiles: (files: File[]) => Promise<void>
  /** Whether files are being saved, when nothing may be sent. */
  uploading: boolean
  /** How many of the files being saved are done. */
  progress: { done: number; total: number }
  /** Whether files are being dragged over the drop area. */
  dragging: boolean
  /** Attaches pasted screenshots. Text and anything else pastes as usual. */
  paste: (event: ClipboardEvent<HTMLTextAreaElement>, blocked: boolean) => void
  /** Makes an element take dropped files. While `blocked` they are ignored, rather than opened by the browser. */
  dropArea: (
    blocked: boolean
  ) => Pick<HTMLAttributes<HTMLElement>, "onDragEnter" | "onDragOver" | "onDragLeave" | "onDrop">
}

/** What saving one file gives its attachment. */
type SavedFile = Pick<DraftAttachment, "label" | "documentId" | "ownerToken" | "mimeType" | "file">

/**
 * Saves a file with the chat's own, where a message can use it as context.
 * @throws With a learner-facing message when it couldn't be saved.
 */
async function saveChatFile(file: File, projectId: Id<"projects"> | undefined): Promise<SavedFile> {
  const response = await fetch("/api/chat/files", {
    method: "POST",
    headers: {
      ...(projectId ? { "x-blitz-project-id": projectId } : {}),
      "x-blitz-filename": encodeURIComponent(file.name),
      "content-type": file.type || "application/octet-stream",
    },
    body: file,
  })
  const source = (await response.json()) as {
    documentId: Id<"chatDocuments">
    filename: string
    mimeType?: string
    ownerToken?: string
    error?: string
  }
  if (!response.ok) throw new Error(source.error || "File could not be attached.")
  return {
    label: source.filename,
    documentId: source.documentId,
    ...(source.ownerToken ? { ownerToken: source.ownerToken } : {}),
    ...(source.mimeType ? { mimeType: source.mimeType } : {}),
  }
}

/**
 * Keeps what is attached to an unsent message.
 *
 * @param options.initial What the box starts with; read once.
 * @param options.uploadProject The project that owns files added now, or nothing for a chat in none.
 * @param options.saveFile What to do with a chosen file, for a box whose files aren't a chat's. It throws with a
 *   learner-facing message to turn one down.
 * @param options.onError Receives why a file couldn't be attached, and an empty string when a new try starts.
 */
export function useComposerAttachments({
  initial,
  uploadProject,
  saveFile = saveChatFile,
  onError,
}: {
  initial?: () => DraftAttachment[]
  uploadProject: (attachments: readonly DraftAttachment[]) => Id<"projects"> | undefined
  saveFile?: (file: File, projectId: Id<"projects"> | undefined) => Promise<SavedFile>
  onError: (message: string) => void
}): ComposerAttachments {
  const [attachments, setAttachments] = useState<DraftAttachment[]>(initial ?? [])
  const [uploading, setUploading] = useState(false)
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [dragging, setDragging] = useState(false)
  /** Blocks a second upload batch before the uploading state re-renders. */
  const busy = useRef(false)

  const add = (attachment: DraftAttachment): void => {
    setAttachments((current) => {
      if (
        current.some(
          (item) =>
            (attachment.projectId && item.projectId === attachment.projectId) ||
            (attachment.url && item.url === attachment.url)
        )
      )
        return current
      return [...current, attachment]
    })
  }

  const remove = (attachment: DraftAttachment): void => {
    if (attachment.previewUrl) URL.revokeObjectURL(attachment.previewUrl)
    setAttachments((current) => current.filter((item) => item.id !== attachment.id))
  }

  const revokePreviews = (): void => {
    for (const attachment of attachments)
      if (attachment.previewUrl) URL.revokeObjectURL(attachment.previewUrl)
  }

  /** Saves the originals before a message can use them as context. */
  const chooseFiles = async (files: File[]): Promise<void> => {
    if (busy.current || !files.length) return
    busy.current = true
    setUploading(true)
    onError("")
    const projectId = uploadProject(attachments)
    const failures: { name: string; reason: string }[] = []
    for (const [done, file] of files.entries()) {
      setProgress({ done, total: files.length })
      try {
        const { mimeType, ...saved } = await saveFile(file, projectId)
        add({
          id: crypto.randomUUID(),
          kind: "file",
          ...saved,
          ...(isComposerImageFile(file)
            ? {
                mimeType: mimeType ?? file.type,
                previewUrl: URL.createObjectURL(file),
              }
            : {}),
        })
      } catch (fileError) {
        failures.push({
          name: file.name,
          reason: messageForError(fileError, "It could not be read."),
        })
      }
    }
    if (failures.length) onError(failedFilesMessage(failures))
    busy.current = false
    setUploading(false)
  }

  const paste = (event: ClipboardEvent<HTMLTextAreaElement>, blocked: boolean): void => {
    const files = Array.from(event.clipboardData.files)
    if (!files.length || blocked) return
    const images = clipboardImageFiles(files)
    if (!images.length) return
    event.preventDefault()
    void chooseFiles(images)
  }

  // In-page drags, such as reordering an ordering question, must reach their own
  // handlers, and forcing `dropEffect` on them would cancel them.
  const dropArea: ComposerAttachments["dropArea"] = (blocked) => ({
    onDragEnter: (event: DragEvent<HTMLElement>) => {
      if (!event.dataTransfer.types.includes("Files")) return
      event.preventDefault()
      if (!blocked) setDragging(true)
    },
    onDragOver: (event: DragEvent<HTMLElement>) => {
      if (!event.dataTransfer.types.includes("Files")) return
      event.preventDefault()
      event.dataTransfer.dropEffect = "copy"
    },
    onDragLeave: (event: DragEvent<HTMLElement>) => {
      if (event.currentTarget === event.target) setDragging(false)
    },
    onDrop: (event: DragEvent<HTMLElement>) => {
      const files = droppedFiles(Array.from(event.dataTransfer.files))
      if (!files.length) return
      event.preventDefault()
      setDragging(false)
      if (!blocked) void chooseFiles(files)
    },
  })

  return { attachments, setAttachments, add, remove, revokePreviews, chooseFiles, uploading, progress, dragging, paste, dropArea }
}

/** Says files are being saved, and how far along a batch is. */
export function UploadStatus({ done, total }: ComposerAttachments["progress"]) {
  return (
    <>
      Saving and reading files…
      {/* Not read out: a count for every file would talk over everything else. */}
      {total > 1 ? <span aria-hidden="true">{` ${done + 1} of ${total}`}</span> : null}
    </>
  )
}

/** Covers a drop area while files are held over it. The area has to be `relative`. */
export function DropOverlay({ message = "Drop files to attach" }: { message?: string }) {
  return (
    <div className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center rounded-2xl border-2 border-dashed border-brand bg-background/80 backdrop-blur-xs">
      <div className="flex flex-col items-center gap-2 text-brand">
        <HugeiconsIcon icon={File01Icon} size={36} strokeWidth={1.8} />
        <p className="text-base font-medium">{message}</p>
      </div>
    </div>
  )
}

/**
 * The + button, which adds a file, an image or a project, and in chat a
 * mention. Where only files can be added, it goes straight to choosing them.
 */
export function AddToMessageMenu({
  disabled,
  label = "Add to this message",
  accept,
  onMention,
  onFiles,
  onProject,
}: {
  disabled: boolean
  /** Accessible name of the button. */
  label?: string
  /** File types offered, or any without it. */
  accept?: string
  /** Starts a mention in the text, where the box has them. It takes the cursor there itself. */
  onMention?: () => void
  onFiles: (files: File[]) => void
  /** Opens the list of projects, where the box takes them. */
  onProject?: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  /** Whether a mention was chosen, which has to wait for the menu to let go of the focus. */
  const mentioning = useRef(false)
  const filesOnly = !onMention && !onProject
  const button = (
    <Button
      type="button"
      variant="ghost"
      size="icon-pill"
      className="hover:bg-foreground/10 aria-expanded:bg-foreground/10 dark:hover:bg-foreground/10"
      disabled={disabled}
      aria-label={label}
      {...(filesOnly ? { onClick: () => input.current?.click() } : {})}
    >
      <HugeiconsIcon icon={PlusIcon} strokeWidth={1.8} />
    </Button>
  )
  return (
    <>
      {/* Not `sr-only`: `Input` keeps its full width under it, which pushes a phone's page wider than its screen. */}
      <Input
        ref={input}
        className="hidden"
        type="file"
        multiple
        accept={accept}
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          // Emptied so that choosing the same file again counts as a change.
          event.target.value = ""
          onFiles(files)
        }}
      />
      {filesOnly ? button : (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
        <DropdownMenuContent
          side="top"
          align="start"
          onCloseAutoFocus={(event) => {
            if (!mentioning.current) return
            mentioning.current = false
            // The cursor goes to the text rather than back to the button.
            event.preventDefault()
            onMention?.()
          }}
        >
          {onMention ? (
            <DropdownMenuItem
              onSelect={() => {
                mentioning.current = true
              }}
            >
              <HugeiconsIcon icon={AtIcon} aria-hidden="true" />
              Mention a lesson, file or lab
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onSelect={() => input.current?.click()}>
            <HugeiconsIcon icon={File01Icon} aria-hidden="true" />
            File or image
          </DropdownMenuItem>
          {onProject ? (
            <DropdownMenuItem onSelect={onProject}>
              <HugeiconsIcon icon={Folder01Icon} aria-hidden="true" />
              Project
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      )}
    </>
  )
}

/** Lists the projects that can be attached. */
export function AttachProjectDialog<Project extends { _id: Id<"projects">; title: string }>({
  open,
  onOpenChange,
  projects,
  attachments,
  onSelect,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The projects to offer, or undefined while they load. */
  projects: readonly Project[] | undefined
  attachments: readonly DraftAttachment[]
  onSelect: (project: Project) => void
}) {
  const full =
    attachments.filter((attachment) => attachment.kind === "project").length >= MAX_PROJECT_ATTACHMENTS
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Attach a project</DialogTitle>
          <DialogDescription>Blitz will read up to eight ready sources from the project.</DialogDescription>
        </DialogHeader>
        <div className="-mx-1 max-h-72 space-y-1 overflow-y-auto p-1">
          {projects === undefined ? (
            <p role="status" className="p-4 text-sm text-muted-foreground">
              Loading projects…
            </p>
          ) : projects.length ? (
            projects.map((project) => {
              const attached = attachments.some((attachment) => attachment.projectId === project._id)
              return (
                <Button
                  key={project._id}
                  type="button"
                  variant="ghost"
                  disabled={attached || full}
                  className="h-auto w-full justify-start gap-3 rounded-xl px-3 py-3 text-left"
                  onClick={() => onSelect(project)}
                >
                  <HugeiconsIcon icon={Folder01Icon} className="size-5 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">{project.title}</span>
                  {attached ? <span className="text-sm text-muted-foreground">Attached</span> : null}
                </Button>
              )
            })
          ) : (
            <p className="p-4 text-sm text-muted-foreground">Create a project in Library, then attach it here.</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
