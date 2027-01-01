"use client"

/**
 * The chat screen: the list of saved chats beside one conversation and its
 * composer. It is the Chat page, and also the Ask Blitz panel beside a lesson,
 * a card or a page being studied.
 *
 * This file decides which chat is on screen and lays the pieces out. The rest
 * is one hook or component each: `use-chat-view` (the chat on screen),
 * `use-chat-composer` (the unsent message), `use-chat-agent-settings` (what the
 * agent may work on), `use-live-reply` and `use-chat-replies` (sending, and the
 * replies being written), `use-chat-pages` (interactive pages in replies),
 * `use-chat-voice` (voice and lesson questions), `use-chat-arrival` (what search
 * opened the chat for), `use-follow-latest` (when it scrolls by itself),
 * `use-message-markers` (jumping between the learner's messages),
 * `use-list-room` (whether the list fits beside a source), `chat-header`,
 * `chat-messages` and `chat-composer`.
 */

import { useMutation, useQuery } from "convex/react"
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"

import { ArchivedChatsDialog } from "@/components/chat/archived-chats-dialog"
import type { ChatAgentProject } from "@/components/chat/chat-agent-controls"
import { ChatComposer } from "@/components/chat/chat-composer"
import type {
  ChatCard,
  ChatLessonContext,
  ChatPassage,
  SavedChat,
  SavedChatAttachment,
} from "@/components/chat/chat-context"
import { ChatHeader } from "@/components/chat/chat-header"
import {
  ChatHistory,
  type ChatHistoryItem,
} from "@/components/chat/chat-history"
import {
  ChatManagementDialogs,
  useChatManagement,
} from "@/components/chat/chat-management"
import { ChatMessages, useMessageEditing } from "@/components/chat/chat-messages"
import { AttachProjectDialog, DropOverlay } from "@/components/chat/composer-attachments"
import { ExportChatDialog } from "@/components/chat/export-chat-dialog"
import { MessageTicks } from "@/components/chat/message-markers"
import { SentMessagesDialog } from "@/components/chat/sent-messages-dialog"
import { SourcePane, type SourceSelection } from "@/components/chat/source-pane"
import { useChatAgentSettings } from "@/components/chat/use-chat-agent-settings"
import { useAsked, useFoundMessage, type FoundMessage } from "@/components/chat/use-chat-arrival"
import { projectAttachment, useChatComposer } from "@/components/chat/use-chat-composer"
import { useChatPages } from "@/components/chat/use-chat-pages"
import { useChatQuizzes } from "@/components/chat/use-chat-quizzes"
import { useChatReplies, useWatchedFollowUp } from "@/components/chat/use-chat-replies"
import { queuedMessages, useChatView } from "@/components/chat/use-chat-view"
import { useChatVoice, useLessonQuestions } from "@/components/chat/use-chat-voice"
import { useFollowLatest } from "@/components/chat/use-follow-latest"
import { useLiveReply } from "@/components/chat/use-live-reply"
import { useListRoom } from "@/components/chat/use-list-room"
import { useMarkRead } from "@/components/chat/use-mark-read"
import { useMessageMarkers } from "@/components/chat/use-message-markers"
import { useSavedChat } from "@/components/chat/use-saved-chat"
import { useFind } from "@/components/search/use-find"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog"
import { LoadingIcon } from "@/components/ui/icon"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useFadingScrollbar } from "@/hooks/use-fading-scrollbar"
import { useLingering } from "@/hooks/use-lingering"
import { PANE_LEAVE_MS, usePaneMotion } from "@/hooks/use-pane-motion"
import { useSidePaneRoom } from "@/hooks/use-side-pane-room"
import { useStaysOn } from "@/hooks/use-stays-on"
import { holdLine } from "@/lib/client/hold-line"
import { rememberSent } from "@/lib/client/motion"
import { holdAsk, type PendingAsk } from "@/lib/client/pending-ask"
import { cn } from "@/lib/utils"

/** How long the page still follows once a reply's last words are shown, while its line of work folds away, in milliseconds. */
const REPLY_SETTLES_MS = 900

/** Openers offered on a new chat; pressing one puts it in the composer to edit or send. */
const NEW_CHAT_SUGGESTIONS = [
  "What should I study next?",
  "Explain a topic",
  "Plan my week",
] as const

/** The address of a saved chat on the Chat page. */
const chatAddress = (chatId: Id<"workspaceChats">): string =>
  `/chat?chatId=${encodeURIComponent(chatId)}`

/**
 * Returns whether the open list of chats takes the conversation's place: on a
 * phone it is a page of its own, while a computer shows them side by side and
 * an embedded chat opens the list in a dialog.
 */
function listCoversChat(embedded: boolean): boolean {
  return !embedded && window.matchMedia("(max-width: 767px)").matches
}

/** Stands in for the messages of a chat that has none, as one list so what is worked out from it is kept. */
const NO_MESSAGES: SavedChat["messages"] = []

/** Initial conversation or study context, with optional embedded panel behavior. */
type ChatWorkspaceProps = {
  initialChatId?: Id<"workspaceChats">
  initialCard?: ChatCard
  /** Selected transcript text attached to a fresh project chat. */
  initialPassage?: ChatPassage
  /** Unsent prompt about the card. A new one, while this is open, replaces it unless the learner typed something else. */
  initialPrompt?: string
  /** What the learner typed about it before and hasn't sent, which takes the prompt's place. */
  initialDraft?: string
  initialProject?: ChatAgentProject
  /** The message to open the chat at, when search found it. */
  initialMessage?: FoundMessage
  /** What was asked in search: a question to send in this new chat, or the start of one to finish. */
  asked?: PendingAsk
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

/** Finds the cards and other projects a chat holds, once each, to name under its title. */
function chatContext(
  attachments: readonly SavedChatAttachment[],
  homeProjectId: Id<"projects"> | undefined
): SavedChatAttachment[] {
  return attachments.filter(
    ({ kind, projectId, itemId }, index) =>
      (kind === "card" || (kind === "project" && projectId !== homeProjectId)) &&
      attachments.findIndex(
        (other) =>
          other.kind === kind &&
          (other.itemId ?? other.projectId) === (itemId ?? projectId)
      ) === index
  )
}

/** Fills an empty conversation: what a panel is about, or openers on the Chat page. */
function EmptyConversation({
  embedded,
  subject,
  onSuggest,
}: {
  embedded: boolean
  /** Name of the card or project the chat is about. */
  subject: string | undefined
  onSuggest: (suggestion: string) => void
}) {
  if (embedded)
    return (
      <p className="m-auto max-w-xs text-center text-base text-muted-foreground">
        {subject ? `Ask about ${subject}` : "Ask about what you’re working on"}
      </p>
    )
  return (
    <div className="m-auto flex flex-col items-center gap-5.5 text-center">
      <h2 className="text-[28px] font-semibold tracking-tight md:text-4xl">New chat</h2>
      <ul aria-label="Suggestions" className="flex flex-wrap justify-center gap-2">
        {NEW_CHAT_SUGGESTIONS.map((suggestion) => (
          <li key={suggestion}>
            <Button
              type="button"
              variant="secondary"
              size="pill-sm"
              onClick={() => onSuggest(suggestion)}
            >
              {suggestion}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Displays saved chat history beside the active conversation and composer. */
export function ChatWorkspace({
  initialChatId,
  initialCard,
  initialPassage,
  initialPrompt,
  initialDraft,
  initialProject,
  initialMessage,
  asked,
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
  const chats = useQuery(api.workspaceChats.list, { archived: false }) as
    ChatHistoryItem[] | undefined
  const archivedChats = useQuery(api.workspaceChats.list, {
    archived: true,
  }) as ChatHistoryItem[] | undefined
  const setChatUnread = useMutation(api.workspaceChats.setUnread)
  /** The chat the learner marked unread themselves, which being open must not mark read. */
  const unreadRef = useRef<Id<"workspaceChats"> | undefined>(undefined)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  /** The messages, which Find looks through. */
  const conversationRef = useRef<HTMLElement>(null)
  /** The side pane's own area, which the chat list opens in the middle of. */
  const [pane, setPane] = useState<HTMLElement | null>(null)
  const [error, setError] = useState("")
  const [savingSettings, setSavingSettings] = useState(false)
  /**
   * Whether the list of chats is open: a dialog in an embedded chat, and a page of its own on a
   * phone, where Chat starts unless a link opened something in particular.
   */
  const [historyOpen, setHistoryOpen] = useState(
    !embedded &&
      !initialChatId &&
      !initialCard &&
      !initialPassage &&
      !initialPrompt &&
      !initialProject &&
      !asked
  )
  const [sourceSelection, setSourceSelection] = useState<SourceSelection>()
  const [exportDialogOpen, setExportDialogOpen] = useState(false)
  const [archivedDialogOpen, setArchivedDialogOpen] = useState(false)
  const [projectDialogOpen, setProjectDialogOpen] = useState(false)

  const view = useChatView({
    initialChatId: initialCard || initialPassage ? undefined : initialChatId,
    embedded,
    showing,
  })
  const { chatId } = view
  const chat = useSavedChat(chatId)
  const deletedChatId = chat === null ? chatId : undefined
  // Covers a chat deleted in another tab or on the Chat page too, when this panel reopens it.
  useEffect(() => {
    if (deletedChatId) onChatDeleted?.(deletedChatId)
  }, [deletedChatId, onChatDeleted])

  /** Project of whatever this was opened about. */
  const subjectProjectId =
    initialCard?.projectId ??
    initialPassage?.projectId ??
    lesson?.projectId ??
    initialProject?._id
  const agent = useChatAgentSettings({
    chatId,
    chat,
    initialProjectId: subjectProjectId,
    onError: setError,
  })
  // The project the chat belongs to goes without a chip; only cards and other attached projects get one.
  const homeProjectId = chat?.projectId ?? agent.newChatProjectId
  const composer = useChatComposer({
    inputRef,
    subject: { card: initialCard, passage: initialPassage, project: initialProject },
    initialPrompt: asked && !asked.send && !asked.typed ? asked.text : initialPrompt,
    initialDraft: asked?.typed ? asked.text : initialDraft,
    initialMentions: asked?.mentions,
    initialChatId,
    chatId,
    chatIdRef: view.chatIdRef,
    uploadProjectId: homeProjectId,
    keepsUploads: Boolean(chat?.isAutoFiled),
    lessonQuote: lesson?.quote,
    lessonDraft: lesson?.draft,
    onDraftEdited,
    onError: setError,
  })
  const quizzes = useChatQuizzes(chatId)
  const pages = useChatPages({ chat, chatId, projectId: homeProjectId, embedded })
  const live = useLiveReply({ chatId, chat, onError: setError })
  const editing = useMessageEditing()
  const messages = chat?.messages ?? NO_MESSAGES
  /** Whether a reply's words are still coming in, which goes on after it has been written. */
  const [revealing, setRevealing] = useState(false)
  const {
    scrollerRef,
    scrolledUp,
    onScroll,
    onScrollEnd,
    onMessageClick,
    followSent,
    stopFollowing,
    scrollToLatest,
    jumpTo,
    isJumping,
    isFollowing,
  } = useFollowLatest(
    messages.length,
    messages.at(-1)?.content,
    messages.findLast(({ role }) => role === "user")?.id,
    // The last phrases are still coming in for a while after the reply has ended.
    useStaysOn(revealing || messages.at(-1)?.status === "running", REPLY_SETTLES_MS),
    embedded
  )
  const wide = useSidePaneRoom()
  // The source stays drawn while it closes.
  const { shown: source, leaving: sourceLeaving } = useLingering(sourceSelection ?? null, PANE_LEAVE_MS)
  const { pageRef, listRef, crowded, onSourceWidth } = useListRoom()
  const columnRef = useRef<HTMLDivElement>(null)
  const besideSource = wide && source !== null
  /** Whether the list of chats has made way for a source. */
  const listFolded = wide && sourceSelection !== undefined && crowded
  /** Finds the conversation, whose line being read is held, unless it is scrolling itself. */
  const heldColumn = (): HTMLElement | null => (isFollowing() ? null : columnRef.current)
  const sourceMoving = usePaneMotion(wide && sourceSelection !== undefined, heldColumn)
  const listMoving = usePaneMotion(listFolded, heldColumn)
  const panesMoving = sourceMoving || listMoving
  const writingId = messages.at(-1)?.status === "running" ? messages.at(-1)?.id : undefined
  const wroteRef = useRef(writingId)
  // The line above a reply that says it is being written goes as it ends, which would move the text
  // under someone reading it.
  useLayoutEffect(() => {
    const wrote = wroteRef.current
    wroteRef.current = writingId
    const column = columnRef.current
    if (wrote && !writingId && wrote === messages.at(-1)?.id && column && !isFollowing())
      holdLine(column, REPLY_SETTLES_MS)
  }, [writingId, messages, isFollowing])
  const showScrollbar = useFadingScrollbar(scrollerRef)
  const { markers, hasRoom, reading, jump } = useMessageMarkers(messages, {
    scrollerRef,
    jumpTo,
    isJumping,
  })
  /** The chat whose messages are listed in a dialog, and the one being read when it was opened. */
  const [messagesDialog, setMessagesDialog] = useState<{
    chatId: typeof chatId
    readingId: string | undefined
  }>()
  // Another chat took its place, or it was deleted elsewhere: its list goes with it.
  if (messagesDialog && (messagesDialog.chatId !== chatId || !markers.length))
    setMessagesDialog(undefined)

  /** Marks a chat read as it is opened, whoever marked it unread. */
  const markRead = (opened: Id<"workspaceChats">): void => {
    unreadRef.current = undefined
    void setChatUnread({ chatId: opened, unread: false }).catch(() => {})
  }

  /**
   * Puts another chat on screen, leaving behind everything unsent but the text.
   *
   * @param keepContext - Keeps what is attached to the message being written too.
   */
  const showChat = (
    next: Id<"workspaceChats"> | undefined,
    address: string,
    keepContext = false
  ): void => {
    setSourceSelection(undefined)
    view.show(next)
    if (!keepContext) composer.clearContext()
    setError("")
    editing.cancel()
    live.clear()
    setHistoryOpen(false)
    if (!embedded) window.history.replaceState(null, "", address)
  }

  /**
   * Opens one saved chat and mirrors it in the address bar.
   *
   * @param keepQueue - Whether this is the chat on screen, just saved: its follow-ups and its place at the end stay.
   * @param keepContext - Whether what was sent came from the queue, so the message being written keeps what is attached to it.
   */
  const openChat = (
    next: Id<"workspaceChats">,
    keepQueue = false,
    keepContext = false
  ): void => {
    markRead(next)
    // A new chat's follow-ups go with it when it is saved; leaving a chat drops its own.
    if (!keepQueue) {
      view.dropQueued()
      stopFollowing()
    } else if (!view.chatIdRef.current) queuedMessages.move(view.queueKey(), next)
    showChat(next, chatAddress(next), keepContext)
    agent.reset()
  }

  /**
   * Clears the conversation and composer for a new chat, in a project or in
   * none. A reply still generating in the previous chat keeps running there.
   */
  const startChat = (project?: ChatAgentProject): void => {
    view.dropQueued()
    showChat(
      undefined,
      project ? `/chat?projectId=${encodeURIComponent(project._id)}` : "/chat"
    )
    composer.setText("")
    if (project) composer.files.setAttachments([projectAttachment(project)])
    agent.startOver(project?._id)
  }

  /** Starts a new standalone chat. */
  const startNewChat = (): void => {
    // Uploads land in the visible draft, so wait for them before switching.
    if (!composer.files.uploading) startChat()
  }

  /**
   * Opens a chat picked from the history. A prompt drafted about this panel's
   * card or passage stays behind; text the learner typed comes along, as usual.
   * Picking the chat already open goes back to it with its unsent files,
   * annotations and queued messages.
   */
  const openFromHistory = (picked: Id<"workspaceChats">): void => {
    if (picked === chatId) {
      markRead(picked)
      setHistoryOpen(false)
      return
    }
    const suggested = NEW_CHAT_SUGGESTIONS.some((suggestion) => suggestion === composer.text)
    if (composer.untouched || suggested) composer.setText("")
    openChat(picked)
    agent.startOver()
  }

  /**
   * Starts a new chat from the list. On a phone, where the list covers the
   * chat, it goes back to a new chat left with something unsent, which has no
   * row of its own to open.
   */
  const openNewChat = (): void => {
    const unsent =
      composer.text.trim() ||
      composer.files.attachments.some(({ kind }) => kind !== "project")
    if (historyOpen && listCoversChat(embedded) && !chatId && unsent) setHistoryOpen(false)
    else startNewChat()
  }

  const replies = useChatReplies({
    chat,
    view,
    live,
    composer,
    agent,
    lesson,
    pages,
    initialChatId,
    passageId: initialPassage?.id,
    cardChatStarting,
    savingSettings,
    unreadRef,
    onOpenChat: openChat,
    onSending: (message) => {
      if (inputRef.current) rememberSent(message, inputRef.current)
    },
    onSent: followSent,
    onError: setError,
    onCardChatStarting,
    onCardChatStarted,
  })
  const voice = useChatVoice(chatId, chat, replies, composer)
  useLessonQuestions(lesson, chatId, chat, replies, composer.setText)
  // After the questions above, which go first.
  useWatchedFollowUp(replies, chat, view)
  useAsked(asked, replies, composer, inputRef)
  // At once, so that stepping quickly through matches never measures a chat still on its way to one.
  const goTo = useCallback((top: number): void => void jumpTo(top, false), [jumpTo])
  useFoundMessage(initialMessage, initialChatId, chat, scrollerRef, goTo)
  const find = useFind({
    place: "chat",
    rootRef: conversationRef,
    main: !embedded,
    enabled: messages.length > 0 && showing,
    scrollTo: goTo,
  })

  /**
   * Whether a chat's unsent message, or one waiting behind a reply, has files its project stores.
   * Those have no owner token, so they can only be sent from that project's chats.
   */
  const hasUnsentProjectFiles = (id: Id<"workspaceChats">): boolean =>
    (id === chatId && composer.files.uploading) ||
    [
      ...(id === chatId ? composer.files.attachments : []),
      ...(queuedMessages.get(id)?.messages.flatMap(({ attachments }) => attachments ?? []) ?? []),
    ].some((attachment) => attachment.documentId && !attachment.ownerToken)

  const management = useChatManagement({
    chats,
    archivedChats,
    activeChatId: chatId,
    manuallyMarkedUnreadRef: unreadRef,
    onError: setError,
    hasUnsentProjectFiles,
    onActiveChatDeleted: () => {
      view.show(undefined)
      // Unsent files were saved for this chat's project, so they can't be sent from another chat.
      composer.clearContext()
      // A new chat takes its place, which in a side pane is still about what the pane was opened for.
      agent.startOver(embedded ? subjectProjectId : undefined)
      if (!embedded) setHistoryOpen(true)
      // Clearing the view can beat the deleted chat's query, so say it here as well.
      if (chatId) onChatDeleted?.(chatId)
    },
  })
  const listed =
    chats?.find((item) => item.id === chatId) ??
    archivedChats?.find((item) => item.id === chatId)
  useMarkRead({
    chatId,
    unread: Boolean(listed?.isUnread ?? chat?.isUnread),
    historyOpen,
    isCovered: listCoversChat,
    embedded,
    unreadRef,
    onError: setError,
  })

  /**
   * Attaches a project picked in the dialog. A new chat that has none yet belongs to it, as if the
   * chat had been started from that project.
   */
  const attachProject = (project: ChatAgentProject): void => {
    composer.files.add({ ...projectAttachment(project), id: crypto.randomUUID() })
    agent.joinProject(project._id)
    setProjectDialogOpen(false)
  }

  /** Opens the list of chats. On a phone it covers this chat, so a spoken conversation ends first. */
  const openHistory = (): void => {
    if (!embedded) voice.stop()
    setHistoryOpen(true)
  }

  /** Names the message being written, for the Chat page to carry on with when this chat is opened there. */
  const holdDraft = (): string | undefined =>
    composer.text.trim()
      ? holdAsk({ text: composer.text, mentions: composer.mentions, send: false, chatId, typed: !composer.untouched })
      : undefined

  /** Lists the learner's messages in this chat, to jump to one. */
  const showMessages = (): void => setMessagesDialog({ chatId, readingId: reading() })

  const saved = chat?.attachments ?? []
  /** Everything the chat is about: what the next message carries, then what earlier ones did. */
  const context = [...composer.files.attachments, ...saved]
  const card = context.find(({ kind, itemId }) => kind === "card" && itemId)
  const attachedProject = context.find(
    ({ kind, projectId }) => kind === "project" && projectId
  )

  const history = (
    <ChatHistory
      chats={chats}
      activeChatId={chatId}
      onSelect={openFromHistory}
      onNew={openNewChat}
      onNewInProject={startChat}
      onRename={management.openRename}
      onMove={management.openMove}
      onToggleUnread={management.toggleUnread}
      onTogglePin={management.togglePinned}
      onToggleArchive={management.toggleArchived}
      onDelete={management.requestDelete}
      onOpenArchived={() => setArchivedDialogOpen(true)}
      archivedCount={archivedChats?.length ?? 0}
      projects={projects}
      atWindowStart={!embedded}
    />
  )

  return (
    <main
      ref={embedded ? setPane : pageRef}
      className={cn(
        "relative flex min-h-0 w-full overflow-hidden",
        embedded
          ? "h-full"
          : [
              "h-[calc(100svh-68px-var(--window-strip)-env(safe-area-inset-bottom))] md:h-svh",
              "[--list-width:19.5rem] nav-sidebar:[--list-width:calc(18rem+var(--page-gap))]",
              listFolded ? "[--chat-list:0px]" : "[--chat-list:var(--list-width)]",
              // Apart from that, so a source that is closing keeps its width as the list comes back.
              crowded ? "[--source-list:0px]" : "[--source-list:var(--list-width)]",
            ]
      )}
    >
      {embedded ? null : (
        <aside
          aria-label="Chats"
          inert={listFolded}
          data-pane={listFolded ? "open" : "closed"}
          className={cn(
            "w-full shrink-0 md:block md:w-(--chat-list) md:overflow-clip",
            !historyOpen && "hidden",
            panesMoving && "pane-moves"
          )}
        >
          {/* As wide as ever while the list makes way for a source, so nothing in it moves. */}
          <div
            ref={listRef}
            className={cn(
              "h-full border-border transition-opacity duration-200 md:w-(--list-width) md:border-r",
              // It floats beside the sidebar, as far from it as every page's header is.
              "nav-sidebar:border-r-0 nav-sidebar:py-3 nav-sidebar:pl-(--page-gap)",
              listFolded && "opacity-0"
            )}
          >
            <div className="h-full nav-sidebar:floating-panel">{history}</div>
          </div>
        </aside>
      )}

      <div
        ref={columnRef}
        className={cn(
          "relative flex min-w-0 flex-1 flex-col",
          !embedded && historyOpen && "max-md:hidden",
          // With the logo menu, the source beside it has the corner with the window's buttons.
          besideSource && "nav-menu:[--header-end:0px]",
          // With the sidebar the header runs over the source up to those, so it is placed in the whole page.
          besideSource && "window-controls:nav-sidebar:static",
          composer.files.dragging && "bg-brand/5"
        )}
        {...composer.files.dropArea(replies.running || Boolean(replies.continuable))}
      >
        <ChatHeader
          chat={chat}
          listed={listed}
          management={management}
          embedded={embedded}
          listShown={!listFolded}
          besideSource={besideSource}
          moving={panesMoving}
          newChatPage={!embedded && !chatId && !card}
          context={chatContext(saved, homeProjectId)}
          lessonProjectId={embedded ? undefined : card?.projectId}
          newChatDisabled={composer.files.uploading}
          onOpenHistory={openHistory}
          onNewChat={startNewChat}
          onShowMessages={markers.length && !hasRoom ? showMessages : undefined}
          onExport={() => setExportDialogOpen(true)}
          find={messages.length ? find : undefined}
          onClose={onClose}
          page={embedded && chat ? { address: chatAddress(chat.id), holdDraft } : undefined}
          project={projects?.find((project) => project._id === chat?.projectId)}
        />

        <div
          className={cn(
            "contents",
            // The rest of the column, from under that header.
            besideSource &&
              "window-controls:nav-sidebar:relative window-controls:nav-sidebar:mt-(--floating-header) window-controls:nav-sidebar:flex window-controls:nav-sidebar:min-h-0 window-controls:nav-sidebar:flex-1 window-controls:nav-sidebar:flex-col"
          )}
        >
          {composer.files.dragging && <DropOverlay />}
          {markers.length && hasRoom ? (
            <MessageTicks
              // Another chat starts with its list closed.
              key={chatId}
              markers={markers}
              scrollerRef={scrollerRef}
              reading={reading}
              onJump={jump}
            />
          ) : null}

          {/* The composer sticks to the bottom of this scroller, so messages pass behind it. */}
          <div
            ref={scrollerRef}
            onScroll={() => {
              onScroll()
              // A reply scrolls the chat as it is written, which would keep the bar on screen.
              if (!isFollowing()) showScrollbar()
            }}
            onScrollEnd={onScrollEnd}
            className={cn(
              // Room for a scroll bar on both sides, or one that takes up space would push the chat off the header's middle.
              // `relative` keeps text hidden for screen readers in here, or it would stretch the page behind.
              "fading-scrollbar relative flex min-h-0 flex-1 flex-col overflow-y-auto [scrollbar-gutter:stable_both-edges]",
              // Wide diagrams stop short of the ticks.
              "wide-room [--wide-margin:152px]",
              // A new chat has no header on a computer to pass behind.
              !embedded && (chatId || card) && "nav-sidebar:under-header"
            )}
          >
            <section
              ref={conversationRef}
              aria-label="Conversation"
              onClick={onMessageClick}
              className={cn(
                // The room kept under a message has to be there at once. Under reduced motion every change
                // is otherwise a very short transition, which starts a frame late.
                "transition-none",
                // Tabbing to something in a message scrolls it clear of the composer.
                "flex shrink-0 grow flex-col px-4 py-5 [&_:is(a,button,textarea)]:scroll-mb-44",
                !embedded && "md:px-8 md:pt-10 md:pb-8"
              )}
            >
              {chat?.isArchived && (
                <div className="mx-auto mb-6 flex w-full max-w-174 shrink-0 items-center justify-between gap-3 rounded-2xl bg-muted py-2.5 pr-2.5 pl-4 text-[15px] text-muted-foreground">
                  <span>This chat is archived. Restore it to continue.</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="pill-sm"
                    className="text-foreground"
                    onClick={() => management.toggleArchived(chat.id, false)}
                  >
                    Restore
                  </Button>
                </div>
              )}
              {chatId && chat === undefined ? (
                <div
                  className="m-auto flex items-center gap-2 text-[15px] text-muted-foreground"
                  role="status"
                >
                  <LoadingIcon className="size-4 animate-spin motion-reduce:animate-none" />
                  Loading chat…
                </div>
              ) : chatId && chat === null ? (
                <div className="m-auto max-w-sm text-center">
                  <h2 className="text-xl font-semibold">Chat not found</h2>
                  <Button variant="secondary" size="pill" className="mt-5" onClick={startNewChat}>
                    New chat
                  </Button>
                </div>
              ) : chat?.messages.length ? (
                <ChatMessages
                  chat={chat}
                  embedded={embedded}
                  replies={replies}
                  actionId={view.actionId}
                  annotations={composer.annotations}
                  quizzes={quizzes}
                  pages={pages}
                  liveEvents={live.events}
                  editing={editing}
                  labProjects={(projects ?? []).map((project) => ({
                    id: String(project._id),
                    title: project.title,
                  }))}
                  defaultLabProjectId={agent.workingProjectId ?? homeProjectId}
                  onOpenSource={onOpenSource ?? setSourceSelection}
                  onAnnotated={composer.focus}
                  onEditing={() => setError("")}
                  onCopyFailed={() => setError("This message could not be copied.")}
                  onRevealing={setRevealing}
                />
              ) : (
                <EmptyConversation
                  embedded={embedded}
                  subject={(card ?? attachedProject)?.label}
                  onSuggest={(suggestion) => {
                    composer.setText(suggestion)
                    composer.focus()
                  }}
                />
              )}
            </section>

            <ChatComposer
              inputRef={inputRef}
              view={view}
              composer={composer}
              replies={replies}
              pages={pages}
              live={live}
              agent={agent}
              voice={voice}
              lesson={lesson}
              embedded={embedded}
              homeProjectId={homeProjectId}
              projects={projects}
              savingSettings={savingSettings}
              onSavingSettings={setSavingSettings}
              orphans={
                messages.some((message) => message.role === "user")
                  ? []
                  : saved.filter(
                      ({ kind, mention }) => !mention && (kind === "file" || kind === "link")
                    )
              }
              hasMessages={messages.length > 0}
              scrolledUp={scrolledUp}
              onScrollToLatest={scrollToLatest}
              onAttachProject={() => setProjectDialogOpen(true)}
              // An unavailable model is said once, by the offer to change it.
              error={
                chat?.lastErrorReason === "model-unavailable" && error === chat.lastError
                  ? ""
                  : error
              }
              onError={setError}
            />
          </div>
        </div>
      </div>

      {!embedded && source ? (
        <SourcePane
          selection={source}
          leaving={sourceLeaving}
          moving={sourceMoving}
          onWidth={onSourceWidth}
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

      <ChatManagementDialogs management={management} projects={projects} />

      <ExportChatDialog
        open={exportDialogOpen}
        onOpenChange={setExportDialogOpen}
        title={chat?.title}
        messages={messages}
      />

      <SentMessagesDialog
        open={messagesDialog !== undefined}
        onOpenChange={(open) => {
          if (!open) setMessagesDialog(undefined)
        }}
        markers={markers}
        readingId={messagesDialog?.readingId}
        container={pane}
        onJump={jump}
      />

      <ArchivedChatsDialog
        open={archivedDialogOpen}
        archivedChats={archivedChats}
        onOpenChange={setArchivedDialogOpen}
        onSelect={(id) => {
          openFromHistory(id)
          setArchivedDialogOpen(false)
        }}
        onUnarchive={(id) => management.toggleArchived(id, false)}
        onDelete={management.requestDelete}
      />

      <AttachProjectDialog
        open={projectDialogOpen}
        onOpenChange={setProjectDialogOpen}
        projects={projects}
        attachments={composer.files.attachments}
        onSelect={attachProject}
      />
    </main>
  )
}
