"use client"

/**
 * Opens general workspace chat or a new card chat. Legacy card deep links
 * (`projectId` and `itemId`) open the project's workspace chat.
 */

import { use, type ReactNode } from "react"
import { useQuery } from "convex/react"
import { ChatWorkspace } from "@/components/chat/chat-workspace"
import { PageTransition } from "@/components/motion/page-transition"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"

/** Accepts only the lowercase encoded shape used by Convex document IDs. */
function chatIdFromQuery(value?: string): Id<"workspaceChats"> | undefined {
  return value && /^[a-z0-9]{32}$/.test(value)
    ? (value as Id<"workspaceChats">)
    : undefined
}

/** Fills the page with one line while what a link opens is loading, or when it is gone. */
function ChatPageMessage({ alert = false, children }: { alert?: boolean; children: ReactNode }) {
  return (
    <main className="flex min-h-[calc(100svh-68px-env(safe-area-inset-bottom))] items-center justify-center px-5">
      <p className="text-base text-muted-foreground" role={alert ? "alert" : "status"}>
        {children}
      </p>
    </main>
  )
}

/** What a link to the chat page can carry. */
type ChatPageProps = {
  searchParams: Promise<{
    projectId?: string
    itemId?: string
    cardProjectId?: string
    cardId?: string
    prompt?: string
    chatId?: string
  }>
}

/** Renders the chat, which slides in as the page opens but not as chats are switched. */
export default function ChatPage(props: ChatPageProps) {
  return (
    <PageTransition>
      <ChatRoute {...props} />
    </PageTransition>
  )
}

/** Routes card links and legacy card links to workspace chat. */
function ChatRoute({ searchParams }: ChatPageProps) {
  const { projectId, itemId, cardProjectId, cardId, prompt, chatId } =
    use(searchParams)
  const newCard = useQuery(
    api.conversations.getAttachment,
    cardProjectId && cardId
      ? {
          projectId: cardProjectId as Id<"projects">,
          itemId: cardId as Id<"learningItems">,
        }
      : "skip"
  )
  const workingProject = useQuery(
    api.projects.getProject,
    projectId ? { projectId: projectId as Id<"projects"> } : "skip"
  )
  if (cardProjectId && cardId) {
    if (newCard === undefined) return <ChatPageMessage>Loading card…</ChatPageMessage>
    if (!newCard)
      return <ChatPageMessage alert>That card is no longer available.</ChatPageMessage>
    return (
      <ChatWorkspace
        key={`${newCard.projectId}:${newCard.id}`}
        initialCard={newCard}
        initialPrompt={prompt}
      />
    )
  }
  if (!projectId || !itemId)
    if (projectId && workingProject === undefined)
      return <ChatPageMessage>Loading project…</ChatPageMessage>
  if (projectId && workingProject === null)
    return <ChatPageMessage alert>That project is no longer available.</ChatPageMessage>
  return (
    <ChatWorkspace
      key={`${workingProject?._id ?? "chat"}:${chatId ?? "new"}`}
      initialChatId={chatIdFromQuery(chatId)}
      initialProject={
        workingProject
          ? { _id: workingProject._id, title: workingProject.title }
          : undefined
      }
    />
  )
}
