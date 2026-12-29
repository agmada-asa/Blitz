"use client"

/**
 * Ask Blitz beside a study screen: opens a chat about whatever the learner is
 * looking at in the side pane, so the page keeps its place and no question
 * ever reaches the unit's Teach lesson.
 *
 * `useAskBlitz` holds which subject is open and the chats already started, so
 * asking twice about the same thing reopens its chat. `AskBlitzLayout` puts
 * the pane beside the page on a computer and over it on a phone. Every
 * page of a project uses this pair, and so does Review.
 */

import { useCallback, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react"

import type { ChatPassage } from "@/components/chat/chat-context"
import type { SourceSelection } from "@/components/chat/source-pane"
import { PageLeaving, PageTransition } from "@/components/motion/page-transition"
import {
  LearningSidePane,
  type LearningChatCard,
  type LearningSidePaneTab,
} from "@/components/projects/learning-side-pane"
import { ResizeHandle } from "@/components/ui/resize-handle"
import { SidePanelLeaving } from "@/components/ui/side-panel"
import type { Id } from "@/convex/_generated/dataModel"
import { useCentreGlide } from "@/hooks/use-centre-glide"
import { useLingering } from "@/hooks/use-lingering"
import { usePaneWidth } from "@/hooks/use-pane-width"
import { assignRef } from "@/lib/assign-ref"
import { cn } from "@/lib/utils"

/** How long the pane stays drawn as it slides away, in milliseconds. */
export const PANE_LEAVE_MS = 240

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
type PaneProps =
  | "chatId"
  | "starting"
  | "onChatStarting"
  | "onChatStarted"
  | "onChatDeleted"
  | "onDraftEdited"

/** The subject the pane is showing. */
type OpenSubject = {
  subject: AskSubject
  /** Which opening of the pane this is; a new number starts the pane afresh. */
  pane: number
  /** Which round of questions it was opened in; `forgetChats` starts another. */
  round: number
  /** Whether its chat has been saved. */
  saved: boolean
  /** Whether something was typed or sent, so there is more here than a drafted message. */
  used: boolean
  /** What the learner had typed about it before this opening, unsent. */
  draft?: string
}

/** The chat a subject started. */
type SubjectChat = {
  id: Id<"workspaceChats">
  /** The drafted message in place when its latest message was sent; a different one hasn't been asked yet. */
  asked?: string
}

/** Returns the message drafted about a subject. */
function promptOf(subject: AskSubject): string | undefined {
  return (subject.card ?? subject.passage)?.prompt
}

/** Copies a subject with another drafted message. */
function withPrompt(subject: AskSubject, prompt: string | undefined): AskSubject {
  return subject.card
    ? { key: subject.key, card: { ...subject.card, prompt } }
    : { key: subject.key, passage: { ...subject.passage, prompt } }
}

/** The pane's state and the ways a page opens and closes it. */
export type AskBlitz = ReturnType<typeof useAskBlitz>

/** Tracks what the side pane is asking about, for one study screen. */
export function useAskBlitz() {
  const [open, setOpen] = useState<OpenSubject | null>(null)
  /** Chats started from this page by subject, so asking again reopens the same one. */
  const [chats, setChats] = useState<Record<string, SubjectChat>>({})
  /** Subjects whose first message is on its way, so a reopened pane can't start a second chat. */
  const [starting, setStarting] = useState<Record<string, boolean>>({})
  /** A source opened from the chat, shown in the pane's other tab. */
  const [source, setSource] = useState<SourceSelection>()
  const [tab, setTab] = useState<LearningSidePaneTab>("chat")
  /** What the learner typed about each subject and hasn't sent. */
  const drafts = useRef(new Map<string, string>())
  /** Typed first messages on their way, which go back to `drafts` if they fail. */
  const sending = useRef(new Map<string, string>())
  /** Counts panes opened, so each opening has its own number. */
  const paneCount = useRef(0)
  /** Counts rounds, so a message from an earlier one can't link its chat to this one's questions. */
  const roundCount = useRef(0)
  /** The button that opened the pane, which takes focus back when it closes. */
  const triggerRef = useRef<HTMLElement | null>(null)

  /**
   * Opens the pane on a subject, from the button that was pressed. When it is
   * already open there, a message drafted since fills an empty composer.
   */
  const ask = useCallback(
    (subject: AskSubject, trigger: HTMLElement): void => {
      const { key } = subject
      triggerRef.current = trigger
      setTab("chat")
      if (open?.subject.key === key) return setOpen({ ...open, subject })
      setSource(undefined)
      paneCount.current += 1
      const draft = drafts.current.get(key) ?? sending.current.get(key)
      const saved = Boolean(chats[key])
      setOpen({
        subject,
        pane: paneCount.current,
        round: roundCount.current,
        saved,
        used: Boolean(saved || starting[key] || draft),
        draft,
      })
    },
    [open, chats, starting]
  )

  /**
   * Notes that a subject's first message went out, then that it saved a chat or
   * failed. A typed message that failed is kept, even when its pane is closed.
   */
  const rememberStarting = useCallback((from: OpenSubject, isStarting: boolean): void => {
    if (from.round !== roundCount.current) return
    const { key } = from.subject
    setStarting((previous) => ({ ...previous, [key]: isStarting }))
    const text = (isStarting ? drafts : sending).current.get(key)
    if (isStarting) {
      if (text) sending.current.set(key, text)
      drafts.current.delete(key)
      setOpen((current) => (current?.pane === from.pane ? { ...current, used: true } : current))
    } else {
      if (text && !drafts.current.has(key)) drafts.current.set(key, text)
      sending.current.delete(key)
    }
  }, [])

  /**
   * Remembers the chat a subject started, and the drafted message its latest
   * message was sent under. When the pane was closed and opened again before
   * the chat was saved, it is showing a fresh draft, so it starts over on the
   * saved chat, with anything typed there since.
   */
  const rememberChat = useCallback((from: OpenSubject, chatId: Id<"workspaceChats">): void => {
    if (from.round !== roundCount.current) return
    const { key } = from.subject
    setChats((previous) => ({ ...previous, [key]: { id: chatId, asked: promptOf(from.subject) } }))
    sending.current.delete(key)
    const draft = drafts.current.get(key)
    paneCount.current += 1
    const pane = paneCount.current
    setOpen((current) =>
      current?.subject.key === key
        ? {
            ...current,
            saved: true,
            used: true,
            draft,
            pane: current.saved || current.pane === from.pane ? current.pane : pane,
          }
        : current
    )
  }, [])

  /**
   * Forgets a subject's chat once it has been deleted, and starts the pane over
   * on a new one with the subject attached and its message drafted again.
   * Deleting some other chat opened in the pane changes nothing.
   */
  const forgetDeletedChat = useCallback(
    (chatId: Id<"workspaceChats">): void => {
      const key = Object.keys(chats).find((candidate) => chats[candidate].id === chatId)
      if (key === undefined) return
      setChats((previous) => {
        if (previous[key]?.id !== chatId) return previous
        const rest = { ...previous }
        delete rest[key]
        return rest
      })
      const draft = drafts.current.get(key)
      paneCount.current += 1
      const pane = paneCount.current
      setOpen((current) =>
        current?.subject.key === key
          ? { ...current, pane, saved: false, used: Boolean(draft), draft }
          : current
      )
    },
    [chats]
  )

  /** Keeps what the learner typed, so closing the pane before it is sent never loses it. Empty once it is sent. */
  const rememberDraft = useCallback((from: OpenSubject, text: string): void => {
    if (from.round !== roundCount.current) return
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

  /** Closes the pane when it is open, or opens it on a subject; for the header's button. */
  const toggle = useCallback(
    (subject: AskSubject, trigger: HTMLElement): void => {
      if (open) return close()
      ask(subject, trigger)
    },
    [open, close, ask]
  )

  /** Closes the tab that is showing, going back to the chat from a source. */
  const closeTab = useCallback((): void => {
    if (!source || tab === "chat") return close()
    setSource(undefined)
    setTab("chat")
  }, [close, source, tab])

  /**
   * Replaces a subject's drafted message once it no longer fits, such as after
   * another answer. An untouched pane closes; one in use stays, and the new
   * message takes the old one's place unless the learner typed there. Nothing
   * happens when the pane has moved on to another subject by then.
   * @param key The subject that was answered.
   * @param prompt The new message, or nothing when there is none to offer.
   */
  const redraft = useCallback((key: string, prompt?: string): void => {
    setOpen((current) => {
      if (current?.subject.key !== key) return current
      return current.used ? { ...current, subject: withPrompt(current.subject, prompt) } : null
    })
  }, [])

  /** Starts another round: forgets the chats and drafts so far, so the same subjects start new ones. */
  const forgetChats = useCallback((): void => {
    roundCount.current += 1
    drafts.current.clear()
    sending.current.clear()
    setChats({})
    setStarting({})
  }, [])

  /** Shows a source the chat cited in the pane's Source tab. */
  const openSource = useCallback((selection: SourceSelection): void => {
    setSource(selection)
    setTab("source")
  }, [])

  return {
    open,
    chats,
    starting,
    source,
    tab,
    setTab,
    ask,
    toggle,
    rememberStarting,
    rememberChat,
    forgetDeletedChat,
    rememberDraft,
    dismiss,
    close,
    closeTab,
    redraft,
    forgetChats,
    openSource,
  }
}

/** Whether a page fits itself to the screen, all of it or down to the app's bar on a phone. */
export type PageFill = boolean | "above-bar"

/**
 * Lays out a page with its header on top and the Ask Blitz pane beside it. On a
 * computer the page scrolls in its own column, so a long reply never moves it;
 * on smaller screens the page scrolls as usual and the pane rises over it.
 * @param ask The page's `useAskBlitz` state.
 * @param header The page's `PageHeader`, above both the page and the pane.
 * @param fill Fits the page to the screen at every size, for screens that keep
 *   their buttons at the bottom and scroll their own content. `above-bar`
 *   leaves room for the app's bar on a phone, on a page `fillsPhone` names.
 * @param pageRef The page's scrolling column on a computer.
 */
export function AskBlitzLayout({
  ask,
  header,
  fill = false,
  pageRef,
  children,
}: {
  ask: AskBlitz
  header?: ReactNode
  fill?: PageFill
  pageRef?: Ref<HTMLDivElement>
  children: ReactNode
}) {
  // The pane stays drawn while it slides away, but the page takes its room back at once.
  const { shown: open, leaving } = useLingering(ask.open, PANE_LEAVE_MS)
  const paneWidth = usePaneWidth(PANE_WIDTH_KEY)
  const layoutRef = useRef<HTMLDivElement>(null)
  const columnRef = useRef<HTMLDivElement>(null)
  useCentreGlide(columnRef, ask.open !== null)
  const started = open ? ask.chats[open.subject.key] : undefined
  const drafted = open ? promptOf(open.subject) : undefined
  /** What reopens a subject's chat or unsent message, or remembers the one it starts. */
  const chat = open
    ? {
        chatId: started?.id,
        starting: ask.starting[open.subject.key],
        // A message the chat was already sent under isn't offered again.
        prompt: open.draft ?? (drafted === started?.asked ? undefined : drafted),
        onChatStarting: (starting: boolean) => ask.rememberStarting(open, starting),
        onChatStarted: (chatId: Id<"workspaceChats">) => ask.rememberChat(open, chatId),
        onChatDeleted: ask.forgetDeletedChat,
        onDraftEdited: (text: string) => ask.rememberDraft(open, text),
      }
    : undefined

  return (
    <PageLeaving>
    <div
      data-page=""
      className={cn(
        "flex min-w-0 flex-col lg:h-svh lg:overflow-hidden",
        fill && "h-dvh overflow-hidden",
        fill === "above-bar" &&
          "h-[calc(100svh-68px-env(safe-area-inset-bottom))] [--study-edge:0px] md:h-svh"
      )}
    >
      {header}
      <div
        ref={layoutRef}
        className={cn(
          // The row can't outgrow the screen, or a long reply would scroll the page's header away.
          "relative grid min-w-0 flex-1 grid-cols-1 lg:min-h-0 lg:grid-rows-[minmax(0,1fr)] lg:overflow-x-clip",
          fill && "min-h-0 grid-rows-[minmax(0,1fr)]",
          // The pane's column follows a dragged width, but never leaves the
          // page less than 30rem, even after the window shrinks.
          open &&
            !leaving &&
            "lg:grid-cols-[minmax(0,1fr)_min(var(--side-pane-width,min(36vw,480px)),calc(100%-30rem))]"
        )}
        style={
          paneWidth.width === null
            ? undefined
            : ({ "--side-pane-width": `${paneWidth.width}px` } as CSSProperties)
        }
      >
        <PageTransition
          ref={(element) => {
            columnRef.current = element
            return assignRef(pageRef, element)
          }}
          className={cn("min-w-0", fill ? "h-full min-h-0" : "lg:h-full lg:overflow-y-auto")}
        >
          {children}
        </PageTransition>
        {open ? (
          <SidePanelLeaving value={leaving}>
          <div
            inert={leaving}
            className={cn(
              "contents lg:block lg:h-full lg:min-w-0",
              leaving
                ? "lg:absolute lg:inset-y-0 lg:right-0 lg:w-[min(var(--side-pane-width,min(36vw,480px)),calc(100%-30rem))] lg:animate-out lg:duration-220 lg:ease-in lg:fill-mode-forwards lg:slide-out-to-right"
                : "lg:relative lg:animate-in lg:duration-350 lg:ease-out lg:slide-in-from-right"
            )}
          >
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
          </SidePanelLeaving>
        ) : null}
      </div>
    </div>
    </PageLeaving>
  )
}

/** What a page knows about its project when Ask Blitz is opened from its header. */
type ProjectAskContext = {
  id: Id<"projects">
  title: string
  /** The page the learner is on, such as "Practice". */
  page: string
  /** Lines about what is on the page, such as its units, for the chat to read. */
  details?: readonly string[]
}

/**
 * Describes a whole project as something to ask about, for the header's Ask
 * Blitz button on pages with no question of their own. The project is
 * attached, so answers search its material.
 */
export function projectAskSubject({ id, title, page, details = [] }: ProjectAskContext): AskSubject {
  const key = `project:${id}`
  return {
    key,
    passage: {
      id: key,
      projectId: id,
      projectTitle: title,
      title: page,
      text: [`Project: ${title}`, `The learner is on the project's ${page} page.`, ...details].join("\n"),
    },
  }
}
