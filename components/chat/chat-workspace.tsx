"use client"

/** Owns persisted Blitz chat selection, streaming, and mixed-context attachments. */
import { TalkButton, useVoiceSession, VoiceBar, VoiceError, voiceCutNote } from "@/components/voice/voice-conversation"

import {
  Archive02Icon,
  ArrowDown01Icon,
  CheckUnread01Icon,
  Download01Icon,
  Delete02Icon,
  File01Icon,
  Folder01Icon,
  Menu01Icon,
  MoreHorizontalIcon,
  PauseIcon,
  PencilEdit02Icon,
  Pin02Icon,
  PlayIcon,
  PlusIcon,
  SendIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useMutation, useQuery } from "convex/react"
import Link from "next/link"
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react"

import {
  ChatHistory,
  type ChatHistoryItem,
} from "@/components/chat/chat-history"
import { ArchivedChatsDialog } from "@/components/chat/archived-chats-dialog"
import {
  NewChatDialog,
  type NewChatProject,
} from "@/components/chat/new-chat-dialog"
import { AgentRequestPanel } from "@/components/chat/agent-request-panel"
import {
  ChatAgentControls,
  type ChatAgentAutonomy,
  type ChatAgentProject,
  readCachedAgentAutonomy,
  useCachedAgentAutonomy,
  writeCachedAgentAutonomy,
} from "@/components/chat/chat-agent-controls"
import { AnnotatedAssistantMessage } from "@/components/chat/annotated-assistant-message"
import { ExportChatDialog } from "@/components/chat/export-chat-dialog"
import {
  ChatManagementDialogs,
  useChatManagement,
} from "@/components/chat/chat-management"
import {
  AnnotationAttachmentChip,
  AttachmentChip,
  QuotedPassage,
  UserMessageBody,
} from "@/components/chat/chat-message-chips"
import {
  DictationButton,
  DictationStatus,
  useDictation,
} from "@/components/learn/teach-voice"
import { InteractiveBlocksProvider } from "@/components/ui/interactive-blocks"
import type { LabBlock } from "@/lib/interactive-blocks"
import { MessageActions } from "@/components/chat/message-actions"
import {
  ContinuedWithNote,
  ProviderHandoffOffer,
} from "@/components/chat/provider-handoff-offer"
import { type FloatingAnnotation } from "@/components/chat/floating-annotation-chip"
import { ReplyModelName, ReplyModelPicker } from "@/components/chat/reply-model-picker"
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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { type ChatAnnotation } from "@/components/ui/markdown"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  SourcePane,
  type SourceSelection,
} from "@/components/chat/source-pane"
import { ThoughtTrace } from "@/components/chat/thought-trace"
import { TurnNotices } from "@/components/chat/turn-notices"
import { Textarea } from "@/components/ui/textarea"
import { ArrowLeftIcon, CancelIcon, LoadingIcon } from "@/components/ui/icon"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import {
  getCachedQuizAnswers,
  getServerQuizAnswers,
  saveQuizAnswer,
  subscribeToQuizAnswers,
} from "@/lib/client/chat-quiz-answers"
import { gradeQuizAnswer, type QuizBlock } from "@/lib/interactive-blocks"
import {
  EXPLAIN_PASSAGE_MESSAGE,
  LESSON_SECTION_LABEL_PREFIX,
} from "@/lib/lesson-passage"
import {
  type AgentRequest,
  type AgentRequestSubmission,
} from "@/lib/agent-request"
import { cn, messageForError } from "@/lib/utils"
import { resolveAiProvider } from "@/lib/ai-model-settings"
import { providerThreadFeatures } from "@/lib/provider-thread-features"
import type { TurnNotice } from "@/lib/turn-notices"
import type { ProviderActivityEvent } from "@/lib/provider-activity"
import { isHandoffReason } from "@/lib/provider-handoff"
import {
  clipboardImageFiles,
  droppedFiles,
} from "@/lib/client/chat-composer-input"
import { newChatFolderId } from "@/lib/chat-folder"
import { openChatAgent } from "@/lib/client/open-chat-agent"
import { openChats, sidePaneChats } from "@/lib/client/chat-presence"
import {
  canSendWatched,
  combineQueued,
  createMessageQueue,
  type QueuedMessage,
} from "@/lib/client/queued-chat-messages"
import {
  agentRequestFromValue,
  readChatEvents,
} from "@/lib/client/workspace-chat-events"

/** Openers offered on a new chat; pressing one puts it in the composer to edit or send. */
const NEW_CHAT_SUGGESTIONS = [
  "What should I study next?",
  "Explain a topic",
  "Plan my week",
] as const

/** Sent by the Quiz me action; the reply uses interactive quiz blocks. */
const QUIZ_ME_MESSAGE =
  "Quiz me on this: ask three questions that check I understood the key ideas, then tell me what to review."

/** Maximum project collections accepted with one message. */
const MAX_PROJECT_ATTACHMENTS = 3
/** Maximum extracted characters retained for one browser-owned attachment. */
const MAX_ATTACHMENT_TEXT = 48_000

/** One unsent card, project, file, or public link shown above the composer. */
type DraftAttachment = {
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
}

/** MIME types that can be previewed and delivered as native provider images. */
const IMAGE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
])

/**
 * Returns whether the open list of chats takes the conversation's place: on a
 * phone it is a page of its own, while a computer shows them side by side and
 * an embedded chat opens the list in a dialog.
 */
function listCoversChat(embedded: boolean): boolean {
  return !embedded && window.matchMedia("(max-width: 767px)").matches
}

/** Returns whether a browser file is a supported native image attachment. */
function isImageFile(file: File): boolean {
  return IMAGE_MIME_TYPES.has(file.type.toLowerCase())
}

/** Initial conversation or study context, with optional embedded panel behavior. */
type ChatWorkspaceProps = {
  initialChatId?: Id<"workspaceChats">
  initialCard?: ChatCard
  /** Selected transcript text attached to a fresh project chat. */
  initialPassage?: ChatPassage
  /** Unsent prompt about the card. A new one, while this is open, replaces it unless the learner typed something else. */
  initialPrompt?: string
  initialProject?: ChatAgentProject
  /** Removes the full-page history rail and fits chat inside another panel. */
  embedded?: boolean
  /** Whether an embedded chat is on screen, rather than behind the panel's other tab. */
  showing?: boolean
  /** Lets an owning panel open citations in its own source tab. */
  onOpenSource?: (selection: SourceSelection) => void
  /** The lesson this chat sits beside, when it is a Teach screen's side chat. */
  lesson?: ChatLessonContext
  /** Another view's first message about this card or passage is still starting its chat, so nothing is sent here. */
  cardChatStarting?: boolean
  /** The first message about a card or passage went out (`true`), then saved its chat or failed (`false`). */
  onCardChatStarting?: (starting: boolean) => void
  /** A message reached the card's or passage's chat, saving it if it was new, so the owning panel can reopen it later. */
  onCardChatStarted?: (chatId: Id<"workspaceChats">) => void
  /** The chat on screen was deleted, here or elsewhere, so the owning panel can stop reopening it. */
  onChatDeleted?: (chatId: Id<"workspaceChats">) => void
  /** The learner typed about the card or passage, so the owning panel can keep their words; empty once they are sent. */
  onDraftEdited?: (text: string) => void
  /** Puts a close button on the title row, when the owning panel has no header of its own. */
  onClose?: () => void
}

/** What a Teach screen's side chat knows about the lesson beside it. */
export type ChatLessonContext = {
  /** Module the side chat belongs to; its sources ground the answers. */
  projectId: Id<"projects">
  /** Passage quoted into the composer, sent with the next message. */
  quote?: { id: string; messageId: string; text: string }
  /** The section being read, attached the first time a question touches it. */
  section?: { title: string; text: string }
  /** The quote was sent or removed. */
  onQuoteCleared: () => void
  /** A new chat was saved, so the lesson can reopen it next time. */
  onChatStarted: (chatId: Id<"workspaceChats">) => void
  /**
   * A suggested question picked under a lesson section, sent here once the chat is free; a new id
   * is a new question. Suggestions are asked here rather than in the lesson, which holds only
   * lesson content.
   */
  ask?: { id: number; text: string } | null
  /**
   * The suggested question was sent, or couldn't be, in which case it is left in the composer.
   * Either way it is settled, and a reopened panel never sends it again.
   */
  onAsked?: (id: number, sent: boolean) => void
  /** A Teach voice lesson asking questions here: the lesson owns the microphone and reads answers. */
  voice?: LessonVoice
}

/** Spoken questions from a Teach voice lesson. The lesson reads their answers from the saved chat. */
export type LessonVoice = {
  /** A spoken question not yet sent; a new id is a new question. */
  ask: { id: number; text: string; note: string } | null
  /**
   * The question was sent, with the messages already in the chat, whose replies aren't its answer;
   * or it couldn't be. A reopened panel never sends it again.
   */
  onAsked: (id: number, sent: boolean, before?: string[]) => void
  /** The voice bar, shown in place of the composer while voice is on. */
  bar: ReactNode
}

/**
 * Text supplied as inline context: selected recording passages, or a topic or
 * exam question that has no learning item to attach as a card.
 */
export type ChatPassage = {
  /** Stable selection identity used to reset the panel when passages change. */
  id: string
  /** Project that owns the passage and the saved conversation. */
  projectId: Id<"projects">
  /** Name shown on the context attachment, such as a recording's title and timestamps. */
  title: string
  /** The text itself; the composer retains up to 48,000 characters. */
  text: string
  /** The project's title, which attaches the project too, so each question searches its material. */
  projectTitle?: string
  /** Unsent message the new chat's composer starts with, for the learner to edit or send. */
  prompt?: string
  /** Chat already started about this passage, reopened instead of starting another. */
  chatId?: Id<"workspaceChats">
  /** The passage's first message is on its way from a pane since closed, so another can't start a second chat. */
  starting?: boolean
  /** The passage's first message was sent, then either saved a chat or failed. */
  onChatStarting?: (starting: boolean) => void
  /** A message reached the passage's chat; the first one saves it, so the page can pass it back as `chatId`. */
  onChatStarted?: (chatId: Id<"workspaceChats">) => void
  /** The chat on screen was deleted, so the page stops passing it back as `chatId`. */
  onChatDeleted?: (chatId: Id<"workspaceChats">) => void
  /** The learner changed the unsent message, which the page can pass back as `prompt`. */
  onDraftEdited?: (text: string) => void
}

/** Optional overrides for standard, edited, and continued chat submissions. */
type SendMessageOptions = {
  spoken?: boolean
  /** Context for the model about the last spoken reply; never shown or saved as the learner's words. */
  voiceNote?: string
  message?: string
  chatId?: Id<"workspaceChats">
  continuationOf?: Id<"workspaceChatMessages">
  steeringPrompt?: string
  attachments?: DraftAttachment[]
  annotations?: FloatingAnnotation[]
  /** Sent from the queue, not the composer, whose text is left alone. */
  fromQueue?: boolean
  /** Project this chat gets full access to from this message on, to build a lab in. */
  buildIn?: Id<"projects">
}

/** In-flight queued message waiting to send once the active response finishes. */
type QueuedChatMessage = QueuedMessage<DraftAttachment, FloatingAnnotation>

/** Follow-ups waiting in every chat, shared so a reopened pane finds its own. */
const queuedMessages = createMessageQueue<QueuedChatMessage>()

/**
 * One reply this workspace is streaming. Replies are tracked per chat so the
 * learner can open another chat, or start a new one, while a reply generates.
 */
type InFlightReply = {
  /** Saved chat receiving the reply; unset until a new chat's first turn starts. */
  chatId?: Id<"workspaceChats">
  /** View that sent the reply, used to match a new chat before it is saved. */
  view: number
  controller: AbortController
  /** Set when the learner pauses or steers, so the abort is not reported as an error. */
  pausedByUser: boolean
  promise?: Promise<boolean>
}

/**
 * Finds the reply streaming into one chat, or into the unsaved chat of one view.
 *
 * @param replies - Replies currently in flight.
 * @param chatId - Visible saved chat, or undefined for a new chat.
 * @param view - Visible view number; distinguishes successive new chats.
 * @returns The matching reply, if any.
 */
function replyForView(
  replies: readonly InFlightReply[],
  chatId: Id<"workspaceChats"> | undefined,
  view: number
): InFlightReply | undefined {
  return replies.find((reply) =>
    reply.chatId ? reply.chatId === chatId : !chatId && reply.view === view
  )
}

/** Card identity shown while a new card chat waits for its first question. */
type ChatCard = {
  id: Id<"learningItems">
  projectId: Id<"projects">
  title: string
  sourceLabel: string
}

/** Converts a card deep link into a locked draft attachment for a new chat. */
function draftAttachmentForCard(card: ChatCard): DraftAttachment {
  return {
    id: `card:${card.projectId}:${card.id}`,
    kind: "card",
    label: card.title,
    projectId: card.projectId,
    itemId: card.id,
  }
}

/** Formats a message creation time as a local 24-hour clock value. */
function formatMessageTime(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(timestamp)
}

/** Copies text on localhost and LAN browsers that lack the async Clipboard API. */
async function writeClipboardText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return
    } catch {
      // LAN HTTP pages may expose the API but reject writes as an insecure context.
    }
  }
  const textarea = document.createElement("textarea")
  textarea.value = text
  textarea.setAttribute("readonly", "")
  textarea.style.position = "fixed"
  textarea.style.opacity = "0"
  document.body.appendChild(textarea)
  textarea.select()
  const copied = document.execCommand("copy")
  textarea.remove()
  if (!copied) throw new Error("Clipboard access is unavailable")
}

/** Subscribes to platform changes (static across browser runtime). */
function subscribeToPlatform() {
  return () => {}
}

/** Reads whether the client platform is macOS or iOS. */
function getPlatformIsMac(): boolean {
  return typeof navigator !== "undefined"
    ? /(Mac|iPhone|iPod|iPad)/i.test(navigator.platform || navigator.userAgent)
    : true
}

/** Default snapshot for server rendering (Mac desktop default). */
function getServerPlatformIsMac(): boolean {
  return true
}

/** Displays saved chat history beside the active conversation and composer. */
export function ChatWorkspace({
  initialChatId,
  initialCard,
  initialPassage,
  initialPrompt,
  initialProject,
  embedded = false,
  showing = true,
  onOpenSource,
  lesson,
  cardChatStarting = false,
  onCardChatStarting,
  onCardChatStarted,
  onChatDeleted,
  onDraftEdited,
  onClose,
}: ChatWorkspaceProps) {
  const projects = useQuery(api.projects.listProjects)
  const modelSettings = useQuery(api.settings.get)
  const chats = useQuery(api.workspaceChats.list, { archived: false }) as
    ChatHistoryItem[] | undefined
  const archivedChats = useQuery(api.workspaceChats.list, {
    archived: true,
  }) as ChatHistoryItem[] | undefined
  const archivedCount = archivedChats?.length ?? 0
  const fileInputRef = useRef<HTMLInputElement>(null)
  /** Scrolls the messages, with the composer floating over its bottom edge. */
  const conversationRef = useRef<HTMLDivElement>(null)
  /** The side pane's own area, which the chat list opens in the middle of. */
  const [pane, setPane] = useState<HTMLElement | null>(null)
  /** Replies in flight, read synchronously by stream callbacks. */
  const inFlightRepliesRef = useRef<InFlightReply[]>([])
  const [inFlightReplies, setInFlightReplies] = useState<InFlightReply[]>([])
  /** Increments whenever the visible chat changes, including between new chats. */
  const viewRef = useRef(0)
  const [view, setView] = useState(0)
  const manuallyMarkedUnreadRef = useRef<Id<"workspaceChats"> | undefined>(
    undefined
  )
  /** Blocks a second upload batch before the uploading state re-renders. */
  const uploadingFilesRef = useRef(false)
  /** Whether the draft chat's project was chosen through the working project control. */
  const draftProjectFromWorkingRef = useRef(false)
  /** Names this view's unsaved chats in the queue, which have no chat ID yet. */
  const composerId = useId()
  /** Whether this view is still mounted; its replies can outlive it. */
  const mountedRef = useRef(false)
  /** The last reply the learner paused here, which holds a follow-up queued before it stops. */
  const pausedReplyRef = useRef<string | undefined>(undefined)
  const [dismissedContinuationId, setDismissedContinuationId] = useState<string>()
  const [showScrollToBottom, setShowScrollToBottom] = useState(false)
  const isMac = useSyncExternalStore(
    subscribeToPlatform,
    getPlatformIsMac,
    getServerPlatformIsMac
  )
  // Chat quizzes are graded here and cached in this browser so a reload keeps them answered.
  const quizAnswers = useSyncExternalStore(
    subscribeToQuizAnswers,
    getCachedQuizAnswers,
    getServerQuizAnswers
  )
  const branchChat = useMutation(api.workspaceChats.branch)
  const createProject = useMutation(api.projects.createProject)
  const setChatUnread = useMutation(api.workspaceChats.setUnread)
  const assignChatProject = useMutation(api.workspaceChats.assignProject)
  const [activeChatId, setActiveChatId] = useState<
    Id<"workspaceChats"> | undefined
  >(initialCard || initialPassage ? undefined : initialChatId)
  /** Visible chat, read by stream callbacks that outlive the render that started them. */
  const activeChatIdRef = useRef(activeChatId)
  /** The follow-up waiting in the visible chat. */
  const queuedMessage = useSyncExternalStore(
    queuedMessages.subscribe,
    () => queuedMessages.get(activeChatId ?? `${composerId}:${view}`),
    () => undefined
  )
  // Lets notifications and a closed view's reply know this chat is open, and whether it can be seen.
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  useEffect(
    () => (activeChatId ? openChats.enter(activeChatId) : undefined),
    [activeChatId]
  )
  useEffect(
    () =>
      activeChatId && embedded && showing
        ? sidePaneChats.enter(activeChatId)
        : undefined,
    [activeChatId, embedded, showing]
  )
  /** The chat a new chat's first message just created, so following it keeps voice on. */
  const createdChatIdRef = useRef<Id<"workspaceChats"> | undefined>(undefined)
  /** Folder the next new chat's agent was opened in, until its first message takes it. */
  const agentFolderRef = useRef<string | undefined>(undefined)
  const activeChat = useQuery(
    api.workspaceChats.get,
    activeChatId ? { chatId: activeChatId } : "skip"
  )
  const deletedChatId = activeChat === null ? activeChatId : undefined
  // Covers a chat deleted in another tab or on the Chat page too, when this panel reopens it.
  useEffect(() => {
    if (deletedChatId) onChatDeleted?.(deletedChatId)
  }, [deletedChatId, onChatDeleted])
  // Units a chat quiz can be saved to, and the quizzes already saved.
  const quizTargets = useQuery(
    api.practice.chatQuizTargets,
    activeChatId ? { chatId: activeChatId } : "skip"
  )
  const [attachments, setAttachments] = useState<DraftAttachment[]>(() =>
    initialCard
      ? [draftAttachmentForCard(initialCard)]
      : initialPassage
        ? [
            {
              id: initialPassage.id,
              kind: "file",
              label: initialPassage.title.slice(0, 255),
              text: initialPassage.text.slice(0, MAX_ATTACHMENT_TEXT),
            },
            ...(initialPassage.projectTitle
              ? [
                  {
                    id: `project:${initialPassage.projectId}`,
                    kind: "project" as const,
                    label: initialPassage.projectTitle,
                    projectId: initialPassage.projectId,
                  },
                ]
              : []),
          ]
        : initialProject
          ? [
              {
                id: `project:${initialProject._id}`,
                kind: "project",
                label: initialProject.title,
                projectId: initialProject._id,
              },
            ]
          : []
  )
  const [draft, setDraft] = useState(() => initialPrompt?.slice(0, 4_000) ?? "")
  // A new prompt about the card, after another wrong answer, takes the place of the last one. It never
  // replaces what the learner typed or lands in a different chat opened here.
  const [offeredPrompt, setOfferedPrompt] = useState(initialPrompt)
  /** Whether the composer is empty or still holds the prompt it was given. */
  const draftUntouched = !draft.trim() || draft === offeredPrompt?.slice(0, 4_000)
  if (initialPrompt !== offeredPrompt) {
    setOfferedPrompt(initialPrompt)
    if (draftUntouched && activeChatId === initialChatId)
      setDraft(initialPrompt?.slice(0, 4_000) ?? "")
  }
  /** Tells the owning panel what is typed about its card or passage, unless another chat is showing. */
  const keepDraft = (text: string): void => {
    if (activeChatIdRef.current === initialChatId) onDraftEdited?.(text)
  }
  const [draftAnnotations, setDraftAnnotations] = useState<
    FloatingAnnotation[]
  >([])
  const [expandedAnnotationId, setExpandedAnnotationId] = useState<
    string | undefined
  >()
  const [savingReplySettings, setSavingReplySettings] = useState(false)
  const [messageActionId, setMessageActionId] = useState<string>()
  const [copiedMessageId, setCopiedMessageId] = useState<string>()
  const [editingMessageId, setEditingMessageId] = useState<string>()
  const [editDraft, setEditDraft] = useState("")
  const [error, setError] = useState("")
  /**
   * Whether the list of chats is open: a dialog in an embedded chat, and a page of its own on a
   * phone, where Chat starts unless a link opened something in particular.
   */
  const [historyOpen, setHistoryOpen] = useState(
    !embedded && !initialChatId && !initialCard && !initialPassage && !initialPrompt && !initialProject
  )
  const [uploadingFiles, setUploadingFiles] = useState(false)
  const [draggingFiles, setDraggingFiles] = useState(false)
  const [sourceSelection, setSourceSelection] = useState<{
    chatId: Id<"workspaceChats">
    messageId: Id<"workspaceChatMessages">
    citationId: string
  }>()
  const [exportDialogOpen, setExportDialogOpen] = useState(false)
  const [archivedDialogOpen, setArchivedDialogOpen] = useState(false)
  const chatManagement = useChatManagement({
    chats,
    archivedChats,
    activeChatId,
    manuallyMarkedUnreadRef,
    onError: setError,
    onActiveChatDeleted: () => {
      showView(undefined)
      if (!embedded) setHistoryOpen(true)
      // Clearing the view can beat the deleted chat's query, so say it here as well.
      if (activeChatId) onChatDeleted?.(activeChatId)
    },
  })
  const cachedAgentAutonomy = useCachedAgentAutonomy()
  const [agentAutonomy, setAgentAutonomy] = useState<
    ChatAgentAutonomy | undefined
  >(undefined)
  const [agentInstructions, setAgentInstructions] = useState("")
  const [agentPlanFirst, setAgentPlanFirst] = useState(false)
  const [workingProjectId, setWorkingProjectId] = useState<
    Id<"projects"> | undefined
  >(
    initialCard?.projectId ??
      initialPassage?.projectId ??
      lesson?.projectId ??
      initialProject?._id
  )
  const [agentSettingsTouched, setAgentSettingsTouched] = useState(false)
  const [streamAgentRequests, setStreamAgentRequests] = useState<
    Record<string, { request: AgentRequest; messageId: string }>
  >({})
  const [streamProviderEvents, setStreamProviderEvents] = useState<
    ProviderActivityEvent[]
  >([])
  const [approvalBusy, setApprovalBusy] = useState<string>()
  const [projectDialogOpen, setProjectDialogOpen] = useState(false)
  const [newChatDialogOpen, setNewChatDialogOpen] = useState(false)
  const [newChatProjectId, setNewChatProjectId] = useState<
    Id<"projects"> | undefined
  >(
    initialCard?.projectId ??
      initialPassage?.projectId ??
      lesson?.projectId ??
      initialProject?._id
  )
  const composerRef = useRef<HTMLTextAreaElement>(null)
  // A spoken question joins whatever was typed before it, filling in live as it is spoken,
  // ready to edit or send. Each update is the whole dictation so far, so it replaces the last.
  const dictationBase = useRef<string | null>(null)
  const dictation = useDictation((text, final) => {
    dictationBase.current ??= draft.trim()
    const base = dictationBase.current
    const dictated = base ? `${base} ${text}` : text
    setDraft(dictated)
    keepDraft(dictated)
    if (final) dictationBase.current = null
  })
  useEffect(() => {
    if (dictation.state === "idle") dictationBase.current = null
  }, [dictation.state])
  const lessonQuoteId = lesson?.quote?.id
  // A newly quoted passage is ready for its question straight away.
  useEffect(() => {
    if (lessonQuoteId) composerRef.current?.focus()
  }, [lessonQuoteId])
  const persistedAttachments = activeChat?.attachments ?? []
  // The project the chat belongs to goes without a chip; only cards and other attached projects get one.
  const homeProjectId = activeChat?.projectId ?? newChatProjectId
  /** Cards and projects the chat already holds, named under its title. */
  const contextualAttachments = persistedAttachments.filter(
    (attachment, index, all) =>
      (attachment.kind === "card" || attachment.kind === "project") &&
      !(attachment.kind === "project" && attachment.projectId === homeProjectId) &&
      all.findIndex(
        (candidate) =>
          candidate.kind === attachment.kind &&
          (candidate.itemId ?? candidate.projectId) ===
            (attachment.itemId ?? attachment.projectId)
      ) === index
  )
  const messages = activeChat?.messages ?? []
  const userClientMessageIds = useMemo(
    () =>
      new Set(
        (activeChat?.messages ?? [])
          .filter((m) => m.role === "user" && m.clientMessageId)
          .map((m) => m.clientMessageId as string)
      ),
    [activeChat?.messages]
  )
  const hasOrphanPersistedAttachments =
    persistedAttachments.length > 0 &&
    !messages.some((m) => m.role === "user")
  /** Saved files and links with no message to sit on, shown above the composer. */
  const orphanAttachments = hasOrphanPersistedAttachments
    ? persistedAttachments.filter(
        (attachment) =>
          attachment.kind !== "card" && attachment.kind !== "project"
      )
    : []
  /**
   * Everything the next message takes with it, a card included, shown in the composer. The Chat
   * page also shows the project a new chat will belong to, since that can still be changed.
   */
  const unsentAttachments = attachments.filter(
    (attachment) =>
      !(attachment.kind === "project" && attachment.projectId === homeProjectId) ||
      (!embedded && !activeChatId)
  )
  const latestMessage = messages[messages.length - 1]
  const continuableMessage =
    latestMessage?.role === "assistant" &&
    latestMessage.status === "failed" &&
    Boolean(latestMessage.content) &&
    dismissedContinuationId !== latestMessage.id
      ? latestMessage
      : undefined
  const sentAnnotations = messages.flatMap((m) =>
    m.role === "user" && "annotations" in m && Array.isArray(m.annotations)
      ? (m.annotations as FloatingAnnotation[])
      : []
  )
  const allChatAnnotations: ChatAnnotation[] = [
    ...sentAnnotations.map((a, index) => ({
      id: a.id,
      number: a.number ?? index + 1,
      messageId: a.messageId,
      selectedText: a.selectedText,
      note: a.note,
      createdAt: a.createdAt,
    })),
    ...draftAnnotations.map((a) => ({
      id: a.id,
      number: a.number,
      messageId: a.messageId,
      selectedText: a.selectedText,
      note: a.note,
      createdAt: a.createdAt,
    })),
  ]

  /**
   * Grades a chat quiz answer locally and caches it for the reply, so the
   * quiz reloads in its answered state.
   * @returns Whether the answer was correct.
   */
  const answerQuiz = useCallback(
    async (messageId: string, block: QuizBlock, selectedOptionIds: string[]) => {
      const correct = gradeQuizAnswer(block, selectedOptionIds)
      saveQuizAnswer(messageId, block.id, { selectedOptionIds, correct })
      return { correct }
    },
    []
  )

  /**
   * Saves quizzes from one reply to a unit's question bank through the
   * server route, which re-reads them from the saved reply.
   * @throws When the route refuses or the request fails, so the quiz shows a retryable error.
   */
  const saveQuizzes = useCallback(
    async (messageId: string, quizIds: string[], unitId: string) => {
      if (!activeChatId) throw new Error("No chat is open")
      const response = await fetch("/api/practice/save-quiz", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: activeChatId, messageId, unitId, quizIds }),
      })
      if (!response.ok) throw new Error("The question could not be saved")
    },
    [activeChatId]
  )

  /**
   * Builds the save options for one reply's quizzes, or nothing when the
   * chat has no module or the reply is not finished.
   */
  const quizSavingFor = (message: { id: string; status: string; content: string }) =>
    quizTargets && message.status === "completed" && message.content.includes("```quiz")
      ? {
          projectId: String(quizTargets.projectId),
          units: quizTargets.units.map((unit) => ({ id: String(unit.id), title: unit.title })),
          defaultUnitId: String(quizTargets.defaultUnitId),
          saved: Object.fromEntries(
            Object.entries(quizTargets.saved[message.id] ?? {}).map(([quizId, entry]) => [
              quizId,
              { unitId: String(entry.unitId), unitTitle: entry.unitTitle },
            ])
          ),
          onSave: (quizIds: string[], unitId: string) =>
            saveQuizzes(message.id, quizIds, unitId),
        }
      : undefined

  /** Creates a new draft annotation anchored to the selected text on an assistant reply. */
  const addAnnotation = useCallback(
    (messageId: string, selectedText: string): void => {
      const id = crypto.randomUUID()
      const now = Date.now()
      setDraftAnnotations((prev) => {
        const cleaned = prev.filter((item) => item.note.trim().length > 0)
        return [
          ...cleaned.map((item, index) => ({
            ...item,
            number: index + 1,
          })),
          {
            id,
            number: cleaned.length + 1,
            messageId,
            selectedText,
            note: "",
            createdAt: now,
            isDraft: true,
          },
        ]
      })
      setExpandedAnnotationId(id)
    },
    [setDraftAnnotations, setExpandedAnnotationId]
  )

  /** Saves an edited note for one draft annotation, or deletes it if the note is empty. */
  const saveAnnotation = (id: string, note: string): void => {
    const trimmed = note.trim()
    if (!trimmed) {
      deleteAnnotation(id)
      return
    }
    setDraftAnnotations((prev) =>
      prev.map((item) => (item.id === id ? { ...item, note: trimmed } : item))
    )
    setExpandedAnnotationId(undefined)
  }

  /** Deletes one draft annotation and renumbers remaining draft annotations. */
  const deleteAnnotation = (id: string): void => {
    setDraftAnnotations((prev) => {
      const filtered = prev.filter((item) => item.id !== id)
      return filtered.map((item, index) => ({
        ...item,
        number: index + 1,
      }))
    })
    setExpandedAnnotationId((current) => (current === id ? undefined : current))
  }

  /** Toggles expansion of one floating annotation chip. */
  const toggleExpandAnnotation = (id: string): void => {
    setExpandedAnnotationId((current) => (current === id ? undefined : id))
  }
  const lastMessageContent = messages.at(-1)?.content
  const selectedProject = attachments.find(
    (attachment) => attachment.kind === "project" && attachment.projectId
  )
  const selectedCard = attachments.find(
    (attachment) => attachment.kind === "card" && attachment.itemId
  )
  const contextualCard =
    selectedCard ??
    persistedAttachments.find(
      (attachment) => attachment.kind === "card" && attachment.itemId
    )
  const contextualProject =
    selectedProject ??
    persistedAttachments.find(
      (attachment) => attachment.kind === "project" && attachment.projectId
    )
  const contextProjectId =
    contextualCard?.projectId ??
    contextualProject?.projectId ??
    activeChat?.projectId ??
    newChatProjectId
  /** Whether the Chat page shows a chat that hasn't been started, about nothing in particular. */
  const newChatPage = !embedded && !activeChatId && !contextualCard
  // Only a reply streaming into the visible chat makes this composer busy.
  const sending = Boolean(replyForView(inFlightReplies, activeChatId, view))
  const isStreaming = sending || activeChat?.status === "running"
  /** A pane closed since sent the card's question; its chat opens here once it is saved. */
  const startingElsewhere = cardChatStarting && !activeChatId && !sending
  const isRunning =
    startingElsewhere ||
    uploadingFiles ||
    sending ||
    activeChat?.status === "running" ||
    savingReplySettings ||
    Boolean(messageActionId)
  const persistedAgentRequestEntry =
    activeChat?.status === "running"
      ? messages.reduceRight<
          { request: AgentRequest; messageId: string } | undefined
        >((found, message) => {
          if (
            found ||
            message.role !== "assistant" ||
            message.status !== "running"
          )
            return found
          const request = agentRequestFromValue(
            "agentApproval" in message ? message.agentApproval : undefined
          )
          return request?.status === "pending"
            ? { request, messageId: message.id }
            : found
        }, undefined)
      : undefined
  const liveAgentRequestEntry = Object.values(streamAgentRequests).at(-1)
  const composerAgentRequestEntry =
    liveAgentRequestEntry ?? persistedAgentRequestEntry
  const visibleComposerRequest = activeChatId
    ? composerAgentRequestEntry
    : undefined
  const canAttachProject =
    attachments.filter((attachment) => attachment.kind === "project").length <
      MAX_PROJECT_ATTACHMENTS
  const activeChatTarget =
    chats?.find((chat) => chat.id === activeChatId) ??
    archivedChats?.find((chat) => chat.id === activeChatId)

  const persistedAgentSettings = activeChat as
    | (typeof activeChat & {
        agentAutonomy?: ChatAgentAutonomy
        agentInstructions?: string
        workingProjectId?: Id<"projects">
        agentPlanFirst?: boolean
      })
    | null
    | undefined
  const effectiveAgentAutonomy = agentSettingsTouched
    ? (agentAutonomy ?? cachedAgentAutonomy)
    : (persistedAgentSettings?.agentAutonomy ??
      agentAutonomy ??
      cachedAgentAutonomy)
  const effectiveAgentInstructions = agentSettingsTouched
    ? agentInstructions
    : (persistedAgentSettings?.agentInstructions ?? agentInstructions)
  const effectiveWorkingProjectId = agentSettingsTouched
    ? workingProjectId
    : (persistedAgentSettings?.workingProjectId ?? workingProjectId)
  const effectivePlanFirst = agentSettingsTouched
    ? agentPlanFirst
    : (persistedAgentSettings?.agentPlanFirst ?? agentPlanFirst)
  // A chat keeps the provider of its first reply (or the one it was handed
  // to); a new chat uses the reply provider from Settings. Plan first only
  // shows where that provider has a plan mode.
  const turnProviderId = activeChat?.messages.length
    ? activeChat.providerId
    : resolveAiProvider(modelSettings, "replyProvider")
  const canPlanFirst = providerThreadFeatures(turnProviderId).planMode

  /**
   * Files the chat under a newly chosen working project so history groups it there.
   *
   * A saved general chat moves immediately; a chat that already belongs to a
   * project keeps it. A draft chat follows the working project unless a card or
   * project link already chose its project, or a file was uploaded into the
   * project it follows (that file must stay with its owning project).
   *
   * @param projectId - The newly selected working project, or undefined for none.
   */
  const linkChatToWorkingProject = (projectId?: Id<"projects">): void => {
    if (!activeChatId) {
      const followsWorkingProject =
        !newChatProjectId || draftProjectFromWorkingRef.current
      // Uploads without an owner token were stored in the draft project itself.
      const hasProjectOwnedUpload = attachments.some(
        (attachment) => attachment.documentId && !attachment.ownerToken
      )
      if (!followsWorkingProject || hasProjectOwnedUpload) return
      draftProjectFromWorkingRef.current = Boolean(projectId)
      setNewChatProjectId(projectId)
      return
    }
    if (!projectId || activeChat?.projectId) return
    void assignChatProject({ chatId: activeChatId, projectId }).catch(
      (cause) => {
        setError(
          messageForError(cause, "This chat could not be moved to that project.")
        )
      }
    )
  }
  /** Tracks whether the reader is near the latest message without moving their scroll position. */
  const updateScrollToBottomVisibility = useCallback((): void => {
    const container = conversationRef.current
    if (!container) return
    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight
    setShowScrollToBottom(distanceFromBottom > 96)
  }, [])

  /** Follows new content only while the reader is already near the conversation bottom. */
  useEffect(() => {
    const container = conversationRef.current
    if (!container) return
    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight
    if (distanceFromBottom <= 96) {
      container.scrollTo({ top: container.scrollHeight, behavior: "auto" })
    }
    updateScrollToBottomVisibility()
  }, [messages.length, lastMessageContent, updateScrollToBottomVisibility])

  /** Moves the conversation to its latest content and restores automatic following. */
  const scrollToLatestMessage = (): void => {
    const container = conversationRef.current
    container?.scrollTo({ top: container.scrollHeight, behavior: "smooth" })
    setShowScrollToBottom(false)
  }

  const isCurrentChatUnread = Boolean(
    activeChatTarget?.isUnread ?? activeChat?.isUnread
  )

  /** Clears the unread marker when viewing or focusing the active chat. */
  useEffect(() => {
    if (!activeChatId || !isCurrentChatUnread) return
    if (manuallyMarkedUnreadRef.current === activeChatId) return
    // A reply that arrives while the list covers the chat hasn't been seen.
    if (historyOpen && listCoversChat(embedded)) return

    // If the document is hidden, wait until the user returns to this window or tab.
    if (
      typeof document !== "undefined" &&
      document.visibilityState !== "visible"
    ) {
      const handleVisible = () => {
        if (document.visibilityState === "visible") {
          manuallyMarkedUnreadRef.current = undefined
          void setChatUnread({ chatId: activeChatId, unread: false }).catch(
            () => {}
          )
        }
      }
      document.addEventListener("visibilitychange", handleVisible, {
        once: true,
      })
      window.addEventListener("focus", handleVisible, { once: true })
      return () => {
        document.removeEventListener("visibilitychange", handleVisible)
        window.removeEventListener("focus", handleVisible)
      }
    }

    void setChatUnread({ chatId: activeChatId, unread: false }).catch(
      (cause) => {
        setError(
          messageForError(cause, "This chat could not be marked as read.")
        )
      }
    )
  }, [activeChatId, embedded, historyOpen, isCurrentChatUnread, setChatUnread])

  /**
   * Switches the visible chat. A reply streaming elsewhere keeps running, but
   * its busy state and message action stay with the chat it belongs to.
   *
   * @param chatId - Saved chat to show, or undefined for a new chat.
   */
  const showView = (chatId: Id<"workspaceChats"> | undefined): void => {
    viewRef.current += 1
    activeChatIdRef.current = chatId
    setView(viewRef.current)
    setActiveChatId(chatId)
    setMessageActionId(undefined)
  }

  /**
   * Ends one message action unless a newer action has replaced it, for example
   * after the learner switched chats while the earlier action was finishing.
   *
   * @param messageId - Message whose action finished.
   */
  const clearMessageAction = (messageId: string): void => {
    setMessageActionId((current) =>
      current === messageId ? undefined : current
    )
  }

  /** Names the visible chat in the queue, from refs so stream callbacks can use it. */
  const queueKey = (): string =>
    activeChatIdRef.current ?? `${composerId}:${viewRef.current}`

  /** Selects one saved chat and mirrors it in the address bar. */
  const selectChat = (
    chatId: Id<"workspaceChats">,
    preserveQueue = false
  ): void => {
    manuallyMarkedUnreadRef.current = undefined
    void setChatUnread({ chatId, unread: false }).catch(() => {})
    setSourceSelection(undefined)
    // A new chat's follow-up goes with it when it is saved; leaving a chat drops its own.
    if (preserveQueue) {
      if (!activeChatIdRef.current) queuedMessages.move(queueKey(), chatId)
    } else queuedMessages.take(queueKey())
    showView(chatId)
    revokeDraftPreviews()
    setAttachments([])
    setDraftAnnotations([])
    setExpandedAnnotationId(undefined)
    setDismissedContinuationId(undefined)
    setError("")
    setEditingMessageId(undefined)
    setEditDraft("")
    setStreamAgentRequests({})
    setStreamProviderEvents([])
    setAgentAutonomy(undefined)
    setAgentPlanFirst(false)
    setAgentSettingsTouched(false)
    setHistoryOpen(false)
    if (!embedded)
      window.history.replaceState(
        null,
        "",
        `/chat?chatId=${encodeURIComponent(chatId)}`
      )
  }

  /**
   * Opens a chat picked from the history. A prompt drafted about this panel's
   * card or passage stays behind; text the learner typed comes along, as usual.
   * Picking the chat already open goes back to it with its unsent files,
   * annotations and queued messages.
   */
  const openFromHistory = (chatId: Id<"workspaceChats">): void => {
    if (chatId === activeChatId) {
      manuallyMarkedUnreadRef.current = undefined
      void setChatUnread({ chatId, unread: false }).catch(() => {})
      setHistoryOpen(false)
      return
    }
    const suggested = NEW_CHAT_SUGGESTIONS.some((suggestion) => suggestion === draft)
    if (draftUntouched || suggested) setDraft("")
    selectChat(chatId)
  }

  /**
   * Starts a new chat from the list. On a phone, where the list covers the
   * chat, it goes back to a new chat left with something unsent, which has no
   * row of its own to open.
   */
  const openNewChat = (): void => {
    const unsent = draft.trim() || attachments.some(({ kind }) => kind !== "project")
    if (historyOpen && listCoversChat(embedded) && !activeChatId && unsent) setHistoryOpen(false)
    else startNewChat()
  }

  /**
   * Clears the active conversation and starts a new standalone chat. A reply
   * still generating in the previous chat keeps running there.
   */
  const startNewChat = (): void => {
    // Uploads land in the visible draft, so wait for them before switching.
    if (uploadingFiles) return
    setSourceSelection(undefined)
    queuedMessages.take(queueKey())
    showView(undefined)
    revokeDraftPreviews()
    setAttachments([])
    setDraft("")
    setDraftAnnotations([])
    setExpandedAnnotationId(undefined)
    setDismissedContinuationId(undefined)
    setError("")
    setEditingMessageId(undefined)
    setEditDraft("")
    setAgentAutonomy(readCachedAgentAutonomy())
    setAgentInstructions("")
    setAgentPlanFirst(false)
    setWorkingProjectId(undefined)
    setNewChatProjectId(undefined)
    draftProjectFromWorkingRef.current = false
    setStreamAgentRequests({})
    setStreamProviderEvents([])
    setAgentSettingsTouched(false)
    setHistoryOpen(false)
    setNewChatDialogOpen(false)
    if (!embedded) window.history.replaceState(null, "", "/chat")
  }

  /** Clears the composer and assigns the selected project to the pending chat. */
  const startNewChatForProject = (project: NewChatProject): void => {
    setSourceSelection(undefined)
    queuedMessages.take(queueKey())
    showView(undefined)
    setDismissedContinuationId(undefined)
    setAttachments([
      {
        id: `project:${project._id}`,
        kind: "project",
        label: project.title,
        projectId: project._id,
      },
    ])
    setDraft("")
    setDraftAnnotations([])
    setExpandedAnnotationId(undefined)
    setError("")
    setEditingMessageId(undefined)
    setEditDraft("")
    setAgentAutonomy(readCachedAgentAutonomy())
    setAgentInstructions("")
    setAgentPlanFirst(false)
    setWorkingProjectId(project._id)
    setNewChatProjectId(project._id)
    draftProjectFromWorkingRef.current = false
    setStreamAgentRequests({})
    setAgentSettingsTouched(false)
    setHistoryOpen(false)
    setNewChatDialogOpen(false)
    if (!embedded)
      window.history.replaceState(
        null,
        "",
        `/chat?projectId=${encodeURIComponent(project._id)}`
      )
  }

  /**
   * Turns the quoted lesson passage into an annotation on the message sent
   * with it, numbered after any annotations on this chat's own replies.
   *
   * @param message The question being sent, which becomes the annotation's note.
   * @param others The other annotations going with this message.
   * @returns The annotation, or nothing when no passage is quoted.
   */
  const lessonQuoteAnnotation = (
    message: string,
    others: readonly FloatingAnnotation[]
  ): FloatingAnnotation[] =>
    lesson?.quote
      ? [
          {
            id: lesson.quote.id,
            number: others.length + 1,
            messageId: lesson.quote.messageId,
            selectedText: lesson.quote.text,
            note: message,
          },
        ]
      : []

  /** Queues the draft message and attachments to send automatically once the active response completes. */
  const queueDraftMessage = (): void => {
    const message = draft.trim() || (lesson?.quote ? EXPLAIN_PASSAGE_MESSAGE : "")
    const hasAttachments = attachments.length > 0
    const draftNotes = draftAnnotations.filter(
      (annotation) => annotation.note.trim().length > 0
    )
    const validAnnotations = [
      ...draftNotes,
      ...lessonQuoteAnnotation(message, draftNotes),
    ]
    if (!message && !hasAttachments && validAnnotations.length === 0) return
    dictation.cancel()
    if (lesson?.quote) lesson.onQuoteCleared()

    const key = queueKey()
    queuedMessages.put(
      key,
      combineQueued(queuedMessages.get(key), {
        id: crypto.randomUUID(),
        message,
        attachments,
        annotations: validAnnotations,
        // Nothing here ends when a reply streamed by another view does.
        watched: !replyForView(
          inFlightRepliesRef.current,
          activeChatIdRef.current,
          viewRef.current
        ),
        heldAfter: pausedReplyRef.current,
      })
    )

    setDraft("")
    keepDraft("")
    setAttachments([])
    setDraftAnnotations([])
    setExpandedAnnotationId(undefined)
  }

  /** Deletes the queued message before it is sent. */
  const deleteQueuedMessage = (): void => {
    queuedMessages.take(queueKey())
  }

  /** Creates a project and returns the metadata needed to start its first chat. */
  const createNewChatProject = async (
    title: string
  ): Promise<NewChatProject> => {
    const projectId = await createProject({ title })
    return { _id: projectId, title: title.trim() }
  }

  /** Adds an unsent attachment unless the same project or URL is already selected. */
  const addAttachment = (attachment: DraftAttachment): void => {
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

  /** Releases browser object URLs owned by unsent image previews. */
  const revokeDraftPreviews = (): void => {
    for (const attachment of attachments)
      if (attachment.previewUrl) URL.revokeObjectURL(attachment.previewUrl)
  }

  /** Saves selected originals before allowing a message to use them as source context. */
  const chooseFiles = async (files: File[]): Promise<void> => {
    if (uploadingFilesRef.current) return
    uploadingFilesRef.current = true
    setUploadingFiles(true)
    setError("")
    const selected = files
    const uploadProjectId = activeChat?.projectId ?? newChatProjectId ?? selectedProject?.projectId
    for (const file of selected) {
      try {
        const response = await fetch("/api/chat/files", {
          method: "POST",
          headers: {
            ...(uploadProjectId ? { "x-blitz-project-id": uploadProjectId } : {}),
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
        if (!response.ok)
          throw new Error(source.error || "File could not be attached.")
        addAttachment({
          id: crypto.randomUUID(),
          kind: "file",
          label: source.filename,
          documentId: source.documentId,
          ...(source.ownerToken ? { ownerToken: source.ownerToken } : {}),
          ...(isImageFile(file)
            ? {
                mimeType: source.mimeType ?? file.type,
                previewUrl: URL.createObjectURL(file),
              }
            : {}),
        })
      } catch (fileError) {
        setError(messageForError(fileError, `Could not read ${file.name}.`))
      }
    }
    if (fileInputRef.current) fileInputRef.current.value = ""
    uploadingFilesRef.current = false
    setUploadingFiles(false)
  }

  /** Handles files dropped anywhere on the chat pane while preserving ordinary text drops. */
  const handleComposerDrop = (event: DragEvent<HTMLDivElement>): void => {
    const files = droppedFiles(Array.from(event.dataTransfer.files))
    if (!files.length) return
    event.preventDefault()
    setDraggingFiles(false)
    if (!isRunning) void chooseFiles(files)
  }

  /** Handles clipboard screenshots without changing ordinary multiline text paste. */
  const handleComposerPaste = (
    event: ClipboardEvent<HTMLTextAreaElement>
  ): void => {
    const files = Array.from(event.clipboardData.files)
    if (!files.length || isRunning) return
    const images = clipboardImageFiles(files)
    if (!images.length) return
    event.preventDefault()
    void chooseFiles(images)
  }


  /**
   * Sends a chat's follow-up once the reply streamed here has ended. It is
   * handed to the saved chat's watcher instead when only the saved chat can
   * tell that the reply finished, or when this view was closed and an open one
   * can send it with its own settings and somewhere to show a failure.
   *
   * @param chatId - Chat the reply belongs to.
   * @param finished - Whether the server said the reply finished.
   */
  const releaseQueued = (
    chatId: Id<"workspaceChats">,
    finished: boolean
  ): void => {
    const waiting = queuedMessages.get(chatId)
    if (!waiting || waiting.heldAfter) return
    if (!finished || (!mountedRef.current && openChats.has(chatId))) {
      queuedMessages.put(chatId, { ...waiting, watched: true })
      return
    }
    // The finished reply leaves the in-flight list first. Until then the follow-up stays queued, so
    // a message the learner sends in the gap goes first and the follow-up waits for its reply.
    setTimeout(() => {
      if (replyForView(inFlightRepliesRef.current, chatId, viewRef.current)) return
      // Nothing can be sent while the chat's model is being saved, so the watcher sends it after that.
      if (savingReplySettingsRef.current) {
        const later = queuedMessages.get(chatId)
        if (later) queuedMessages.put(chatId, { ...later, watched: true })
        return
      }
      const queued = queuedMessages.take(chatId)
      if (!queued) return
      // The latest one, since the reply may have changed the chat's access, as making a lab does.
      void sendRef.current({
        chatId,
        message: queued.message,
        attachments: queued.attachments,
        annotations: queued.annotations,
        fromQueue: true,
      })
    }, 50)
  }

  /**
   * Sends a standard, edited, or continuation turn and lets Convex drive the transcript.
   * @returns Whether the turn was taken: its reply finished, or started and was then paused.
   */
  const sendMessage = async (
    options: SendMessageOptions = {}
  ): Promise<boolean> => {
    manuallyMarkedUnreadRef.current = undefined
    // Only what's in the composer carries the quote, not a follow-up chip or a resend.
    const composerTurn = options.message === undefined && !options.continuationOf
    const rawMessage = (options.message ?? draft).trim()
    const message =
      rawMessage ||
      (composerTurn && !options.annotations && lesson?.quote
        ? EXPLAIN_PASSAGE_MESSAGE
        : "")
    const draftNotes = composerTurn
      ? draftAnnotations.filter((a) => a.note.trim().length > 0)
      : []
    const submittedAnnotations =
      options.annotations ??
      (composerTurn
        ? [...draftNotes, ...lessonQuoteAnnotation(message, draftNotes)]
        : [])
    const targetChatId = options.chatId ?? activeChatId
    const targetProjectId = targetChatId ? undefined : newChatProjectId
    if (
      (!message && !submittedAnnotations.length && !options.continuationOf) ||
      (!options.continuationOf &&
        replyForView(inFlightRepliesRef.current, targetChatId, viewRef.current)) ||
      uploadingFiles ||
      savingReplySettings ||
      (startingElsewhere && !targetChatId) ||
      (!options.chatId && !options.continuationOf && activeChat?.status === "running") ||
      (options.continuationOf && !targetChatId)
    )
      return false
    // Sending anything ends dictation, so the reply and what follows aren't written into the box. A
    // follow-up sent when its reply ends may be another chat's, so it leaves the mic alone.
    if (!options.fromQueue) dictation.cancel()
    // A new chat takes the folder its agent was opened in; the one after it names its own.
    const folderId = targetChatId ? undefined : agentFolderRef.current
    if (folderId) agentFolderRef.current = undefined
    // The section being read goes along once, so answers can draw on the rest of it.
    const lessonSectionLabel = lesson?.section
      ? `${LESSON_SECTION_LABEL_PREFIX}${lesson.section.title}`.slice(0, 255)
      : undefined
    const lessonSection: DraftAttachment[] =
      lesson?.section &&
      lessonSectionLabel &&
      !options.continuationOf &&
      !persistedAttachments.some((item) => item.label === lessonSectionLabel)
        ? [
            {
              id: `lesson:${lessonSectionLabel}`,
              kind: "file",
              label: lessonSectionLabel,
              text: lesson.section.text,
            },
          ]
        : []
    const submittedAttachments = [
      ...(options.attachments ??
        (options.message === undefined && !options.continuationOf
          ? attachments
          : [])),
      ...lessonSection,
    ]
    const cardAttachment = submittedAttachments.find(
      (attachment) =>
        attachment.kind === "card" && attachment.projectId && attachment.itemId
    )
    /** Whether the message carries what the panel was opened about; one from the pane's own New chat doesn't. */
    const aboutSubject = Boolean(
      cardAttachment ||
        (initialPassage &&
          submittedAttachments.some((attachment) => attachment.id === initialPassage.id))
    )
    /** This message creates the card's or passage's chat, which no other view may do meanwhile. */
    const startsCardChat = aboutSubject && !targetChatId
    if (options.buildIn) {
      // Sent from a card in the chat, so what is being written stays as it is.
    } else if (!options.continuationOf) {
      // Text typed since the follow-up was queued is a message of its own.
      if (!options.fromQueue) {
        setDraft("")
        // The panel holds on to a first message itself until its chat is saved.
        if (!startsCardChat) keepDraft("")
      }
      setAttachments([])
      setDraftAnnotations([])
      setExpandedAnnotationId(undefined)
      if (composerTurn && lesson?.quote) lesson.onQuoteCleared()
    } else if (options.steeringPrompt) {
      setDraft("")
      keepDraft("")
    }
    setError("")
    setStreamProviderEvents([])
    const controller = new AbortController()
    const reply: InFlightReply = {
      ...(targetChatId ? { chatId: targetChatId } : {}),
      view: viewRef.current,
      controller,
      pausedByUser: false,
    }
    inFlightRepliesRef.current = [...inFlightRepliesRef.current, reply]
    setInFlightReplies(inFlightRepliesRef.current)
    // A new turn, or continuing the paused one, releases a follow-up the pause held.
    pausedReplyRef.current = undefined
    if (targetChatId) {
      const held = queuedMessages.get(targetChatId)
      if (held?.heldAfter)
        queuedMessages.put(targetChatId, { ...held, heldAfter: undefined })
    }
    /** Whether the learner is still looking at the chat this reply belongs to. */
    const isVisible = (): boolean =>
      replyForView([reply], activeChatIdRef.current, viewRef.current) === reply
    let started = false
    let completed = false
    /** Whether the server said the reply finished, rather than the stream just ending. */
    let finished = false
    let resolvedChatId: Id<"workspaceChats"> | undefined = targetChatId

    const run = async (): Promise<boolean> => {
      try {
        const response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            ...(options.continuationOf ? {} : { message }),
            clientMessageId: crypto.randomUUID(),
            ...(targetChatId ? { chatId: targetChatId } : {}),
            ...(folderId ? { folderId } : {}),
            ...(targetProjectId ? { projectId: targetProjectId } : {}),
            ...(options.continuationOf
              ? { continuationOf: options.continuationOf }
              : {}),
            ...(options.steeringPrompt
              ? { steeringPrompt: options.steeringPrompt }
              : {}),
            ...(cardAttachment?.projectId && cardAttachment.itemId
              ? {
                  card: {
                    projectId: cardAttachment.projectId,
                    itemId: cardAttachment.itemId,
                  },
                }
              : {}),
            spoken: options.spoken === true,
            ...(options.spoken && options.voiceNote ? { voiceNote: options.voiceNote } : {}),
            projectIds: submittedAttachments.flatMap((attachment) =>
              attachment.kind === "project" && attachment.projectId
                ? [attachment.projectId]
                : []
            ),
            attachments: submittedAttachments.flatMap((attachment) =>
              attachment.kind !== "project" &&
              attachment.kind !== "card" &&
              (attachment.text || attachment.documentId)
                ? [
                    {
                      kind: attachment.kind,
                      label: attachment.label,
                      text: attachment.text,
                      ...(attachment.documentId
                        ? { documentId: attachment.documentId }
                        : {}),
                      ...(attachment.ownerToken
                        ? { ownerToken: attachment.ownerToken }
                        : {}),
                      ...(attachment.mimeType
                        ? { mimeType: attachment.mimeType }
                        : {}),
                      ...(attachment.url ? { url: attachment.url } : {}),
                    },
                  ]
                : []
            ),
            ...(submittedAnnotations.length
              ? {
                  annotations: submittedAnnotations.map((annotation) => ({
                    id: annotation.id,
                    number: annotation.number,
                    messageId: annotation.messageId,
                    selectedText: annotation.selectedText,
                    note: annotation.note,
                    createdAt: annotation.createdAt,
                  })),
                }
              : {}),
            autonomy: options.buildIn ? "full" : effectiveAgentAutonomy,
            additionalInstructions: effectiveAgentInstructions,
            ...(options.buildIn
              ? { workingProjectId: options.buildIn, planFirst: false }
              : effectiveWorkingProjectId
                ? {
                    workingProjectId: effectiveWorkingProjectId,
                    planFirst: effectivePlanFirst,
                  }
                : {}),
          }),
        })
        if (!response.ok || !response.body) {
          const result = (await response.json().catch(() => null)) as {
            error?: string
          } | null
          throw new Error(result?.error || "Blitz could not start that reply.")
        }
        await readChatEvents(response.body, (event) => {
          if (event.type === "complete") finished = true
          if (event.type === "error") {
            if (reply.pausedByUser || controller.signal.aborted) return
            throw new Error(event.message)
          }
          if (event.type === "started") {
            started = true
            resolvedChatId = event.chatId
            if (!targetChatId) {
              lesson?.onChatStarted(event.chatId)
              if (aboutSubject) {
                onCardChatStarted?.(event.chatId)
                onCardChatStarting?.(false)
              }
            } else if (targetChatId === initialChatId && !options.continuationOf)
              onCardChatStarted?.(event.chatId)
            // Follow a new chat only if the learner has not moved on to another one.
            const following = isVisible()
            reply.chatId = event.chatId
            inFlightRepliesRef.current = [...inFlightRepliesRef.current]
            setInFlightReplies(inFlightRepliesRef.current)
            if (following && options.buildIn) showBuildAccess(options.buildIn)
            else if (following) {
              if (!targetChatId) createdChatIdRef.current = event.chatId
              revokeDraftPreviews()
              setAttachments([])
              setDraftAnnotations([])
              setExpandedAnnotationId(undefined)
              selectChat(event.chatId, true)
              setStreamProviderEvents([])
            }
          }
          // Live progress belongs to the visible chat; others read theirs from Convex.
          if (!isVisible()) return
          if (event.type === "activity")
            setStreamProviderEvents((current) => {
              const index = current.findIndex((item) => item.id === event.event.id)
              if (index >= 0) {
                const next = [...current]
                next[index] = event.event
                return next
              }
              return [...current, event.event].slice(-64)
            })
          if (event.type === "agent-request") {
            setStreamAgentRequests((current) => ({
              ...current,
              [event.request.id]: {
                request: event.request,
                messageId: event.messageId,
              },
            }))
          }
          if (event.type === "agent-request-resolved") {
            setStreamAgentRequests((current) => {
              const next = { ...current }
              delete next[event.requestId]
              return next
            })
          }
        })
        if (!started && !targetChatId)
          throw new Error("Blitz ended the reply early.")
        completed = true
        if (isVisible()) setDismissedContinuationId(undefined)

        // A queued message belongs to the visible chat, so send it only there.
        if (resolvedChatId && resolvedChatId === activeChatIdRef.current)
          releaseQueued(resolvedChatId, finished)
      } catch (sendError) {
        const paused = controller.signal.aborted || reply.pausedByUser
        // Talking over a reply pauses it; the turn itself was still taken.
        if (paused && started) completed = true
        // The connection can drop while the server carries on, so the saved chat decides about a follow-up.
        if (started && !paused && resolvedChatId && resolvedChatId === activeChatIdRef.current)
          releaseQueued(resolvedChatId, false)
        // A failure in another chat is saved on its message; do not show it here.
        const visible = isVisible()
        if (!paused && visible)
          setError(
            messageForError(
              sendError,
              "Blitz could not finish that reply. Try again."
            )
          )
        // Restore the draft only while the composer still shows this chat.
        if (visible && !started && !options.continuationOf && !options.buildIn) {
          // A rejected first turn has not saved its context for a retry.
          setAttachments(submittedAttachments)
          setDraft((current) =>
            options.fromQueue && current.trim()
              ? `${rawMessage}\n\n${current}`
              : rawMessage
          )
          if (!startsCardChat) {
            const typed = options.fromQueue ? composerRef.current?.value.trim() : ""
            keepDraft(typed ? `${rawMessage}\n\n${typed}` : rawMessage)
          }
          setDraftAnnotations(submittedAnnotations)
        } else if (visible && !started && options.steeringPrompt) {
          setDraft(options.steeringPrompt)
          keepDraft(options.steeringPrompt)
        }
      } finally {
        inFlightRepliesRef.current = inFlightRepliesRef.current.filter(
          (item) => item !== reply
        )
        setInFlightReplies(inFlightRepliesRef.current)
        if (startsCardChat && !started) onCardChatStarting?.(false)
      }
      return completed
    }

    if (startsCardChat) onCardChatStarting?.(true)
    const sendPromise = run()
    reply.promise = sendPromise
    return await sendPromise
  }

  /**
   * Shows in the chat's settings the access it was given to build a lab, without
   * changing what new chats start with. Only once the message has been taken, or
   * one that wasn't would leave the next message with full access.
   */
  function showBuildAccess(projectId: Id<"projects">): void {
    setAgentAutonomy("full")
    setAgentInstructions(effectiveAgentInstructions)
    setWorkingProjectId(projectId)
    setAgentPlanFirst(false)
    setAgentSettingsTouched(true)
  }

  /** Gives this chat full access to a project and has it build the lab it offered. */
  const makeLab = (lab: LabBlock, projectId: string): void => {
    // The offer is the reply just before this, so the message only has to name it.
    void sendMessage({
      message: `Make the lab “${lab.title}” you just described.`,
      buildIn: projectId as Id<"projects">,
    })
  }

  /** Copies one user or assistant message and confirms the action inline. */
  const copyMessage = async (
    messageId: string,
    content: string
  ): Promise<void> => {
    try {
      await writeClipboardText(content)
      setCopiedMessageId(messageId)
    } catch {
      setError("This message could not be copied.")
    }
  }

  /** Opens the selected user message in its inline edit field. */
  const beginEditing = (messageId: string, content: string): void => {
    setEditingMessageId(messageId)
    setEditDraft(content)
    setError("")
  }

  /** Creates a preserved branch, then submits the edited user message there. */
  const saveEditedMessage = async (
    messageId: Id<"workspaceChatMessages">
  ): Promise<void> => {
    const message = editDraft.trim()
    if (!activeChatId || !message || isRunning || messageActionId) return
    setMessageActionId(messageId)
    setError("")
    try {
      const branch = await branchChat({
        chatId: activeChatId,
        messageId,
        includeMessage: false,
        editedMessage: message,
      })
      selectChat(branch.chatId)
      await sendMessage({ message, chatId: branch.chatId })
    } catch (editError) {
      setError(messageForError(editError, "That message could not be edited."))
    } finally {
      clearMessageAction(messageId)
    }
  }

  /** Copies the transcript through one model response into a new saved chat. */
  const branchFromResponse = async (
    messageId: Id<"workspaceChatMessages">
  ): Promise<void> => {
    if (!activeChatId || isRunning || messageActionId) return
    setMessageActionId(messageId)
    setError("")
    try {
      const branch = await branchChat({
        chatId: activeChatId,
        messageId,
        includeMessage: true,
      })
      selectChat(branch.chatId)
    } catch (branchError) {
      setError(
        messageForError(branchError, "That response could not be branched.")
      )
    } finally {
      clearMessageAction(messageId)
    }
  }

  /** Requests exact server cancellation, then stops local delivery even after a reload. */
  const pauseReply = (): void => {
    const runningMessage = [...messages]
      .reverse()
      .find(
        (message) =>
          message.role === "assistant" && message.status === "running"
      )
    if (!activeChatId || !runningMessage) return
    pausedReplyRef.current = runningMessage.id
    // Kept with the follow-up, so it still holds when the pane is reopened.
    const waiting = queuedMessages.get(activeChatId)
    if (waiting)
      queuedMessages.put(activeChatId, {
        ...waiting,
        heldAfter: runningMessage.id,
      })
    const reply = replyForView(inFlightRepliesRef.current, activeChatId, view)
    if (reply) {
      reply.pausedByUser = true
      reply.controller.abort()
    }
    void fetch("/api/chat/pause", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chatId: activeChatId,
        messageId: runningMessage.id,
      }),
    })
      .then((response) => {
        if (!response.ok)
          throw new Error(
            "This reply could not be paused. Its provider session may have ended; reload the chat to check its status."
          )
      })
      .catch((pauseError: unknown) => {
        setError(
          messageForError(
            pauseError,
            "The reply could not be paused. Try again."
          )
        )
      })
  }

  /**
   * Opens the agent for the next message, as typing starts or while the microphone opens, so its
   * reply doesn't wait for that. A new chat has no id to open it under yet, so it names a folder
   * that its first message sends again.
   */
  const openAgent = (spoken: boolean): void => {
    if (isRunning) return
    const settings = {
      spoken,
      autonomy: effectiveAgentAutonomy,
      additionalInstructions: effectiveAgentInstructions,
      ...(effectiveWorkingProjectId
        ? { workingProjectId: effectiveWorkingProjectId, planFirst: effectivePlanFirst }
        : {}),
    }
    if (activeChatId) return openChatAgent({ ...settings, chatId: activeChatId })
    agentFolderRef.current ??= newChatFolderId()
    openChatAgent({ ...settings, folderId: agentFolderRef.current })
  }

  // Hands-free voice: the bar takes the composer's place, and the chat keeps every turn.
  const lastAssistant = messages.findLast((message) => message.role === "assistant")
  const voice = useVoiceSession({
    busy: isRunning,
    onStart: () => openAgent(true),
    onInterrupt: pauseReply,
    onTurn: async (text, cut) => {
      // The first spoken message starts the chat, so it takes the card or files attached here with it.
      const context = activeChatId ? {} : { attachments }
      if (!(await sendMessage({ ...context, message: text, spoken: true, voiceNote: voiceCutNote(cut) })))
        throw new Error("That didn't send. Say it again, or end voice to type it.")
    },
    reply: lastAssistant
      ? { id: lastAssistant.id, text: lastAssistant.content, complete: lastAssistant.status !== "running" }
      : null,
  })
  const voiceOn = voice.phase !== "off"
  const lessonVoice = lesson?.voice
  const stopVoice = voice.stop
  // Voice belongs to one chat; switching chats ends it. A new chat getting its id from the first
  // spoken turn is the same conversation, so voice carries on into it.
  const voiceChatId = useRef(activeChatId)
  useEffect(() => {
    if (voiceChatId.current === activeChatId) return
    const created = !voiceChatId.current && activeChatId === createdChatIdRef.current
    voiceChatId.current = activeChatId
    if (!created) stopVoice()
  }, [activeChatId, stopVoice])

  // A Teach voice lesson's spoken question is sent once the chat has loaded and is free.
  const voiceAsk = lessonVoice?.ask
  const onVoiceAsked = lessonVoice?.onAsked
  const askedId = useRef(0)
  const sendRef = useRef(sendMessage)
  const savingReplySettingsRef = useRef(false)
  useEffect(() => {
    sendRef.current = sendMessage
    savingReplySettingsRef.current = savingReplySettings
  })
  useEffect(() => {
    if (!voiceAsk || askedId.current === voiceAsk.id) return
    if ((activeChatId && activeChat === undefined) || isRunning) return
    const id = askedId.current = voiceAsk.id
    onVoiceAsked?.(id, true, (activeChat?.messages ?? []).map((message) => message.id))
    void sendRef.current({ message: voiceAsk.text, spoken: true, voiceNote: voiceAsk.note }).then((sent) => {
      if (!sent) onVoiceAsked?.(id, false)
    })
  }, [voiceAsk, activeChatId, activeChat, isRunning, onVoiceAsked])

  // A suggestion picked in the lesson is sent the same way, as a typed question. One that can't be
  // sent is left in an empty composer, so the learner can send it themselves.
  const lessonAsk = lesson?.ask
  const onLessonAsked = lesson?.onAsked
  const lessonAskedId = useRef(0)
  useEffect(() => {
    if (!lessonAsk || lessonAskedId.current === lessonAsk.id) return
    if ((activeChatId && activeChat === undefined) || isRunning) return
    const { id, text } = lessonAsk
    lessonAskedId.current = id
    onLessonAsked?.(id, true)
    void sendRef.current({ message: text }).then((sent) => {
      if (sent) return
      setDraft((current) => current.trim() ? current : text)
      onLessonAsked?.(id, false)
    })
  }, [lessonAsk, activeChatId, activeChat, isRunning, onLessonAsked])

  // A follow-up queued behind a reply this view isn't streaming, after the pane was reopened or
  // the page reloaded, goes once the saved chat shows that reply finished. A question sent by the
  // effects above goes first, and the follow-up waits for its reply.
  useEffect(() => {
    if (!activeChatId || isRunning) return
    if (!canSendWatched(queuedMessage, activeChat)) return
    if (replyForView(inFlightRepliesRef.current, activeChatId, viewRef.current)) return
    const queued = queuedMessages.take(activeChatId)
    if (!queued) return
    void sendRef.current({
      chatId: activeChatId,
      message: queued.message,
      attachments: queued.attachments,
      annotations: queued.annotations,
      fromQueue: true,
    })
  }, [activeChatId, activeChat, isRunning, queuedMessage])

  /** Resolves a pending agent request for the current chat message. */
  const decideAgentRequest = async (
    request: AgentRequest,
    messageId: string,
    submission: AgentRequestSubmission
  ): Promise<void> => {
    if (!activeChatId) return
    setApprovalBusy(request.id)
    setError("")
    try {
      const response = await fetch("/api/chat/approval", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chatId: activeChatId,
          messageId,
          approvalId: request.id,
          decision: submission.decision,
          ...(submission.response !== undefined
            ? { response: submission.response }
            : {}),
        }),
      })
      const payload = (await response.json().catch(() => null)) as {
        error?: string
      } | null
      if (!response.ok)
        throw new Error(
          payload?.error || "Agent request could not be resolved."
        )
      setStreamAgentRequests((current) => {
        const next = { ...current }
        delete next[request.id]
        return next
      })
    } catch (cause) {
      setError(messageForError(cause, "Agent request could not be resolved."))
    } finally {
      setApprovalBusy(undefined)
    }
  }

  /** Resumes the latest interrupted response in the same assistant message, optionally steered with notes. */
  const continueResponse = async (
    messageId: Id<"workspaceChatMessages">,
    steeringPrompt?: string
  ): Promise<void> => {
    if (!activeChatId || isRunning || messageActionId) return
    setMessageActionId(messageId)
    try {
      await sendMessage({
        chatId: activeChatId,
        continuationOf: messageId,
        steeringPrompt: steeringPrompt?.trim() || undefined,
      })
      if (steeringPrompt) {
        setDraft("")
      }
    } finally {
      clearMessageAction(messageId)
    }
  }

  /** Pauses the in-flight reply and continues with the learner's steering notes. */
  const hotSteerReply = async (): Promise<void> => {
    const runningMessage = [...messages]
      .reverse()
      .find(
        (message) =>
          message.role === "assistant" && message.status === "running"
      )
    if (!activeChatId || !runningMessage) return
    const steeringNotes = draft.trim()
    if (!steeringNotes) return
    dictation.cancel()
    setDraft("")
    keepDraft("")
    const reply = replyForView(inFlightRepliesRef.current, activeChatId, view)
    if (reply) reply.pausedByUser = true
    setMessageActionId(runningMessage.id)
    try {
      reply?.controller.abort()
      const response = await fetch("/api/chat/pause", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chatId: activeChatId,
          messageId: runningMessage.id,
        }),
      })
      if (!response.ok) {
        throw new Error(
          "This reply could not be paused for steering. Its provider session may have ended; reload the chat to check its status."
        )
      }
      // The paused request must finish before its continuation starts.
      await reply?.promise?.catch(() => {})
      await sendMessage({
        chatId: activeChatId,
        continuationOf: runningMessage.id,
        steeringPrompt: steeringNotes,
      })
    } catch (hotSteerError: unknown) {
      setDraft(steeringNotes)
      keepDraft(steeringNotes)
      setError(
        messageForError(
          hotSteerError,
          "The reply could not be steered. Try again."
        )
      )
    } finally {
      clearMessageAction(runningMessage.id)
    }
  }

  /** Sends on Enter, queues while running, or hot-steers with ⌘Enter / Ctrl+Enter. */
  const handleComposerKeyDown = (
    event: KeyboardEvent<HTMLTextAreaElement>
  ): void => {
    const isSteerModifier = event.metaKey || event.ctrlKey
    const isStreaming = sending || activeChat?.status === "running"

    if (event.key === "Enter") {
      // ⌘Enter on Mac or Ctrl+Enter on Windows/Linux
      if (isSteerModifier && !event.shiftKey && !event.altKey) {
        event.preventDefault()
        if (isStreaming) {
          if (draft.trim()) {
            void hotSteerReply()
          }
        } else if (continuableMessage) {
          void continueResponse(
            continuableMessage.id,
            draft.trim() || undefined
          )
        } else {
          void sendMessage()
        }
        return
      }

      // Plain Enter without modifier keys
      if (!event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault()
        if (isStreaming) {
          const hasDraftContent =
            Boolean(draft.trim()) ||
            Boolean(lesson?.quote) ||
            attachments.length > 0 ||
            draftAnnotations.some((a) => a.note.trim().length > 0)
          if (hasDraftContent) {
            queueDraftMessage()
          }
        } else if (continuableMessage) {
          void continueResponse(
            continuableMessage.id,
            draft.trim() || undefined
          )
        } else {
          void sendMessage()
        }
      }
    }
  }

  /** Opens the list of chats. On a phone it covers this chat, so a spoken conversation ends first. */
  const openHistory = (): void => {
    if (!embedded) voice.stop()
    setHistoryOpen(true)
  }

  /**
   * Attaches a project picked in the dialog. A new chat that has none yet belongs to it, as if the
   * chat had been started from that project.
   */
  const attachProject = (project: ChatAgentProject): void => {
    addAttachment({
      id: crypto.randomUUID(),
      kind: "project",
      label: project.title,
      projectId: project._id,
    })
    if (!activeChatId && !newChatProjectId) {
      setNewChatProjectId(project._id)
      setWorkingProjectId((current) => current ?? project._id)
      draftProjectFromWorkingRef.current = false
    }
    setProjectDialogOpen(false)
  }

  /** Takes something back out of the next message. A new chat without its project belongs to none. */
  const removeAttachment = (attachment: DraftAttachment): void => {
    if (attachment.previewUrl) URL.revokeObjectURL(attachment.previewUrl)
    setAttachments((current) => current.filter((item) => item.id !== attachment.id))
    if (attachment.kind !== "project" || attachment.projectId !== newChatProjectId) return
    setNewChatProjectId(undefined)
    setWorkingProjectId((current) => (current === attachment.projectId ? undefined : current))
  }

  const history = (
    <ChatHistory
      chats={chats}
      activeChatId={activeChatId}
      onSelect={openFromHistory}
      onNew={openNewChat}
      onNewInProject={startNewChatForProject}
      onRename={chatManagement.openRename}
      onToggleUnread={chatManagement.toggleUnread}
      onTogglePin={chatManagement.togglePinned}
      onToggleArchive={chatManagement.toggleArchived}
      onDelete={chatManagement.requestDelete}
      onOpenArchived={() => setArchivedDialogOpen(true)}
      archivedCount={archivedCount}
    />
  )

  return (
    <main
      ref={embedded ? setPane : undefined}
      className={cn(
        "flex min-h-0 w-full overflow-hidden",
        embedded
          ? "relative h-full"
          : "h-[calc(100svh-68px-env(safe-area-inset-bottom))] md:h-svh"
      )}
    >
      {embedded ? null : (
        <aside
          aria-label="Chats"
          className={cn(
            "w-full shrink-0 border-border md:block md:w-78 md:border-r",
            !historyOpen && "hidden",
            sourceSelection && "md:hidden"
          )}
        >
          {history}
        </aside>
      )}

      <div
        className={cn(
          "relative flex min-w-0 flex-1 flex-col",
          !embedded && historyOpen && "max-md:hidden",
          draggingFiles && "bg-brand/5"
        )}
        onDragEnter={(event) => {
          // Only file drags belong to the pane; in-page drags (such as
          // reordering an ordering question) must reach their own handlers.
          if (!event.dataTransfer.types.includes("Files")) return
          event.preventDefault()
          if (!isRunning && !continuableMessage) setDraggingFiles(true)
        }}
        onDragOver={(event) => {
          // Forcing dropEffect "copy" on every drag cancels move drags, so
          // leave non-file drags untouched.
          if (!event.dataTransfer.types.includes("Files")) return
          event.preventDefault()
          event.dataTransfer.dropEffect = "copy"
        }}
        onDragLeave={(event) => {
          if (event.currentTarget === event.target) setDraggingFiles(false)
        }}
        onDrop={handleComposerDrop}
      >
        {draggingFiles && (
          <div className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center rounded-2xl border-2 border-dashed border-brand bg-background/80 backdrop-blur-xs">
            <div className="flex flex-col items-center gap-2 text-brand">
              <HugeiconsIcon icon={File01Icon} size={36} strokeWidth={1.8} />
              <p className="text-base font-medium">Drop files to attach</p>
            </div>
          </div>
        )}
        <header
          className={cn(
            "shrink-0",
            // A new chat has nothing to title on a computer, where the list is beside it.
            newChatPage ? "md:hidden" : "border-b border-border"
          )}
        >
          <div
            className={cn(
              "flex items-center gap-1 pr-2 pl-1",
              embedded ? "h-14" : "h-14 md:h-16 md:pr-3.5 md:pl-8"
            )}
          >
            <div className="flex min-w-0 flex-1 items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="icon-pill"
                className={cn(!embedded && "md:hidden")}
                aria-label={embedded ? "Open chat history" : "Back to chats"}
                onClick={openHistory}
              >
                {embedded ? (
                  <HugeiconsIcon icon={Menu01Icon} strokeWidth={1.8} />
                ) : (
                  <ArrowLeftIcon aria-hidden="true" />
                )}
              </Button>
              <h1 className="min-w-0 flex-1 truncate text-[17px] font-semibold md:text-base">
                {activeChat?.title ?? (embedded ? "Ask Blitz" : "New chat")}
              </h1>
              {newChatPage ? null : (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-pill"
                  className={cn(
                    "text-muted-foreground hover:text-foreground",
                    embedded ? !activeChat && "hidden" : "md:hidden"
                  )}
                  aria-label="New chat"
                  title="New chat"
                  disabled={uploadingFiles}
                  onClick={startNewChat}
                >
                  <HugeiconsIcon icon={PlusIcon} strokeWidth={1.8} />
                </Button>
              )}
              <DropdownMenu>
                {activeChat ? (
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-pill"
                      className="text-muted-foreground hover:text-foreground"
                      aria-label={`Actions for ${activeChat.title}`}
                    >
                      <HugeiconsIcon icon={MoreHorizontalIcon} />
                    </Button>
                  </DropdownMenuTrigger>
                ) : null}
                {activeChat ? (
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      onSelect={() => chatManagement.openRename(activeChat.id)}
                    >
                      <HugeiconsIcon icon={PencilEdit02Icon} size={15} aria-hidden="true" />
                      Rename
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => setExportDialogOpen(true)}
                    >
                      <HugeiconsIcon icon={Download01Icon} size={15} aria-hidden="true" />
                      Export
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() =>
                        chatManagement.toggleUnread(
                          activeChat.id,
                          !(activeChatTarget?.isUnread ?? activeChat.isUnread)
                        )
                      }
                    >
                      <HugeiconsIcon icon={CheckUnread01Icon} size={15} aria-hidden="true" />
                      {activeChatTarget?.isUnread ?? activeChat.isUnread ? "Mark as read" : "Mark as unread"}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => chatManagement.togglePinned(activeChat.id, !activeChatTarget?.isPinned)}
                    >
                      <HugeiconsIcon icon={Pin02Icon} size={15} aria-hidden="true" />
                      {activeChatTarget?.isPinned ? "Unpin" : "Pin"}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => chatManagement.toggleArchived(activeChat.id, !activeChat.isArchived)}
                    >
                      <HugeiconsIcon icon={Archive02Icon} size={15} aria-hidden="true" />
                      {activeChat.isArchived ? "Restore" : "Archive"}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => chatManagement.requestDelete(activeChat.id)}>
                      <HugeiconsIcon icon={Delete02Icon} size={15} aria-hidden="true" />
                      Delete chat
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                ) : null}
              </DropdownMenu>
            </div>
            {onClose ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-pill"
                className="text-muted-foreground hover:text-foreground"
                aria-label="Close Ask Blitz"
                onClick={onClose}
              >
                <CancelIcon aria-hidden="true" />
              </Button>
            ) : null}
          </div>
          {/* The row only appears when there is something in it; the chat's own project adds nothing. */}
          {contextualAttachments.length || (contextualCard && !embedded) ? (
            <div
              className={cn(
                "flex min-h-9 items-center justify-between gap-2 px-4 pb-2.5",
                !embedded && "md:px-8"
              )}
            >
              {contextualCard && contextProjectId && !embedded ? (
                <Button asChild variant="ghost" size="pill-sm" className="-ml-3 px-3">
                  <Link href={`/projects/${encodeURIComponent(contextProjectId)}/learn?resume=1`}>
                    <ArrowLeftIcon aria-hidden="true" />
                    Lesson
                  </Link>
                </Button>
              ) : null}
              {contextualAttachments.length ? (
                <ul aria-label="Chat context" className="flex min-w-0 flex-wrap items-center gap-1.5">
                  {contextualAttachments.map((attachment) => (
                    <AttachmentChip
                      key={`${attachment.kind}:${attachment.itemId ?? attachment.projectId}`}
                      kind={attachment.kind}
                      label={attachment.label}
                    />
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </header>

        {/* The composer sticks to the bottom of this scroller, so messages pass behind it. */}
        <div
          ref={conversationRef}
          onScroll={updateScrollToBottomVisibility}
          className="flex min-h-0 flex-1 flex-col overflow-y-auto"
        >
          <section
            aria-label="Conversation"
            className={cn(
              // Tabbing to something in a message scrolls it clear of the composer.
              "flex shrink-0 grow flex-col px-4 py-5 [&_:is(a,button,textarea)]:scroll-mb-44",
              !embedded && "md:px-8 md:pt-10 md:pb-8"
            )}
          >
            {activeChat?.isArchived && (
              <div className="mx-auto mb-6 flex w-full max-w-174 shrink-0 items-center justify-between gap-3 rounded-2xl bg-muted py-2.5 pr-2.5 pl-4 text-[15px] text-muted-foreground">
                <span>This chat is archived. Restore it to continue.</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="pill-sm"
                  className="text-foreground"
                  onClick={() => chatManagement.toggleArchived(activeChat.id, false)}
                >
                  Restore
                </Button>
              </div>
            )}
            {activeChatId && activeChat === undefined ? (
              <div
                className="m-auto flex items-center gap-2 text-[15px] text-muted-foreground"
                role="status"
              >
                <LoadingIcon className="size-4 animate-spin motion-reduce:animate-none" />
                Loading chat…
              </div>
            ) : activeChatId && activeChat === null ? (
              <div className="m-auto max-w-sm text-center">
                <h2 className="text-xl font-semibold">Chat not found</h2>
                <Button variant="secondary" size="pill" className="mt-5" onClick={startNewChat}>
                  New chat
                </Button>
              </div>
            ) : !messages.length ? (
              embedded ? (
                <p className="m-auto max-w-xs text-center text-base text-muted-foreground">
                  {contextualCard
                    ? `Ask about ${contextualCard.label}`
                    : contextualProject
                      ? `Ask about ${contextualProject.label}`
                      : "Ask about what you’re working on"}
                </p>
              ) : (
                <div className="m-auto flex flex-col items-center gap-5.5 text-center">
                  <h2 className="text-[28px] font-semibold tracking-tight md:text-4xl">New chat</h2>
                  <ul aria-label="Suggestions" className="flex flex-wrap justify-center gap-2">
                    {NEW_CHAT_SUGGESTIONS.map((suggestion) => (
                      <li key={suggestion}>
                        <Button
                          type="button"
                          variant="secondary"
                          size="pill-sm"
                          onClick={() => {
                            setDraft(suggestion)
                            composerRef.current?.focus()
                          }}
                        >
                          {suggestion}
                        </Button>
                      </li>
                    ))}
                  </ul>
                </div>
              )
            ) : (
              <div
                className={cn(
                  "mx-auto flex w-full max-w-174 flex-col",
                  embedded ? "gap-6" : "gap-6 md:gap-7"
                )}
                aria-live="polite"
              >
                {messages.map((message, index) => {
                  const editing = editingMessageId === message.id
                  const latest = index === messages.length - 1
                  const actionPending = messageActionId === message.id
                  const messageAnnotations: FloatingAnnotation[] = [
                    ...sentAnnotations
                      .filter((a) => a.messageId === message.id)
                      .map((a) => ({ ...a, isDraft: false })),
                    ...draftAnnotations
                      .filter((a) => a.messageId === message.id)
                      .map((a) => ({ ...a, isDraft: true })),
                  ]
                  const persistedProviderEvents =
                    "providerEvents" in message &&
                    Array.isArray(message.providerEvents)
                      ? (message.providerEvents as ProviderActivityEvent[])
                      : []
                  const messageEvents =
                    message.status === "running" && streamProviderEvents.length
                      ? streamProviderEvents
                      : persistedProviderEvents
                  const messageRequests =
                    "agentRequests" in message &&
                    Array.isArray(message.agentRequests)
                      ? message.agentRequests
                          .map((value) => agentRequestFromValue(value))
                          .filter(
                            (request): request is AgentRequest =>
                              request !== undefined &&
                              request.status !== "pending"
                          )
                      : []
                  const messageAttachments =
                    message.role === "user"
                      ? persistedAttachments.filter((attachment) => {
                          // The learner is looking at the lesson; a chip for it adds nothing.
                          if (attachment.label.startsWith(LESSON_SECTION_LABEL_PREFIX))
                            return false
                          if (
                            attachment.clientMessageId &&
                            userClientMessageIds.has(attachment.clientMessageId)
                          ) {
                            return (
                              attachment.clientMessageId ===
                              message.clientMessageId
                            )
                          }
                          const firstUserMessage = messages.find(
                            (m) => m.role === "user"
                          )
                          return firstUserMessage?.id === message.id
                        })
                      : []
                  return (
                    <article
                      key={message.id}
                      className={cn(
                        "group leading-relaxed",
                        message.role === "user"
                          ? "ml-auto flex max-w-[88%] flex-col items-end text-base sm:max-w-[78%]"
                          : cn(
                              "mr-auto w-full min-w-0 text-base",
                              !embedded && "text-[17px] md:text-lg md:leading-[1.68]"
                            )
                      )}
                    >
                                reason={activeChat.lastErrorReason}
                                problem={activeChat.lastError}
                      {message.role === "user" && messageAttachments.length > 0 ? (
                        <ul
                          aria-label="Attached files and context"
                          className="mb-1.5 flex min-w-0 flex-wrap items-center justify-end gap-1.5"
                        >
                          {messageAttachments.map((attachment) => (
                            <AttachmentChip
                              key={attachment.id}
                              kind={attachment.kind}
                              label={attachment.label}
                              previewUrl={
                                attachment.documentId &&
                                attachment.mimeType?.startsWith("image/")
                                  ? `/api/chat/files?documentId=${encodeURIComponent(attachment.documentId)}&${attachment.projectId ? `projectId=${encodeURIComponent(attachment.projectId)}` : `chatId=${encodeURIComponent(activeChatId ?? "")}`}`
                                  : undefined
                              }
                              href={
                                attachment.documentId
                                  ? `/api/chat/files?documentId=${encodeURIComponent(attachment.documentId)}&${attachment.projectId ? `projectId=${encodeURIComponent(attachment.projectId)}` : `chatId=${encodeURIComponent(activeChatId ?? "")}`}`
                                  : attachment.url ?? undefined
                              }
                            />
                          ))}
                        </ul>
                      ) : null}
                      <div
                        className={cn(
                          message.role === "user" &&
                            "rounded-[18px] bg-muted px-4 py-3 font-medium",
                          editing && "w-full",
                          message.status === "failed" &&
                            message.role === "assistant" &&
                            "text-destructive"
                        )}
                      >
                        {message.role === "assistant" ? (
                          <>
                            {message.continuedWith ? (
                              <ContinuedWithNote
                                providerId={message.continuedWith.providerId}
                              />
                            ) : null}
                            <ThoughtTrace
                              thought={message.thought}
                              durationMs={message.durationMs}
                              status={message.status}
                              startedAt={message.createdAt}
                              events={messageEvents}
                              requests={messageRequests}
                            />
                            <TurnNotices
                              notices={
                                "notices" in message && Array.isArray(message.notices)
                                  ? (message.notices as TurnNotice[])
                                  : []
                              }
                              context="chat"
                            />
                            {message.content ? (
                              <InteractiveBlocksProvider
                                value={{
                                  streaming: message.status === "running",
                                  quizSaving: quizSavingFor(message),
                                  answeredQuizzes: quizAnswers[message.id],
                                  onQuizAnswer: (block, selected) =>
                                    answerQuiz(message.id, block, selected),
                                  // Suggested follow-ups send a new message from the latest reply only.
                                  ...(latest && !isRunning
                                    ? {
                                        onFollowUp: (text: string) =>
                                          void sendMessage({ message: text }),
                                        labMaking: {
                                          projects: (projects ?? []).map((project) => ({
                                            id: String(project._id),
                                            title: project.title,
                                          })),
                                          defaultProjectId:
                                            effectiveWorkingProjectId ??
                                            activeChat?.projectId ??
                                            newChatProjectId,
                                          onMake: makeLab,
                                        },
                                      }
                                    : {}),
                                }}
                              >
                              <AnnotatedAssistantMessage
                                messageId={message.id}
                                content={message.content}
                                citations={message.citations}
                                annotations={messageAnnotations}
                                allChatAnnotations={allChatAnnotations}
                                expandedAnnotationId={expandedAnnotationId}
                                isReadOnly={isRunning}
                                onToggleExpand={toggleExpandAnnotation}
                                onCitation={(citation) => {
                                  if (!activeChatId) return
                                  const selection: SourceSelection = {
                                      chatId: activeChatId,
                                      messageId: message.id,
                                      citationId: citation.id,
                                  }
                                  if (onOpenSource) onOpenSource(selection)
                                  else setSourceSelection(selection)
                                }}
                                onAddAnnotation={(selectedText) =>
                                  addAnnotation(message.id, selectedText)
                                }
                                onSaveAnnotation={saveAnnotation}
                                onDeleteAnnotation={deleteAnnotation}
                              />
                              </InteractiveBlocksProvider>
                            ) : message.status === "failed" ? (
                              // The chat's error belongs to its latest reply. An earlier one left
                              // empty, or one the learner stopped, such as by talking over it, just
                              // says so rather than reporting a failure.
                              latest && activeChat?.lastErrorReason !== "aborted" ? (
                                <p>
                                  {activeChat?.lastError ||
                                    "Blitz could not finish this reply."}
                                </p>
                              ) : (
                                <p className="text-muted-foreground">
                                  {latest ? "Stopped." : "No reply."}
                                </p>
                              )
                            ) : null}
                            {latest &&
                            message.status === "failed" &&
                            activeChat &&
                            isHandoffReason(activeChat.lastErrorReason) &&
                            activeChatId ? (
                              <ProviderHandoffOffer
                                chatId={activeChatId}
                                messageId={message.id}
                                providerId={activeChat.providerId}
                                disabled={isRunning || Boolean(messageActionId)}
                                onContinue={() => continueResponse(message.id)}
                              />
                            ) : null}
                          </>
                        ) : editing ? (
                          <div className="space-y-2">
                            <Textarea
                              aria-label="Edit message"
                              autoFocus
                              maxLength={4_000}
                              rows={3}
                              value={editDraft}
                              disabled={actionPending}
                              className="max-h-48 min-w-[min(28rem,70vw)] resize-y rounded-xl border-0 bg-background text-base font-normal md:text-base"
                              onChange={(event) =>
                                setEditDraft(event.target.value)
                              }
                            />
                            <div className="flex justify-end gap-2">
                              <Button
                                type="button"
                                variant="ghost"
                                size="pill-sm"
                                className="hover:bg-foreground/10"
                                disabled={actionPending}
                                onClick={() => {
                                  setEditingMessageId(undefined)
                                  setEditDraft("")
                                }}
                              >
                                Cancel
                              </Button>
                              <Button
                                type="button"
                                variant="brand"
                                size="pill-sm"
                                disabled={!editDraft.trim() || actionPending}
                                onClick={() => void saveEditedMessage(message.id)}
                              >
                                {actionPending ? (
                                  <LoadingIcon className="animate-spin motion-reduce:animate-none" />
                                ) : null}
                                Save and send
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <UserMessageBody
                            content={message.content}
                            annotations={
                              "annotations" in message &&
                              Array.isArray(message.annotations)
                                ? (message.annotations as FloatingAnnotation[])
                                : []
                            }
                          />
                        )}
                      </div>

                      {!editing ? (
                        <MessageActions
                          role={message.role}
                          status={message.status}
                          content={message.content}
                          time={
                            typeof message.createdAt === "number"
                              ? {
                                  label: formatMessageTime(message.createdAt),
                                  iso: new Date(message.createdAt).toISOString(),
                                }
                              : undefined
                          }
                          latest={latest}
                          copied={copiedMessageId === message.id}
                          disabled={isRunning || Boolean(messageActionId)}
                          pending={actionPending}
                          // Beside a page being studied, a drill would take the learner away from it.
                          drillHref={
                            !embedded && activeChat?.projectId
                              ? `/projects/${activeChat.projectId}/practice/drill`
                              : undefined
                          }
                          onCopy={() => void copyMessage(message.id, message.content)}
                          onEdit={() => beginEditing(message.id, message.content)}
                          onContinue={() => void continueResponse(message.id)}
                          onQuiz={() => void sendMessage({ message: QUIZ_ME_MESSAGE })}
                          onBranch={() => void branchFromResponse(message.id)}
                        />
                      ) : null}
                    </article>
                  )
                })}
              </div>
            )}
          </section>

          {/* Above the messages' own markers. Its empty edges let clicks through to the messages. */}
          <div className="pointer-events-none sticky bottom-0 isolate z-40 shrink-0">
            <div className="relative mx-auto w-full max-w-180 px-3 *:pointer-events-auto">
              {messages.length > 0 && (showScrollToBottom || isStreaming) ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  aria-label={isStreaming ? "Generating response" : "Scroll to latest message"}
                  title={isStreaming ? "Generating response" : "Scroll to latest message"}
                  disabled={isStreaming}
                  onClick={scrollToLatestMessage}
                  className="absolute -top-12 left-1/2 z-10 size-10 -translate-x-1/2 rounded-full"
                >
                  {isStreaming ? (
                    <span className="flex items-center gap-0.5" aria-hidden="true">
                      <span className="size-1 animate-bounce rounded-full bg-current motion-reduce:animate-none" />
                      <span className="size-1 animate-bounce rounded-full bg-current [animation-delay:120ms] motion-reduce:animate-none" />
                      <span className="size-1 animate-bounce rounded-full bg-current [animation-delay:240ms] motion-reduce:animate-none" />
                    </span>
                  ) : (
                    <HugeiconsIcon icon={ArrowDown01Icon} size={16} aria-hidden="true" />
                  )}
                </Button>
              ) : null}
              {orphanAttachments.length ||
              unsentAttachments.length ||
              draftAnnotations.length ? (
                <div className="mb-2 flex min-w-0 flex-wrap items-center gap-2">
                  <ul
                    aria-label="Attached context"
                    className="flex min-w-0 flex-wrap items-center gap-2"
                  >
                    {orphanAttachments.map((attachment) => (
                      <AttachmentChip
                        key={attachment.id}
                        kind={attachment.kind}
                        label={attachment.label}
                        previewUrl={
                          attachment.documentId &&
                          attachment.mimeType?.startsWith("image/")
                            ? `/api/chat/files?documentId=${encodeURIComponent(attachment.documentId)}&${attachment.projectId ? `projectId=${encodeURIComponent(attachment.projectId)}` : `chatId=${encodeURIComponent(activeChatId ?? "")}`}`
                            : undefined
                        }
                        href={
                          attachment.documentId
                            ? `/api/chat/files?documentId=${encodeURIComponent(attachment.documentId)}&${attachment.projectId ? `projectId=${encodeURIComponent(attachment.projectId)}` : `chatId=${encodeURIComponent(activeChatId ?? "")}`}`
                            : attachment.url ?? undefined
                        }
                      />
                    ))}
                    {unsentAttachments.map((attachment) => (
                      <AttachmentChip
                        key={attachment.id}
                        kind={attachment.kind}
                        label={attachment.label}
                        previewUrl={attachment.previewUrl}
                        onRemove={
                          // A file already saved into the chat's project keeps the chat there.
                          attachment.kind === "project" &&
                          attachment.projectId === newChatProjectId &&
                          attachments.some((item) => item.documentId && !item.ownerToken)
                            ? undefined
                            : () => removeAttachment(attachment)
                        }
                      />
                    ))}
                    {draftAnnotations.length ? (
                      <AnnotationAttachmentChip
                        annotations={draftAnnotations}
                        onSelect={(id) => setExpandedAnnotationId(id)}
                        onRemove={() => {
                          setDraftAnnotations([])
                          setExpandedAnnotationId(undefined)
                        }}
                      />
                    ) : null}
                  </ul>
                </div>
              ) : null}
              {visibleComposerRequest ? (
                <AgentRequestPanel
                  key={visibleComposerRequest.request.id}
                  request={visibleComposerRequest.request}
                  busy={approvalBusy === visibleComposerRequest.request.id}
                  onSubmit={(submission) => {
                    void decideAgentRequest(
                      visibleComposerRequest.request,
                      visibleComposerRequest.messageId,
                      submission
                    )
                  }}
                />
              ) : null}
              {queuedMessage ? (
                <div className="mb-2 flex items-center justify-between gap-2 rounded-2xl bg-muted py-1 pr-1 pl-4 text-[15px]">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="shrink-0 text-muted-foreground">
                      Next:
                    </span>
                    <span className="truncate text-foreground">
                      {queuedMessage.message ||
                        (queuedMessage.attachments.length
                          ? `${queuedMessage.attachments.length} ${queuedMessage.attachments.length === 1 ? "attachment" : "attachments"}`
                          : "Queued message")}
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="pill-sm"
                    className="px-3 text-muted-foreground hover:text-destructive"
                    onClick={deleteQueuedMessage}
                    aria-label="Delete queued message"
                  >
                    Delete
                  </Button>
                </div>
              ) : null}
              {continuableMessage ? (
                <div className="mb-2 flex items-center justify-between gap-2 rounded-2xl bg-muted py-1 pr-1 pl-4 text-[15px]">
                  <span className="text-muted-foreground">Reply paused</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="pill-sm"
                    className="px-3"
                    onClick={() => setDismissedContinuationId(continuableMessage.id)}
                  >
                    Ask something else
                  </Button>
                </div>
              ) : null}
              <VoiceError session={voice} onTypeInstead={() => composerRef.current?.focus()} />
              {lessonVoice?.bar ?? null}
              {voiceOn ? (
                <VoiceBar
                  session={voice}
                  hint="Ask anything. Blitz answers out loud."
                  onTypeInstead={() => {
                    voice.stop()
                    window.requestAnimationFrame(() => composerRef.current?.focus())
                  }}
                />
              ) : null}
              <div
                className={cn(
                  "rounded-3xl bg-muted/65 p-2 backdrop-blur-xs",
                  draggingFiles && "ring-2 ring-brand",
                  (voiceOn || lessonVoice?.bar) && "hidden"
                )}
              >
                {lesson?.quote ? (
                  <div className="flex items-start gap-1 pt-1.5 pl-3">
                    <blockquote className="line-clamp-3 min-w-0 flex-1 border-l-2 border-brand pl-3 text-sm whitespace-pre-line text-muted-foreground">
                      <QuotedPassage text={lesson.quote.text} />
                    </blockquote>
                    <Button
                      type="button"
                      variant="ghost"
                      className="-mt-1.5 size-9 rounded-full p-0 text-muted-foreground"
                      aria-label="Remove quoted passage"
                      onClick={() => {
                        lesson.onQuoteCleared()
                        composerRef.current?.focus()
                      }}
                    >
                      <CancelIcon aria-hidden="true" />
                    </Button>
                  </div>
                ) : null}
                {/* File drops bubble to the chat pane's single drop handler. */}
                <Textarea
                  ref={composerRef}
                  aria-label="Message Blitz"
                  autoFocus={embedded}
                  value={draft}
                  maxLength={4_000}
                  rows={1}
                  disabled={
                    uploadingFiles ||
                    savingReplySettings ||
                    Boolean(messageActionId)
                  }
                  placeholder={
                    isStreaming
                      ? isMac
                        ? "Enter sends next, ⌘Enter sends now"
                        : "Enter sends next, Ctrl+Enter sends now"
                      : continuableMessage
                        ? "Add a note, or press play to continue"
                        : lesson?.quote
                          ? "Ask about this, or just press Enter"
                          : "Message Blitz"
                  }
                  className="max-h-40 min-h-11 resize-none border-0 bg-transparent px-3 py-2 text-base shadow-none focus-visible:ring-0 md:text-base dark:bg-transparent dark:disabled:bg-transparent"
                  onChange={(event) => {
                    if (!draft.trim() && event.target.value.trim()) openAgent(false)
                    setDraft(event.target.value)
                    keepDraft(event.target.value)
                  }}
                  onPaste={handleComposerPaste}
                  onKeyDown={handleComposerKeyDown}
                />
                <div className="flex items-center justify-between gap-2 pt-1">
                  <div className="flex min-w-0 flex-1 items-center">
                    <Input
                      ref={fileInputRef}
                      className="sr-only"
                      type="file"
                      multiple
                      tabIndex={-1}
                      aria-hidden="true"
                      onChange={(event) =>
                        void chooseFiles(Array.from(event.target.files ?? []))
                      }
                    />
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-pill"
                          className="hover:bg-foreground/10 aria-expanded:bg-foreground/10 dark:hover:bg-foreground/10"
                          disabled={isRunning || Boolean(continuableMessage)}
                          aria-label="Add to this message"
                        >
                          <HugeiconsIcon icon={PlusIcon} strokeWidth={1.8} />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent side="top" align="start">
                        <DropdownMenuItem onSelect={() => fileInputRef.current?.click()}>
                          <HugeiconsIcon icon={File01Icon} aria-hidden="true" />
                          File or image
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => setProjectDialogOpen(true)}>
                          <HugeiconsIcon icon={Folder01Icon} aria-hidden="true" />
                          Project
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="pill-sm"
                          className="min-w-0 shrink px-3 font-normal max-sm:gap-1 max-sm:px-2 text-muted-foreground hover:bg-foreground/10 hover:text-foreground aria-expanded:bg-foreground/10 dark:hover:bg-foreground/10"
                          disabled={Boolean(continuableMessage)}
                        >
                          <span className="sr-only">Reply options, </span>
                          <ReplyModelName />
                          <HugeiconsIcon icon={ArrowDown01Icon} aria-hidden="true" />
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent
                        side="top"
                        align="start"
                        className="w-[min(32rem,calc(100vw-2rem))] rounded-2xl p-5"
                      >
                        <div className="space-y-5">
                          <section className="space-y-2.5">
                            <h2 className="text-[15px] font-medium">Model</h2>
                            {/* Settings are read when a turn starts, so changes made
                                during a reply apply to the next message. */}
                            <ReplyModelPicker
                              disabled={Boolean(continuableMessage)}
                              onSaveStateChange={setSavingReplySettings}
                            />
                          </section>
                          <section className="space-y-2.5">
                            <h2 className="text-[15px] font-medium">Working project</h2>
                            <ChatAgentControls
                              autonomy={effectiveAgentAutonomy}
                              additionalInstructions={effectiveAgentInstructions}
                              workingProjectId={effectiveWorkingProjectId}
                              planFirst={effectivePlanFirst}
                              onPlanFirstChange={
                                canPlanFirst
                                  ? (value) => {
                                      // The first change keeps the chat's saved
                                      // settings rather than this draft's defaults.
                                      if (!agentSettingsTouched) {
                                        setAgentAutonomy(effectiveAgentAutonomy)
                                        setAgentInstructions(effectiveAgentInstructions)
                                        setWorkingProjectId(effectiveWorkingProjectId)
                                      }
                                      setAgentSettingsTouched(true)
                                      setAgentPlanFirst(value)
                                    }
                                  : undefined
                              }
                              projects={projects}
                              disabled={Boolean(continuableMessage)}
                              onAutonomyChange={(value) => {
                                setAgentSettingsTouched(true)
                                setAgentAutonomy(value)
                                writeCachedAgentAutonomy(value)
                              }}
                              onInstructionsChange={(value) => {
                                setAgentSettingsTouched(true)
                                setAgentInstructions(value)
                              }}
                              onWorkingProjectChange={(value) => {
                                setAgentSettingsTouched(true)
                                setWorkingProjectId(value)
                                linkChatToWorkingProject(value)
                              }}
                            />
                          </section>
                        </div>
                      </PopoverContent>
                    </Popover>
                  </div>
                  {(() => {
                    if (isStreaming) {
                      const hasDraft = Boolean(
                        draft.trim() ||
                          attachments.length > 0 ||
                          draftAnnotations.some((a) => a.note.trim().length > 0)
                      )
                      if (!hasDraft) {
                        return (
                          <Button
                            type="button"
                            variant="brand"
                            size="icon-pill"
                            aria-label="Pause reply"
                            className="ml-auto"
                            disabled={Boolean(messageActionId)}
                            onClick={pauseReply}
                          >
                            <HugeiconsIcon
                              icon={PauseIcon}
                              size={18}
                              strokeWidth={2}
                            />
                          </Button>
                        )
                      }
                      return (
                        <div className="ml-auto flex shrink-0 items-center gap-1.5">
                          <Button
                            type="button"
                            size="pill"
                            variant="ghost"
                            className="px-4 hover:bg-foreground/10 dark:hover:bg-foreground/10"
                            disabled={Boolean(messageActionId)}
                            onClick={() => void hotSteerReply()}
                            title="Stop this reply and send now"
                          >
                            Send now
                          </Button>
                          <Button
                            type="button"
                            variant="brand"
                            size="icon-pill"
                            disabled={Boolean(messageActionId)}
                            onClick={queueDraftMessage}
                            aria-label="Queue message"
                          >
                            <HugeiconsIcon
                              icon={SendIcon}
                              size={16}
                              strokeWidth={2}
                            />
                          </Button>
                        </div>
                      )
                    }
                    if (continuableMessage) {
                      const hasDraft = Boolean(draft.trim())
                      return (
                        <Button
                          type="button"
                          variant="brand"
                          size="icon-pill"
                          aria-label={hasDraft ? "Send and continue reply" : "Continue reply"}
                          className="ml-auto"
                          disabled={Boolean(messageActionId) || isRunning}
                          onClick={() =>
                            void continueResponse(
                              continuableMessage.id,
                              hasDraft ? draft.trim() : undefined
                            )
                          }
                        >
                          <HugeiconsIcon
                            icon={PlayIcon}
                            size={18}
                            strokeWidth={2}
                          />
                        </Button>
                      )
                    }
                    return (
                      <>
                        {lesson ? null : (
                          <TalkButton session={voice} disabled={dictation.state !== "idle"} />
                        )}
                        <DictationButton dictation={dictation} disabled={isRunning} />
                        <Button
                          type="button"
                          variant="brand"
                          size="icon-pill"
                          aria-label="Send message"
                          disabled={
                            (!draft.trim() &&
                              !draftAnnotations.length &&
                              !lesson?.quote) ||
                            isRunning
                          }
                          onClick={() => void sendMessage()}
                        >
                          <HugeiconsIcon
                            icon={SendIcon}
                            size={18}
                            strokeWidth={2}
                          />
                        </Button>
                      </>
                    )
                  })()}
                </div>
              </div>
            </div>
            {/* Messages fade out before this line, so it stays readable. */}
            <div
              className={cn(
                "relative bg-background pb-2 before:absolute before:inset-x-0 before:bottom-full before:-z-10 before:h-10 before:bg-linear-to-t before:from-background before:to-transparent",
                !embedded && "md:pb-3"
              )}
            >
              <div className="pointer-events-auto mx-auto min-h-6 w-full max-w-180 px-6 pt-2">
                {voiceOn ? null : <DictationStatus dictation={dictation} />}
                {uploadingFiles ? (
                  <p role="status" className="text-sm text-muted-foreground">
                    Saving and reading files…
                  </p>
                ) : null}
                {startingElsewhere ? (
                  <p role="status" className="text-sm text-muted-foreground">
                    Sending your question…
                  </p>
                ) : null}
                {/* An unavailable model is said once, by the offer to change it. */}
                {error &&
                !(activeChat?.status === "failed" && activeChat.lastErrorReason === "model-unavailable") ? (
                  <p role="alert" className="text-sm text-destructive">
                    {error}
                  </p>
                ) : (
                  <p className="text-center text-[13px] text-muted-foreground">
                    Blitz can make mistakes. Check important details.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {!embedded && sourceSelection ? (
        <SourcePane
          key={`${sourceSelection.messageId}:${sourceSelection.citationId}`}
          selection={sourceSelection}
          onClose={() => setSourceSelection(undefined)}
        />
      ) : null}

      <Dialog open={embedded && historyOpen} onOpenChange={setHistoryOpen}>
        <DialogContent
          container={pane}
          className="h-[min(680px,calc(100%-2rem))] min-w-0 overflow-hidden p-0 sm:w-[calc(100%-2rem)] sm:max-w-sm sm:p-0"
          showCloseButton={false}
          aria-describedby={undefined}
        >
          <DialogTitle className="sr-only">Chat history</DialogTitle>
          {history}
        </DialogContent>
      </Dialog>

      <NewChatDialog
        open={newChatDialogOpen}
        projects={projects}
        onOpenChange={setNewChatDialogOpen}
        onSelect={startNewChatForProject}
        onCreate={createNewChatProject}
      />

      <ChatManagementDialogs management={chatManagement} />

      <ExportChatDialog
        open={exportDialogOpen}
        onOpenChange={setExportDialogOpen}
        title={activeChat?.title}
        messages={messages}
      />

      <ArchivedChatsDialog
        open={archivedDialogOpen}
        archivedChats={archivedChats}
        onOpenChange={setArchivedDialogOpen}
        onSelect={(id) => {
          openFromHistory(id)
          setArchivedDialogOpen(false)
        }}
        onUnarchive={(id) => chatManagement.toggleArchived(id, false)}
        onDelete={chatManagement.requestDelete}
      />

      <Dialog open={projectDialogOpen} onOpenChange={setProjectDialogOpen}>
        <DialogContent aria-describedby="project-chat-description">
          <DialogHeader>
            <DialogTitle>Attach a project</DialogTitle>
            <DialogDescription id="project-chat-description">
              Blitz will read up to eight ready sources from the project.
            </DialogDescription>
          </DialogHeader>
          <div className="-mx-1 max-h-72 space-y-1 overflow-y-auto p-1">
            {projects === undefined ? (
              <p role="status" className="p-4 text-sm text-muted-foreground">
                Loading projects…
              </p>
            ) : projects.length ? (
              projects.map((project) => {
                const attached = attachments.some(
                  (attachment) => attachment.projectId === project._id
                )
                return (
                  <Button
                    key={project._id}
                    type="button"
                    variant="ghost"
                    disabled={attached || !canAttachProject}
                    className="h-auto w-full justify-start gap-3 rounded-xl px-3 py-3 text-left"
                    onClick={() => attachProject(project)}
                  >
                    <HugeiconsIcon icon={Folder01Icon} className="size-5 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">
                      {project.title}
                    </span>
                    {attached ? (
                      <span className="text-sm text-muted-foreground">
                        Attached
                      </span>
                    ) : null}
                  </Button>
                )
              })
            ) : (
              <p className="p-4 text-sm text-muted-foreground">
                Create a project in Library, then attach it here.
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>

    </main>
  )
}
