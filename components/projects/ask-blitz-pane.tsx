"use client"

/**
 * Ask Blitz beside a study screen: opens a chat about whatever the learner is
 * looking at in the side pane, so the page keeps its place and no question
 * ever reaches the unit's Teach lesson.
 *
 * `useAskBlitz` holds which subject is open and the chats already started, so
 * asking twice about the same thing reopens its chat. `AskBlitzLayout` puts
 * the pane beside the page on a computer and over it on a phone. Drills,
 * Practice, exam results and Review all use this pair.
 */

import { useCallback, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react"

import type { ChatPassage } from "@/components/chat/chat-workspace"
import type { SourceSelection } from "@/components/chat/source-pane"
import {
  LearningSidePane,
  type LearningChatCard,
  type LearningSidePaneTab,
} from "@/components/projects/learning-side-pane"
import { ResizeHandle } from "@/components/ui/resize-handle"
import type { Id } from "@/convex/_generated/dataModel"
import { usePaneWidth } from "@/hooks/use-pane-width"
import { cn } from "@/lib/utils"

/** Where the pane's dragged width is saved in this browser, shared by every screen that asks. */
const PANE_WIDTH_KEY = "blitz.ask.sidePaneWidth"

/** The pane's narrowest width in CSS pixels. */
const PANE_MIN_WIDTH = 384

/** Room the page keeps beside the pane, matching the grid's `calc(100%-30rem)`. */
const PAGE_MIN_WIDTH = 480

/**
 * Something to ask about: a question with a learning item is attached as a
 * card, and anything else as text. `key` identifies it on this page, so asking
 * again finds the same chat.
 */
export type AskSubject = { key: string } & (
  | { card: Omit<LearningChatCard, PaneProps>; passage?: never }
  | { passage: Omit<ChatPassage, PaneProps>; card?: never }
)

/** The parts of a card or passage the pane fills in itself. */
type PaneProps = "chatId" | "onChatStarted" | "onDraftEdited"

/** The subject the pane is showing. */
type OpenSubject = {
  subject: AskSubject
  /** Which opening of the pane this is; a new number starts the pane afresh. */
  pane: number
  /** Whether its chat was saved or the learner typed in it, so there is more here than a drafted message. */
  used: boolean
  /** What the learner had typed about it before closing the pane, unsent. */
  draft?: string
}

/** The pane's state and the ways a page opens and closes it. */
export type AskBlitz = ReturnType<typeof useAskBlitz>

/** Tracks what the side pane is asking about, for one study screen. */
export function useAskBlitz() {
  const [open, setOpen] = useState<OpenSubject | null>(null)
  /** Chats started from this page by subject, so asking again reopens the same one. */
  const [chats, setChats] = useState<Record<string, Id<"workspaceChats">>>({})
  /** A source opened from the chat, shown in the pane's other tab. */
  const [source, setSource] = useState<SourceSelection>()
  const [tab, setTab] = useState<LearningSidePaneTab>("chat")
  /** What the learner typed about each subject and never sent, or that failed to send after the pane closed. */
  const drafts = useRef(new Map<string, string>())
  /** Counts panes opened, so each opening has its own number. */
  const paneCount = useRef(0)
  /** The button that opened the pane, which takes focus back when it closes. */
  const triggerRef = useRef<HTMLElement | null>(null)

  /** Opens the pane on a subject, from the button that was pressed. */
  const ask = useCallback(
    (subject: AskSubject, trigger: HTMLElement): void => {
      triggerRef.current = trigger
      setTab("chat")
      if (open?.subject.key === subject.key) return
      setSource(undefined)
      paneCount.current += 1
      const draft = drafts.current.get(subject.key)
      setOpen({
        subject,
        pane: paneCount.current,
        used: Boolean(chats[subject.key] || draft),
        draft,
      })
    },
    [open, chats]
  )

  /**
   * Remembers the chat a subject started. When the pane was closed and opened
   * again before the chat was saved, it is showing a fresh draft, so it starts
   * over on the saved chat rather than letting the question be sent twice.
   */
  const rememberChat = useCallback((from: OpenSubject, chatId: Id<"workspaceChats">): void => {
    setChats((previous) => ({ ...previous, [from.subject.key]: chatId }))
    drafts.current.delete(from.subject.key)
    paneCount.current += 1
    const pane = paneCount.current
    setOpen((current) =>
      current?.subject.key === from.subject.key
        ? { ...current, used: true, pane: current.pane === from.pane ? current.pane : pane }
        : current
    )
  }, [])

  /** Keeps what the learner typed, so closing the pane before it is sent never loses it. */
  const rememberDraft = useCallback((from: OpenSubject, text: string): void => {
    if (text.trim()) drafts.current.set(from.subject.key, text)
    else drafts.current.delete(from.subject.key)
    setOpen((current) => (current?.pane === from.pane && !current.used ? { ...current, used: true } : current))
  }, [])

  /** Closes the pane as the page moves on, leaving focus alone. Its chat stays saved and carries on replying. */
  const dismiss = useCallback((): void => {
    setOpen(null)
    setSource(undefined)
  }, [])

  /** Closes the pane and returns focus to the button that opened it, if it is still there. */
  const close = useCallback((): void => {
    dismiss()
    window.requestAnimationFrame(() => triggerRef.current?.focus())
  }, [dismiss])

  /** Closes the tab that is showing, going back to the chat from a source. */
  const closeTab = useCallback((): void => {
    if (!source || tab === "chat") return close()
    setSource(undefined)
    setTab("chat")
  }, [close, source, tab])

  /** Closes the pane if its drafted message is untouched, for when that no longer fits. */
  const dropDraft = useCallback((): void => {
    setOpen((current) => (current?.used ? current : null))
  }, [])

  /** Forgets the chats and drafts so far, so the same subjects start new ones. */
  const forgetChats = useCallback((): void => {
    drafts.current.clear()
    setChats({})
  }, [])

  /** Shows a source the chat cited in the pane's Source tab. */
  const openSource = useCallback((selection: SourceSelection): void => {
    setSource(selection)
    setTab("source")
  }, [])

  return {
    open,
    chats,
    source,
    tab,
    setTab,
    ask,
    rememberChat,
    rememberDraft,
    dismiss,
    close,
    closeTab,
    dropDraft,
    forgetChats,
    openSource,
  }
}

/**
 * Lays out a study screen with the Ask Blitz pane beside it. On a computer
 * the page scrolls in its own column, so a long reply never moves it; on
 * smaller screens the page scrolls as usual and the pane covers it.
 * @param ask The page's `useAskBlitz` state.
 * @param pageRef The page's scrolling column on a computer.
 */
export function AskBlitzLayout({
  ask,
  pageRef,
  children,
}: {
  ask: AskBlitz
  pageRef?: Ref<HTMLDivElement>
  children: ReactNode
}) {
  const { open, chats } = ask
  const paneWidth = usePaneWidth(PANE_WIDTH_KEY)
  const layoutRef = useRef<HTMLDivElement>(null)
  /** What reopens a subject's chat or unsent message, or remembers the one it starts. */
  const chat = open
    ? {
        chatId: chats[open.subject.key],
        onChatStarted: (chatId: Id<"workspaceChats">) => ask.rememberChat(open, chatId),
        onDraftEdited: (text: string) => ask.rememberDraft(open, text),
        ...(open.draft ? { prompt: open.draft } : {}),
      }
    : undefined

  return (
    <div
      ref={layoutRef}
      className={cn(
        // The row can't outgrow the screen, or a long reply would scroll the page's header away.
        "grid min-w-0 grid-cols-1 lg:h-svh lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden",
        // The pane's column follows a dragged width, but never leaves the
        // page less than 30rem, even after the window shrinks.
        open &&
          "lg:grid-cols-[minmax(0,1fr)_min(var(--side-pane-width,min(42vw,620px)),calc(100%-30rem))]"
      )}
      style={
        paneWidth.width === null
          ? undefined
          : ({ "--side-pane-width": `${paneWidth.width}px` } as CSSProperties)
      }
    >
      <div ref={pageRef} className="min-w-0 lg:h-full lg:overflow-y-auto">
        {children}
      </div>
      {open ? (
        <div className="contents lg:relative lg:block lg:h-full lg:min-w-0">
          {/* Only the desktop pane resizes; on smaller screens it is a full-screen dialog. */}
          <ResizeHandle
            label="Resize side panel"
            min={PANE_MIN_WIDTH}
            max={() => (layoutRef.current?.clientWidth ?? window.innerWidth) - PAGE_MIN_WIDTH}
            onResize={paneWidth.resize}
            onResizeEnd={paneWidth.save}
            onReset={paneWidth.reset}
            className="hidden lg:block"
          />
          <LearningSidePane
            key={open.pane}
            sourceSelection={ask.source}
            chatOpen
            chatCard={open.subject.card ? { ...open.subject.card, ...chat } : undefined}
            chatPassage={open.subject.passage ? { ...open.subject.passage, ...chat } : undefined}
            activeTab={ask.tab}
            onTabChange={ask.setTab}
            onCloseTab={ask.closeTab}
            onClose={ask.close}
            onOpenSource={ask.openSource}
          />
        </div>
      ) : null}
    </div>
  )
}
