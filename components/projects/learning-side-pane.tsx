"use client"

/** Hosts source citations, card chats, and passage chats in one responsive side panel. */

import { useEffect, useRef, useState, useSyncExternalStore } from "react"

import type { ChatLessonContext, ChatPassage } from "@/components/chat/chat-context"
import { ChatWorkspace } from "@/components/chat/chat-workspace"
import {
  CloseSourceButton,
  SourceReader,
  type LearningSourceSelection,
  type SourceSelection,
} from "@/components/chat/source-pane"
import { Button } from "@/components/ui/button"
import { CancelIcon } from "@/components/ui/icon"
import { SidePanel } from "@/components/ui/side-panel"
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs"
import type { Id } from "@/convex/_generated/dataModel"
import { cn } from "@/lib/utils"

/** Identifies which learning tool is visible in the side panel. */
export type LearningSidePaneTab = "source" | "chat"

/** Supplies the card and source context for a new learning chat. */
export type LearningChatCard = {
  /** Convex identity of the learning card attached to the new chat. */
  id: Id<"learningItems">
  /** Convex identity of the project that owns the learning card. */
  projectId: Id<"projects">
  /** Card title shown in the chat context and assistant greeting. */
  title: string
  /** Comma separated source names used to ground the chat context. */
  sourceLabel: string
  /**
   * Unsent message the composer starts with, for the learner to edit or send. One that arrives
   * later, as after another wrong answer, replaces it unless the learner typed something else.
   */
  prompt?: string
  /** Chat already started about this card, reopened instead of starting another. */
  chatId?: Id<"workspaceChats">
  /** The card's first message is on its way from a pane since closed, so another can't start a second chat. */
  starting?: boolean
  /** The card's first message was sent, then either saved a chat or failed. */
  onChatStarting?: (starting: boolean) => void
  /** A message reached the card's chat; the first one saves it, so the page can pass it back as `chatId`. */
  onChatStarted?: (chatId: Id<"workspaceChats">) => void
  /** The chat on screen was deleted, so the page stops passing it back as `chatId`. */
  onChatDeleted?: (chatId: Id<"workspaceChats">) => void
  /** The learner changed the unsent message, which the page can pass back as `prompt`; empty once it is sent. */
  onDraftEdited?: (text: string) => void
}

/** Accepts either a learning path source reference or a chat citation. */
export type LearningPanelSelection =
  | LearningSourceSelection
  | SourceSelection

/** Props keep tab selection and panel lifetime owned by the surrounding study page. */
type LearningSidePaneProps = {
  /** Citation currently shown in the Source tab, when one is open. */
  sourceSelection?: LearningPanelSelection
  /** Whether the Ask Blitz tab is open. */
  chatOpen: boolean
  /** Current card context for the Ask Blitz tab. */
  chatCard?: LearningChatCard
  /** Selected transcript context for a listening room chat. */
  chatPassage?: ChatPassage
  /** Lesson context for a Teach screen's side chat. */
  chatLesson?: ChatLessonContext
  /** Saved side chat to reopen beside the lesson. */
  lessonChatId?: Id<"workspaceChats">
  /** Selected side panel tab. */
  activeTab: LearningSidePaneTab
  /** Changes the selected side panel tab. */
  onTabChange: (tab: LearningSidePaneTab) => void
  /** Closes the selected tab while keeping other open tabs available. */
  onCloseTab: () => void
  /** Closes every tab when the full-screen panel on a narrow window is dismissed. */
  onClose: () => void
  /** Opens chat citations in the Source tab. */
  onOpenSource: (selection: SourceSelection) => void
}

/** Subscribes to the desktop breakpoint used by the learning workspace. */
function subscribeDesktop(callback: () => void): () => void {
  const media = window.matchMedia("(min-width: 1024px)")
  media.addEventListener("change", callback)
  return () => media.removeEventListener("change", callback)
}

/** Reads whether the viewport can display a persistent side panel. */
function getDesktopSnapshot(): boolean {
  return window.matchMedia("(min-width: 1024px)").matches
}

/** Keeps the initial render in the mobile-safe layout until the client loads. */
function getServerSnapshot(): boolean {
  return false
}

/** Displays source citations and card or passage chats in desktop tabs or a full-screen mobile panel. */
export function LearningSidePane({
  sourceSelection,
  chatOpen,
  chatCard,
  chatPassage,
  chatLesson,
  lessonChatId,
  activeTab,
  onTabChange,
  onCloseTab,
  onClose,
  onOpenSource,
}: LearningSidePaneProps) {
  const desktop = useSyncExternalStore(
    subscribeDesktop,
    getDesktopSnapshot,
    getServerSnapshot
  )
  // One of them alone has nothing to switch to, so its own header carries the close button.
  const chatOnly = chatOpen && !sourceSelection
  const tabbed = chatOpen && Boolean(sourceSelection)
  const onChat = activeTab === "chat"
  /** Where the chat puts its buttons, in the row with the tabs. */
  const [chatActions, setChatActions] = useState<HTMLElement | null>(null)
  const closeLabel = `Close ${onChat ? "Ask Blitz" : "source"}`
  const paneRef = useRef<HTMLDivElement>(null)
  /** Whether one of two tabs is being closed, which takes whatever had the keyboard with it. */
  const closingTab = useRef(false)

  /** Closes the tab that is showing. */
  const closeTab = () => {
    closingTab.current = tabbed
    onCloseTab()
  }

  // The keyboard goes to the close button of the one that is left, so Escape still works there.
  useEffect(() => {
    if (tabbed || !closingTab.current) return
    closingTab.current = false
    paneRef.current?.querySelector<HTMLElement>("[data-close-pane]")?.focus()
  }, [tabbed])

  /** What the chat is about, unless it is a lesson's side chat. */
  const subject = chatCard ?? chatPassage
  const tabs = (
    <Tabs
      ref={paneRef}
      value={chatOnly ? "chat" : activeTab}
      onValueChange={(value) => onTabChange(value as LearningSidePaneTab)}
      className="flex min-h-0 flex-1 gap-0"
    >
      {tabbed ? (
        <header
          // Moves the window, so it stops short of the pane's edge, which resizes it.
          data-window-drag=""
          // The narrowest phones have room for all of it only with the buttons closer together.
          className="group/tabs ml-2 flex h-14 shrink-0 items-center justify-between gap-1 pr-2 pl-1 max-[24rem]:gap-0 max-[24rem]:[&_[data-size=icon-pill]]:w-9"
        >
          {/* The chat's find bar needs the whole row while it is open. */}
          <TabsList className={cn("shrink-0", onChat && "group-has-[[role=search]]/tabs:hidden")}>
            <TabsTrigger value="source" className="max-[22.5rem]:px-2">Source</TabsTrigger>
            <TabsTrigger value="chat" className="max-[22.5rem]:px-2">Ask Blitz</TabsTrigger>
          </TabsList>
          <div
            ref={setChatActions}
            className={cn("flex min-w-0 flex-1 items-center justify-end gap-1 max-[24rem]:gap-0", !onChat && "hidden")}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-pill"
            className={cn(
              "text-muted-foreground hover:text-foreground",
              onChat && "group-has-[[role=search]]/tabs:hidden"
            )}
            aria-label={closeLabel}
            title={closeLabel}
            onClick={closeTab}
          >
            <CancelIcon aria-hidden="true" />
          </Button>
        </header>
      ) : null}
      {sourceSelection ? (
        <TabsContent
          value="source"
          forceMount
          className="relative mt-0 flex min-h-0 flex-1 flex-col overflow-hidden data-[state=inactive]:hidden"
        >
          {tabbed ? null : <CloseSourceButton onClick={onCloseTab} />}
          <SourceReader
            underTabs={tabbed}
            key={
              "kind" in sourceSelection
                ? `${sourceSelection.sourceId}:${sourceSelection.locator ?? "source"}`
                : `${sourceSelection.messageId}:${sourceSelection.citationId}`
            }
            selection={sourceSelection}
          />
        </TabsContent>
      ) : null}
      {chatOpen && (chatCard || chatPassage || chatLesson) ? (
        <TabsContent
          value="chat"
          forceMount
          className="mt-0 flex min-h-0 flex-1 flex-col overflow-hidden data-[state=inactive]:hidden"
        >
          <ChatWorkspace
            key={chatCard?.id ?? chatPassage?.id ?? "lesson"}
            // A saved chat already holds its card or passage, and either always starts a new chat.
            initialCard={subject?.chatId ? undefined : chatCard}
            initialPrompt={subject?.prompt}
            initialPassage={subject?.chatId ? undefined : chatPassage}
            initialChatId={subject ? subject.chatId : lessonChatId}
            lesson={chatLesson}
            cardChatStarting={subject?.starting}
            onCardChatStarting={subject?.onChatStarting}
            onCardChatStarted={subject?.onChatStarted}
            onChatDeleted={subject?.onChatDeleted}
            onDraftEdited={subject?.onDraftEdited}
            embedded
            showing={chatOnly || onChat}
            actionsSlot={tabbed ? chatActions : undefined}
            onOpenSource={onOpenSource}
            onClose={chatOnly ? onCloseTab : undefined}
          />
        </TabsContent>
      ) : null}
    </Tabs>
  )

  // One panel for both layouts, so a chat keeps its draft and reply when the window crosses 1024px.
  return (
    <SidePanel
      modal={!desktop}
      label={desktop ? "Learning side panel" : "Learning tools"}
      onEscape={desktop ? closeTab : onClose}
    >
      {tabs}
    </SidePanel>
  )
}
