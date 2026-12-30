"use client"

/**
 * Lets a learner jump between the messages they sent in a long chat, and knows
 * which one they are reading. `chat-workspace` shows the marks as ticks where
 * there is room beside the messages, and as a list in the chat's menu where
 * there isn't; `message-markers` and `sent-messages-dialog` draw them.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react"

import type { SavedChatMessage } from "@/components/chat/chat-context"
import type { useFollowLatest } from "@/components/chat/use-follow-latest"
import { useKeptWhileSame } from "@/hooks/use-kept-while-same"
import { messageBeingRead, messageMarkers } from "@/lib/client/message-markers"
import { viewTop } from "@/lib/client/view-top"

/** Narrowest chat, in pixels, with space for ticks beside its 696px column of messages. */
const ROOM_FOR_TICKS = 816

/** Space left above a message that is jumped to, in pixels. */
const SPACE_ABOVE = 24

/** Class that lights a message's bubble once; its keyframes are in `app/globals.css`. */
const LANDED_CLASS = "message-landed"

/** Finds the learner's messages on screen, in order. `MessageRow` marks each with its ID. */
function sentRows(scroller: HTMLElement): HTMLElement[] {
  return [...scroller.querySelectorAll<HTMLElement>("[data-sent-message]")]
}

/** Lights a message's bubble for a moment, so it is clear where a jump landed. */
function light(row: HTMLElement): void {
  const bubble = row.querySelector<HTMLElement>("[data-message-bubble]")
  if (!bubble) return
  bubble.classList.remove(LANDED_CLASS)
  // Reading the layout lets the same message light up twice in a row.
  void bubble.offsetWidth
  bubble.classList.add(LANDED_CLASS)
  bubble.addEventListener("animationend", () => bubble.classList.remove(LANDED_CLASS), {
    once: true,
  })
}

/** Moves the keyboard and screen readers to a message, which isn't otherwise a stop. */
function focusRow(row: HTMLElement): void {
  row.tabIndex = -1
  row.addEventListener("blur", () => row.removeAttribute("tabindex"), { once: true })
  row.focus({ preventScroll: true })
}

/** The marks of the chat on screen and what they do. */
export type MessageMarkers = ReturnType<typeof useMessageMarkers>

/**
 * Follows the learner's messages in the chat on screen.
 *
 * @param messages - The chat's messages.
 * @param scrollerRef - What the messages scroll in.
 * @param jumpTo - Scrolls there, from `useFollowLatest`.
 * @param isJumping - Whether that is still moving.
 * @returns `markers`, empty in a short chat; `hasRoom`, whether ticks fit beside
 *   the messages; and callbacks that never change, to find the message being read
 *   and to jump to one.
 */
export function useMessageMarkers(
  messages: readonly SavedChatMessage[],
  {
    scrollerRef,
    jumpTo,
    isJumping,
  }: Pick<ReturnType<typeof useFollowLatest>, "jumpTo" | "isJumping"> & {
    scrollerRef: RefObject<HTMLDivElement | null>
  }
) {
  // A reply being written makes a new list of messages each time, but not new marks.
  const markers = useKeptWhileSame(useMemo(() => messageMarkers(messages), [messages]))
  const [hasRoom, setHasRoom] = useState(false)
  /**
   * The message last jumped to and where that left the chat. Near the end a chat
   * can't scroll far enough to put it at the top, where it would count as being read.
   */
  const landedRef = useRef<{ id: string; top: number }>(undefined)

  useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    const observer = new ResizeObserver(() => {
      // Out of sight, as behind a panel's other tab, there is no width to read.
      if (scroller.clientWidth) setHasRoom(scroller.clientWidth >= ROOM_FOR_TICKS)
    })
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [scrollerRef])

  /** Finds the ID of the message being read. */
  const reading = useCallback((): string | undefined => {
    const scroller = scrollerRef.current
    if (!scroller) return undefined
    const rows = sentRows(scroller)
    const landed = landedRef.current
    if (
      landed &&
      (isJumping() || Math.abs(scroller.scrollTop - landed.top) < 2) &&
      rows.some((row) => row.dataset.sentMessage === landed.id)
    )
      return landed.id
    const top = viewTop(scroller)
    return rows[
      messageBeingRead(
        rows.map((row) => row.getBoundingClientRect().top - top),
        scroller.getBoundingClientRect().bottom - top,
        scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 2
      )
    ]?.dataset.sentMessage
  }, [scrollerRef, isJumping])

  /**
   * Brings a message to the top of the chat and lights it.
   *
   * @param focus - Whether to move the keyboard there too, when it picked the message.
   */
  const jump = useCallback(
    (id: string, focus: boolean): void => {
      const scroller = scrollerRef.current
      const row = scroller && sentRows(scroller).find((item) => item.dataset.sentMessage === id)
      if (!row) return
      const below = row.getBoundingClientRect().top - viewTop(scroller)
      landedRef.current = { id, top: jumpTo(scroller.scrollTop + below - SPACE_ABOVE) }
      light(row)
      if (focus) focusRow(row)
    },
    [scrollerRef, jumpTo]
  )

  return { markers, hasRoom, reading, jump }
}
