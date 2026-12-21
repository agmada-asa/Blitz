/**
 * Knows which saved chats are on screen in this window.
 *
 * Chat views report themselves here because nothing else can tell: a side
 * pane's chat isn't in the address bar, and a view that was closed can still be
 * streaming a reply that a newer view of the same chat is showing.
 */

/** A set of chats in use, where one chat can be used by several views at once. */
export type ChatPresence = {
  /** Records a view of a chat; the returned function ends it, once. */
  enter: (chatId: string) => () => void
  /** Whether any view of the chat is still recorded. */
  has: (chatId: string) => boolean
}

/** Creates an empty record of chats in use. */
export function createChatPresence(): ChatPresence {
  const views = new Map<string, number>()
  return {
    enter: (chatId) => {
      views.set(chatId, (views.get(chatId) ?? 0) + 1)
      let ended = false
      return () => {
        if (ended) return
        ended = true
        const left = (views.get(chatId) ?? 1) - 1
        if (left) views.set(chatId, left)
        else views.delete(chatId)
      }
    },
    has: (chatId) => views.has(chatId),
  }
}

/** Chats open in any chat view, on screen or behind a side pane's Source tab. */
export const openChats = createChatPresence()

/** Chats the learner can see in a side pane now. */
export const sidePaneChats = createChatPresence()
