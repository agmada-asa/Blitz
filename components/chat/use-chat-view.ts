"use client"

/** Tracks which chat a chat screen is showing, and the follow-ups waiting in it. */

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react"

import type { DraftAttachment } from "@/components/chat/composer-attachments"
import type { FloatingAnnotation } from "@/components/chat/floating-annotation-chip"
import type { Id } from "@/convex/_generated/dataModel"
import { openChats, sidePaneChats } from "@/lib/client/chat-presence"
import {
  createMessageQueue,
  type QueuedMessage,
} from "@/lib/client/queued-chat-messages"

/** A follow-up written in the composer, waiting to be sent. */
export type QueuedFollowUp = QueuedMessage<DraftAttachment, FloatingAnnotation>

/** Follow-ups waiting in every chat, shared so a reopened pane finds its own. */
export const queuedMessages = createMessageQueue<QueuedFollowUp>()

/** The chat on screen, readable both from a render and from callbacks that outlive one. */
export type ChatView = ReturnType<typeof useChatView>

/**
 * Follows the chat on screen. Successive new chats have no ID to tell them
 * apart, so each change of chat also gets a view number.
 *
 * @param options.initialChatId - Chat to open first; a new chat without one.
 * @param options.embedded - Whether the screen is a panel beside something else.
 * @param options.showing - Whether an embedded chat can be seen.
 */
export function useChatView({
  initialChatId,
  embedded,
  showing,
}: {
  initialChatId: Id<"workspaceChats"> | undefined
  embedded: boolean
  showing: boolean
}) {
  const [chatId, setChatId] = useState(initialChatId)
  const [number, setNumber] = useState(0)
  /** Visible chat, read by stream callbacks that outlive the render that started them. */
  const chatIdRef = useRef(chatId)
  const numberRef = useRef(0)
  /** Whether this view is still mounted; its replies can outlive it. */
  const mountedRef = useRef(false)
  /** Message whose edit, branch, steer or continuation is under way. */
  const [actionId, setActionId] = useState<string>()
  /** The paused reply the learner left as it is, to ask something else. */
  const [dismissedId, setDismissedId] = useState<string>()
  /** Names this view's unsaved chats in the queue, which have no chat ID yet. */
  const composerId = useId()
  /** The follow-ups waiting in the visible chat, and what holds them. */
  const queued = useSyncExternalStore(
    queuedMessages.subscribe,
    () => queuedMessages.get(chatId ?? `${composerId}:${number}`),
    () => undefined
  )
  // Lets notifications and a closed view's reply know this chat is open, and whether it can be seen.
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  useEffect(() => (chatId ? openChats.enter(chatId) : undefined), [chatId])
  useEffect(
    () =>
      chatId && embedded && showing ? sidePaneChats.enter(chatId) : undefined,
    [chatId, embedded, showing]
  )

  /** Names the visible chat in the queue, from refs so stream callbacks can use it. */
  const queueKey = (): string =>
    chatIdRef.current ?? `${composerId}:${numberRef.current}`

  return {
    chatId,
    chatIdRef,
    number,
    numberRef,
    mountedRef,
    queued,
    actionId,
    setActionId,
    dismissedId,
    setDismissedId,
    queueKey,
    /** Deletes one of the visible chat's follow-ups before it is sent, or all of them without an ID. */
    dropQueued: (id?: string): void => {
      if (id) queuedMessages.take(queueKey(), id)
      else queuedMessages.clear(queueKey())
    },
    /**
     * Switches the visible chat; undefined shows a new one. A reply streaming
     * elsewhere keeps running, but its busy state and message action stay with
     * the chat it belongs to.
     */
    show: (next: Id<"workspaceChats"> | undefined): void => {
      numberRef.current += 1
      chatIdRef.current = next
      setNumber(numberRef.current)
      setChatId(next)
      setActionId(undefined)
      setDismissedId(undefined)
    },
  }
}
