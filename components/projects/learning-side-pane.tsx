"use client"

/** Hosts source citations, card chats, and passage chats in one responsive side panel. */

import { useSyncExternalStore } from "react"

import type { ChatLessonContext, ChatPassage } from "@/components/chat/chat-context"
import type { LearningSourceSelection, SourceSelection } from "@/components/chat/source-pane"
import { SidePanePartMissing, useSidePaneParts, type SidePaneParts } from "@/components/projects/side-pane-parts"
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
  /** The chat and reader, from a page that already has them. */
  parts?: SidePaneParts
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
  parts,
}: LearningSidePaneProps) {
  const desktop = useSyncExternalStore(
    subscribeDesktop,
    getDesktopSnapshot,
    getServerSnapshot
  )
  const late = useSidePaneParts()
  const loaded = parts ?? late.loaded
  const { failed } = late
  // A lone chat has nothing to switch to, so its title row carries the close button.
  const chatOnly = chatOpen && !sourceSelection
  /** What the chat is about, unless it is a lesson's side chat. */
  const subject = chatCard ?? chatPassage
  const tabs = (
    <Tabs
      value={chatOnly ? "chat" : activeTab}
      onValueChange={(value) => onTabChange(value as LearningSidePaneTab)}
      className="flex min-h-0 flex-1 gap-0"
    >
      {chatOnly ? null : (
        <header className="flex min-h-12 shrink-0 items-center justify-between gap-2 border-b px-3">
          <TabsList className="h-9 w-auto justify-start">
            {sourceSelection ? (
              <TabsTrigger value="source">Source</TabsTrigger>
            ) : null}
            {chatOpen ? <TabsTrigger value="chat">Ask Blitz</TabsTrigger> : null}
          </TabsList>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="shrink-0 gap-1.5 px-2 text-muted-foreground"
            onClick={onCloseTab}
          >
            <CancelIcon size={15} aria-hidden="true" />
            Close {activeTab === "source" ? "source" : "Ask Blitz"}
          </Button>
        </header>
      )}
      {sourceSelection ? (
        <TabsContent
          value="source"
          forceMount
          className="mt-0 flex min-h-0 flex-1 flex-col overflow-hidden data-[state=inactive]:hidden"
        >
          {loaded ? (
            <loaded.SourceReader
              key={
                "kind" in sourceSelection
                  ? `${sourceSelection.sourceId}:${sourceSelection.locator ?? "source"}`
                  : `${sourceSelection.messageId}:${sourceSelection.citationId}`
              }
              selection={sourceSelection}
            />
          ) : (
            <SidePanePartMissing failed={failed} />
          )}
        </TabsContent>
      ) : null}
      {chatOpen && (chatCard || chatPassage || chatLesson) ? (
        <TabsContent
          value="chat"
          forceMount
          className="mt-0 flex min-h-0 flex-1 flex-col overflow-hidden data-[state=inactive]:hidden"
        >
          {loaded ? (
            <loaded.ChatWorkspace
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
              showing={chatOnly || activeTab === "chat"}
              onOpenSource={onOpenSource}
              onClose={chatOnly ? onCloseTab : undefined}
            />
          ) : (
            // The chat brings its own close button; until then this is the only one.
            <SidePanePartMissing failed={failed} onClose={chatOnly ? onCloseTab : undefined} />
          )}
        </TabsContent>
      ) : null}
    </Tabs>
  )

  // One panel for both layouts, so a chat keeps its draft and reply when the window crosses 1024px.
  return (
    <SidePanel
      modal={!desktop}
      label={desktop ? "Learning side panel" : "Learning tools"}
      onEscape={desktop ? onCloseTab : onClose}
    >
      {tabs}
    </SidePanel>
  )
}
