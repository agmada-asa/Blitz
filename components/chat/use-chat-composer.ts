"use client"

/** Holds the message being written in a chat: its text, attachments, mentions, annotations and dictation. */

import { useEffect, useMemo, useRef, useState, type RefObject } from "react"

import type { ChatCard, ChatLessonContext, ChatPassage } from "@/components/chat/chat-context"
import type { ChatAgentProject } from "@/components/chat/chat-agent-controls"
import {
  useComposerAttachments,
  type DraftAttachment,
} from "@/components/chat/composer-attachments"
import {
  draftMentions,
  mentionAttachment,
  rememberDraft,
  withMention,
  type DraftMention,
} from "@/components/chat/draft-mentions"
import { useDraftAnnotations } from "@/components/chat/use-draft-annotations"
import { useDictation } from "@/components/learn/teach-voice"
import type { Id } from "@/convex/_generated/dataModel"
import { mentionsIn } from "@/lib/chat-mentions"
import { cutText } from "@/lib/cut-text"

/** Longest message the composer holds. */
export const MAX_MESSAGE_LENGTH = 4_000

/** Maximum extracted characters retained for one browser-owned attachment. */
const MAX_ATTACHMENT_TEXT = 48_000

/** The message being written and the ways to change it. */
export type ChatDraft = ReturnType<typeof useChatComposer>

/** What a chat can be opened about, each attached to its first message. */
type ChatSubject = {
  card?: ChatCard
  passage?: ChatPassage
  project?: ChatAgentProject
}

/** Attaches a project, so the message's question searches its material. */
export function projectAttachment(project: ChatAgentProject): DraftAttachment {
  return {
    id: `project:${project._id}`,
    kind: "project",
    label: project.title,
    projectId: project._id,
  }
}

/** Attaches what a new chat was opened about. */
function subjectAttachments({ card, passage, project }: ChatSubject): DraftAttachment[] {
  if (card)
    return [
      {
        id: `card:${card.projectId}:${card.id}`,
        kind: "card",
        label: card.title,
        projectId: card.projectId,
        itemId: card.id,
      },
    ]
  if (passage)
    return [
      {
        id: passage.id,
        kind: "file",
        label: cutText(passage.title, 255),
        text: cutText(passage.text, MAX_ATTACHMENT_TEXT),
      },
      ...(passage.projectTitle
        ? [projectAttachment({ _id: passage.projectId, title: passage.projectTitle })]
        : []),
    ]
  return project ? [projectAttachment(project)] : []
}

/**
 * Keeps the unsent message of the chat on screen.
 *
 * @param options.inputRef - The text field.
 * @param options.subject - What the chat was opened about.
 * @param options.initialPrompt - Unsent text the owning panel offers, which can change while open.
 * @param options.initialDraft - What the learner had typed before the chat opened here, in place of a prompt.
 * @param options.initialMentions - What the names in either text point at.
 * @param options.initialChatId - The chat the owning panel's text belongs to.
 * @param options.uploadProjectId - Project that uploads are saved into, when the chat has one.
 * @param options.keepsUploads - Whether uploads stay the chat's own, whichever project it is in.
 * @param options.lessonQuote - Passage quoted from a lesson, which is ready to be asked about.
 * @param options.lessonDraft - The start of a question asked from search over a lesson.
 * @param options.onDraftEdited - Tells the owning panel what was typed.
 */
export function useChatComposer({
  inputRef,
  subject,
  initialPrompt,
  initialDraft,
  initialMentions,
  initialChatId,
  chatId,
  chatIdRef,
  uploadProjectId,
  keepsUploads,
  lessonQuote,
  lessonDraft,
  onDraftEdited,
  onError,
}: {
  inputRef: RefObject<HTMLTextAreaElement | null>
  subject: ChatSubject
  initialPrompt: string | undefined
  initialDraft?: string
  initialMentions?: readonly DraftMention[]
  initialChatId: Id<"workspaceChats"> | undefined
  chatId: Id<"workspaceChats"> | undefined
  chatIdRef: RefObject<Id<"workspaceChats"> | undefined>
  uploadProjectId: Id<"projects"> | undefined
  keepsUploads: boolean
  lessonQuote: ChatLessonContext["quote"]
  lessonDraft: ChatLessonContext["draft"]
  onDraftEdited: ((text: string) => void) | undefined
  onError: (message: string) => void
}) {
  const [text, setText] = useState(
    () => cutText(initialDraft ?? initialPrompt ?? "", MAX_MESSAGE_LENGTH)
  )
  // A new prompt about the card, after another wrong answer, takes the place of the last one. It never
  // replaces what the learner typed or lands in a different chat opened here.
  const [offeredPrompt, setOfferedPrompt] = useState(initialPrompt)
  /** Whether the composer is empty or still holds the prompt it was given. */
  const untouched =
    !text.trim() || text === cutText(offeredPrompt ?? "", MAX_MESSAGE_LENGTH)
  if (initialPrompt !== offeredPrompt) {
    setOfferedPrompt(initialPrompt)
    if (untouched && chatId === initialChatId)
      setText(cutText(initialPrompt ?? "", MAX_MESSAGE_LENGTH))
  }
  /** Tells the owning panel what is typed about its card or passage, unless another chat is showing. */
  const keep = (value: string): void => {
    if (chatIdRef.current === initialChatId) onDraftEdited?.(value)
  }
  /** Changes the text, telling the owning panel. */
  const write = (value: string): void => {
    setText(value)
    keep(value)
  }

  const files = useComposerAttachments({
    initial: () => subjectAttachments(subject),
    uploadProject: (attached) =>
      keepsUploads
        ? undefined
        : (uploadProjectId ??
          attached.find((attachment) => attachment.kind === "project")?.projectId),
    onError,
  })
  const annotations = useDraftAnnotations()
  // Kept after a name is deleted, so that undoing that mentions it again. A side pane's text can
  // come from one closed earlier, and so can what it mentions.
  const [picked, setPicked] = useState<readonly DraftMention[]>(
    () => initialMentions ?? draftMentions(text)
  )
  /** What the text mentions now. */
  const mentions = useMemo(() => mentionsIn(text, picked), [text, picked])
  /** Stands for this composer among the unsent messages remembered. */
  const [draftKey] = useState(() => ({}))
  useEffect(() => rememberDraft(draftKey, text, mentions), [draftKey, text, mentions])

  // A spoken question joins whatever was typed before it, filling in live as it is spoken,
  // ready to edit or send. Each update is the whole dictation so far, so it replaces the last.
  const dictationBase = useRef<string | null>(null)
  const dictation = useDictation((spoken, final) => {
    dictationBase.current ??= text.trim()
    const base = dictationBase.current
    write(base ? `${base} ${spoken}` : spoken)
    if (final) dictationBase.current = null
  })
  useEffect(() => {
    if (dictation.state === "idle") dictationBase.current = null
  }, [dictation.state])
  // Typing over a lesson's words quotes them and starts the question, after anything already here.
  const lessonQuoteId = lessonQuote?.id
  const quoteTyped = lessonQuote?.typed
  const [startedQuoteId, setStartedQuoteId] = useState<string>()
  if (lessonQuoteId !== startedQuoteId) {
    setStartedQuoteId(lessonQuoteId)
    if (quoteTyped)
      setText((current) => (current.trim() ? `${current.trimEnd()} ${quoteTyped}` : quoteTyped))
  }
  // The start of a question from search goes there too, with what it names.
  const lessonDraftId = lessonDraft?.id
  const [startedDraftId, setStartedDraftId] = useState<number>()
  if (lessonDraftId !== startedDraftId) {
    setStartedDraftId(lessonDraftId)
    if (lessonDraft) {
      setText((current) => (current.trim() ? `${current.trimEnd()} ${lessonDraft.text}` : lessonDraft.text))
      setPicked((current) => lessonDraft.mentions.reduce(withMention, current))
    }
  }
  // Either is ready for its question straight away.
  useEffect(() => {
    const field = inputRef.current
    if (!(lessonQuoteId || lessonDraftId) || !field) return
    field.focus()
    if (quoteTyped || lessonDraftId) field.setSelectionRange(field.value.length, field.value.length)
  }, [inputRef, lessonDraftId, lessonQuoteId, quoteTyped])

  return {
    text,
    /** Reads the field itself, for callbacks that outlive the render that started them. */
    readText: (): string => inputRef.current?.value ?? "",
    /** Changes the text without telling the owning panel, for text that isn't about its subject. */
    setText,
    keep,
    write,
    untouched,
    files,
    mentions,
    /** Makes a name in the text mean what was picked from the list. */
    addMention: (mention: DraftMention): void => setPicked((current) => withMention(current, mention)),
    /** Forgets what was picked, once its text is sent. */
    clearMentions: (): void => setPicked([]),
    /** Everything that goes with the text: what is attached, then what it mentions. */
    carried: [...files.attachments, ...mentions.map(mentionAttachment)],
    annotations,
    dictation,
    /** Moves the cursor into the text. */
    focus: (): void => inputRef.current?.focus(),
    /** Drops what the message carries, letting go of image previews. */
    clearContext: (): void => {
      files.revokePreviews()
      files.setAttachments([])
      annotations.clear()
    },
  }
}
