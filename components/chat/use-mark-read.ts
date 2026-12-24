"use client"

/** Marks a chat read once the learner has seen it. */

import { useMutation } from "convex/react"
import { useEffect, type RefObject } from "react"

import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { messageForError } from "@/lib/utils"

/**
 * Clears the unread marker when viewing or focusing the active chat.
 *
 * @param options.unread - Whether the chat on screen is marked unread.
 * @param options.historyOpen - Whether the list of chats is open.
 * @param options.isCovered - Whether that list, when open, covers the chat.
 * @param options.unreadRef - Chat the learner marked unread themselves, which stays so.
 * @param options.onError - Shows a failure; it must keep its identity between renders.
 */
export function useMarkRead({
  chatId,
  unread,
  historyOpen,
  isCovered,
  embedded,
  unreadRef,
  onError,
}: {
  chatId: Id<"workspaceChats"> | undefined
  unread: boolean
  historyOpen: boolean
  isCovered: (embedded: boolean) => boolean
  embedded: boolean
  unreadRef: RefObject<Id<"workspaceChats"> | undefined>
  onError: (message: string) => void
}): void {
  const setChatUnread = useMutation(api.workspaceChats.setUnread)
  useEffect(() => {
    if (!chatId || !unread) return
    if (unreadRef.current === chatId) return
    // A reply that arrives while the list covers the chat hasn't been seen.
    if (historyOpen && isCovered(embedded)) return

    // If the document is hidden, wait until the user returns to this window or tab.
    if (document.visibilityState !== "visible") {
      const handleVisible = () => {
        if (document.visibilityState !== "visible") return
        unreadRef.current = undefined
        void setChatUnread({ chatId, unread: false }).catch(() => {})
      }
      document.addEventListener("visibilitychange", handleVisible, { once: true })
      window.addEventListener("focus", handleVisible, { once: true })
      return () => {
        document.removeEventListener("visibilitychange", handleVisible)
        window.removeEventListener("focus", handleVisible)
      }
    }

    void setChatUnread({ chatId, unread: false }).catch((cause) => {
      onError(messageForError(cause, "This chat could not be marked as read."))
    })
  }, [chatId, embedded, historyOpen, isCovered, onError, setChatUnread, unread, unreadRef])
}
