"use client"

/**
 * The panel beside a lesson, holding its side chat and any source opened from
 * it. `useLessonSidePanel` keeps what is open in it and what the side chat is
 * asked about; `LessonSidePanel` draws it.
 */

import { useMutation } from "convex/react"
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react"

import type { ChatLessonContext, LessonVoice } from "@/components/chat/chat-context"
import type { LearningSourceSelection, SourceSelection } from "@/components/chat/source-pane"
import type { LessonChat } from "@/components/learn/use-lesson-progress"
import {
  LearningSidePane,
  type LearningSidePaneTab,
} from "@/components/projects/learning-side-pane"
import { PANE_LEAVE_MS } from "@/components/projects/ask-blitz-pane"
import { ResizeHandle } from "@/components/ui/resize-handle"
import { SidePanelLeaving } from "@/components/ui/side-panel"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useLingering } from "@/hooks/use-lingering"
import { usePaneWidth } from "@/hooks/use-pane-width"
import type { LessonPassage } from "@/lib/client/lesson-passage-dom"
import { createClientMessageId } from "@/lib/client/teach-turn"
import { cutText } from "@/lib/cut-text"
import { MAX_LESSON_SECTION_CHARACTERS } from "@/lib/lesson-passage"
import type { SearchAsk } from "@/lib/search-ask"
import { parseTeachSectionMarker, stripTeachMarkers, type TeachOutline } from "@/lib/teach"
import { cn } from "@/lib/utils"

/** Where the side panel's dragged width is saved in this browser. */
const SIDE_PANE_WIDTH_KEY = "blitz.teach.sidePaneWidth"

/** The side panel's narrowest width, matching its `min-w-96` class. */
const SIDE_PANE_MIN_WIDTH = 384

/**
 * Room the lesson keeps beside a dragged side panel, matching the panel's
 * `max-w-[calc(100%-30rem)]` class.
 */
const LESSON_MIN_WIDTH = 480

/** What is open beside a lesson, and the ways to change it. */
export type LessonSidePanelState = ReturnType<typeof useLessonSidePanel>

/**
 * Keeps what is open beside a lesson.
 *
 * @param options.lessonChatId - The lesson's own chat, once it has one.
 * @param options.messages - The lesson's messages, which a question draws its section from.
 */
export function useLessonSidePanel({
  lessonChatId,
  messages,
  outline,
  unitTitle,
}: {
  lessonChatId: Id<"workspaceChats"> | undefined
  messages: LessonChat["messages"]
  outline: TeachOutline | null
  unitTitle: string
}) {
  const [source, setSource] = useState<SourceSelection | LearningSourceSelection>()
  const [chatOpen, setChatOpen] = useState(false)
  const [tab, setTab] = useState<LearningSidePaneTab>("chat")
  /** Passage waiting in the side chat's composer. */
  const [quote, setQuote] = useState<LessonPassage & { id: string; typed?: string }>()
  /** A question started in search, for the learner to finish in the side chat. */
  const [draft, setDraft] = useState<ChatLessonContext["draft"]>()
  /** The panel's width once the user drags it, remembered between visits. */
  const width = usePaneWidth(SIDE_PANE_WIDTH_KEY)
  const setTeachSideChat = useMutation(api.workspaceChats.setTeachSideChat)

  /** Shows a source in the panel, leaving an open side chat one tab away. */
  const showSource = useCallback(
    (selection: SourceSelection | LearningSourceSelection) => {
      setSource(selection)
      setTab("source")
    },
    []
  )

  /**
   * Opens the side chat, quoting a passage from the lesson when one was picked, and starting the
   * question with what was typed to pick it.
   */
  const openChat = useCallback((passage?: LessonPassage, typed?: string) => {
    if (passage) setQuote({ ...passage, id: createClientMessageId(), typed })
    setChatOpen(true)
    setTab("chat")
  }, [])

  /** Closes the side chat, leaving an open source showing. */
  const closeChat = useCallback(() => {
    setChatOpen(false)
    setQuote(undefined)
    setDraft(undefined)
    setTab("source")
  }, [])

  /** Closes whichever tab is showing, revealing the other if there is one. */
  const closeTab = useCallback(() => {
    if (source && tab === "source") {
      setSource(undefined)
      setTab("chat")
    } else closeChat()
  }, [closeChat, tab, source])

  /** Closes the whole panel, as dismissing it on a phone does. */
  const close = useCallback(() => {
    setSource(undefined)
    setChatOpen(false)
    setQuote(undefined)
    setDraft(undefined)
  }, [])

  const clearQuote = useCallback(() => setQuote(undefined), [])

  // A suggested question picked under a section, or one asked in search, waiting for the side chat to send it.
  const [followUp, setFollowUp] = useState<{ id: number; text: string; messageId?: string } | null>(null)
  const followUpCount = useRef(0)

  /** Asks a section's suggested question in the side chat, keeping the lesson to lesson content. */
  const askFollowUp = useCallback(
    (messageId: string, text: string) => {
      setFollowUp({ id: ++followUpCount.current, text, messageId })
      openChat()
    },
    [openChat]
  )

  /** Takes what was asked in search: a question is sent, and the start of one is left to finish. */
  const askFromSearch = useCallback(
    ({ text, mentions, send }: SearchAsk) => {
      const id = ++followUpCount.current
      if (send) setFollowUp({ id, text })
      else setDraft({ id, text, mentions })
      openChat()
    },
    [openChat]
  )

  /** The side chat sent the suggestion, or left it in its composer; either way it is settled. */
  const onFollowUpAsked = useCallback((id: number) => {
    setFollowUp((current) => (current?.id === id ? null : current))
  }, [])

  /** A side chat started before the lesson had a session to remember it on. */
  const earlyChat = useRef<Id<"workspaceChats"> | undefined>(undefined)

  /** Remembers a new side chat on this session, so it reopens with the lesson. */
  const rememberChat = useCallback(
    (sideChatId: Id<"workspaceChats">) => {
      if (!lessonChatId) {
        earlyChat.current = sideChatId
        return
      }
      void setTeachSideChat({ chatId: lessonChatId, sideChatId }).catch(
        (failure: unknown) =>
          console.warn("Could not save the side chat", {
            message: failure instanceof Error ? failure.message : "Unknown error",
          })
      )
    },
    [lessonChatId, setTeachSideChat]
  )

  useEffect(() => {
    if (!lessonChatId || !earlyChat.current) return
    rememberChat(earlyChat.current)
    earlyChat.current = undefined
  }, [lessonChatId, rememberChat])

  // Answers draw on the section the question is about: a picked suggestion's
  // section, then the quoted passage's, otherwise the latest one.
  const askedFrom = followUp?.messageId ?? quote?.messageId
  const askedReply = askedFrom
    ? messages.find((message) => message.id === askedFrom)
    : messages.findLast((message) => message.role === "assistant")
  const askedSection = useMemo(() => {
    if (!askedReply) return undefined
    const marker = parseTeachSectionMarker(askedReply.content)
    const title =
      marker?.kind === "section"
        ? outline?.sections.find((section) => section.id === marker.id)?.title
        : undefined
    const text = cutText(
      stripTeachMarkers(askedReply.content).trim(),
      MAX_LESSON_SECTION_CHARACTERS
    )
    return text ? { title: title ?? unitTitle, text } : undefined
  }, [askedReply, outline, unitTitle])

  return {
    source,
    chatOpen,
    /** Whether the side chat is the tab on screen. */
    chatShowing: chatOpen && (!source || tab === "chat"),
    tab,
    setTab,
    quote,
    clearQuote,
    width,
    showSource,
    openChat,
    closeChat,
    closeTab,
    close,
    followUp,
    draft,
    askFollowUp,
    askFromSearch,
    onFollowUpAsked,
    rememberChat,
    /** The section a question asked now is about. */
    askedSection,
  }
}

/**
 * Renders the panel while anything is open in it: beside the lesson on a
 * computer, and over it on a smaller screen.
 *
 * @param props.sideChatId - Side chat saved with the lesson, to reopen.
 * @param props.voice - Spoken questions for the side chat, during a voice lesson.
 * @param props.rowRef - The lesson and this panel, measured so a wide panel never squeezes the lesson.
 */
export function LessonSidePanel({
  panel,
  projectId,
  sideChatId,
  voice,
  rowRef,
}: {
  panel: LessonSidePanelState
  projectId: Id<"projects">
  sideChatId: Id<"workspaceChats"> | undefined
  voice: LessonVoice | undefined
  rowRef: RefObject<HTMLDivElement | null>
}) {
  const { quote, followUp, askedSection, width } = panel
  const showing = useMemo(
    () => (panel.chatOpen || panel.source ? { source: panel.source, chatOpen: panel.chatOpen } : null),
    [panel.chatOpen, panel.source]
  )
  // Still drawn while it slides away, though the lesson takes its room back at once.
  const { shown, leaving } = useLingering(showing, PANE_LEAVE_MS)
  if (!shown) return null
  const { source, chatOpen } = shown
  return (
    <SidePanelLeaving value={leaving}>
    <div
      inert={leaving}
      // The max width keeps a saved width from crowding the lesson after the window shrinks.
      className={cn(
        "contents lg:block lg:h-full lg:w-[min(36vw,480px)] lg:max-w-[calc(100%-30rem)] lg:min-w-96 lg:shrink-0",
        leaving
          ? "lg:absolute lg:inset-y-0 lg:right-0 lg:animate-out lg:duration-220 lg:ease-in lg:fill-mode-forwards lg:slide-out-to-right"
          : "lg:relative lg:animate-in lg:duration-350 lg:ease-out lg:slide-in-from-right"
      )}
      style={width.width === null ? undefined : { width: width.width }}
    >
      {/* Only the desktop panel resizes; on smaller screens it is a full-screen dialog. */}
      <ResizeHandle
        label="Resize side panel"
        min={SIDE_PANE_MIN_WIDTH}
        max={() => (rowRef.current?.clientWidth ?? window.innerWidth) - LESSON_MIN_WIDTH}
        onResize={width.resize}
        onResizeEnd={width.save}
        onReset={width.reset}
        className="hidden lg:block"
      />
      <LearningSidePane
        sourceSelection={source}
        chatOpen={chatOpen}
        chatLesson={{
          projectId,
          ...(quote
            ? {
                quote: {
                  id: quote.id,
                  messageId: quote.messageId,
                  text: quote.text,
                  typed: quote.typed,
                },
              }
            : {}),
          ...(askedSection ? { section: askedSection } : {}),
          ask: followUp ? { id: followUp.id, text: followUp.text } : null,
          draft: panel.draft,
          onAsked: panel.onFollowUpAsked,
          onQuoteCleared: panel.clearQuote,
          onChatStarted: panel.rememberChat,
          ...(voice ? { voice } : {}),
        }}
        lessonChatId={sideChatId}
        activeTab={source ? panel.tab : "chat"}
        onTabChange={panel.setTab}
        onCloseTab={panel.closeTab}
        onClose={panel.close}
        onOpenSource={panel.showSource}
      />
    </div>
    </SidePanelLeaving>
  )
}
