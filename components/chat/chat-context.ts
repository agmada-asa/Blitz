/** What a chat can be opened about: a study card, a passage, or the lesson beside it. */

import type { FunctionReturnType } from "convex/server"
import type { ReactNode } from "react"

import type { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { ChatMention } from "@/lib/chat-mentions"

/** A saved chat with its messages, as the chat screen loads it. */
export type SavedChat = NonNullable<
  FunctionReturnType<typeof api.workspaceChats.get>
>

/** One saved message of a chat. */
export type SavedChatMessage = SavedChat["messages"][number]

/** One file, link, card or project saved with a chat's messages. */
export type SavedChatAttachment = SavedChat["attachments"][number]

/** Card identity shown while a new card chat waits for its first question. */
export type ChatCard = {
  id: Id<"learningItems">
  projectId: Id<"projects">
  title: string
  sourceLabel: string
}

/** What a Teach screen's side chat knows about the lesson beside it. */
export type ChatLessonContext = {
  /** Module the side chat belongs to; its sources ground the answers. */
  projectId: Id<"projects">
  /**
   * Passage quoted into the composer, sent with the next message. `typed` starts the question,
   * when typing over the selected words is what quoted them.
   */
  quote?: { id: string; messageId: string; text: string; typed?: string }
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
  /** The start of a question from search, put after anything already typed. A new id is a new one. */
  draft?: { id: number; text: string; mentions: readonly ChatMention[] }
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
  /** What the learner typed here before and hasn't sent, which takes the prompt's place. */
  draft?: string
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
  /** The learner changed the unsent message, which the page can pass back as `draft`. */
  onDraftEdited?: (text: string) => void
}
