/**
 * Holds a message on its way to the Chat page: from search to a new chat, or
 * one being written in a side pane whose chat is opened there. It waits here
 * rather than in the address, so that a link can never send a message for the
 * learner.
 */

import type { Id } from "@/convex/_generated/dataModel"
import type { SearchAsk } from "@/lib/search-ask"

/** A message for a chat about to open. */
export type PendingAsk = SearchAsk & {
  /** Its name in the address that opens the chat. */
  id: string
  /** The saved chat it was being written in. Without one it is for a new chat. */
  chatId?: Id<"workspaceChats">
  /** Whether the learner typed it, so it comes along to other chats as their own words do. */
  typed?: boolean
  /** The project the chat belongs to, when search was narrowed to one. */
  project?: { _id: Id<"projects">; title: string }
}

/** The last message asked. Only one is ever on its way. */
let held: PendingAsk | undefined

/** Messages that have been sent, which going back must not send again. */
const taken = new Set<string>()

let count = 0

/** Keeps a message until its chat opens. Returns its name for the address. */
export function holdAsk(ask: Omit<PendingAsk, "id">): string {
  held = { ...ask, id: String(++count) }
  return held.id
}

/** Reads a message that hasn't been sent. After a reload there is none, and its chat starts empty. */
export function readAsk(id: string | undefined): PendingAsk | undefined {
  return held && held.id === id && !taken.has(held.id) ? held : undefined
}

/** Claims a message for sending. True only the first time. */
export function takeAsk(id: string): boolean {
  if (taken.has(id)) return false
  taken.add(id)
  return true
}
