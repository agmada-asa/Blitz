"use client"

/** Takes the Chat page to what search opened it for: a message in a chat, or something to ask in a new one. */

import { useEffect, useRef, type RefObject } from "react"

import type { SavedChat } from "@/components/chat/chat-context"
import { projectAttachment, type ChatDraft } from "@/components/chat/use-chat-composer"
import type { ChatReplies } from "@/components/chat/use-chat-replies"
import type { Id } from "@/convex/_generated/dataModel"
import { arriveAt, showRange } from "@/lib/client/find-text"
import { takeAsk, type PendingAsk } from "@/lib/client/pending-ask"
import { linkedWordsMatcher } from "@/lib/search"

/** A message found in search, and the words in it to light up. */
export type FoundMessage = { id: string; words?: string }

/**
 * Goes to a message once its chat has loaded, lighting up what was searched for.
 *
 * @param chatId - The chat the message is in. Another chat opened first leaves it be.
 * @param scrollTo - Scrolls the chat, which has to know when it is moved.
 */
export function useFoundMessage(
  found: FoundMessage | undefined,
  chatId: Id<"workspaceChats"> | undefined,
  chat: SavedChat | null | undefined,
  scrollerRef: RefObject<HTMLDivElement | null>,
  scrollTo: (top: number) => void
): void {
  const wentRef = useRef(false)
  const loaded = Boolean(chat && chat.id === chatId && chat.messages.length)
  useEffect(() => {
    const scroller = scrollerRef.current
    if (!found || !loaded || !scroller || wentRef.current) return
    wentRef.current = true
    const id = CSS.escape(found.id)
    // A message can have been deleted since, as when an earlier one was edited.
    const row = scroller.querySelector(`[data-sent-message="${id}"], [data-message-id="${id}"]`)
    if (!row) return
    const matcher = linkedWordsMatcher(found.words)
    if (matcher && arriveAt(row, matcher, { scroller, scrollTo })) return
    const range = document.createRange()
    range.selectNodeContents(row)
    range.collapse(true)
    showRange(range, scroller, scrollTo)
  }, [found, loaded, scrollTo, scrollerRef])
}

/**
 * Sends a question asked in search. The start of one was left in the composer
 * instead, which gets the keyboard for it to be finished.
 */
export function useAsked(
  asked: PendingAsk | undefined,
  { sendRef }: ChatReplies,
  { setText }: Pick<ChatDraft, "setText">,
  inputRef: RefObject<HTMLTextAreaElement | null>
): void {
  useEffect(() => {
    if (!asked) return
    if (!asked.send) {
      const field = inputRef.current
      field?.focus()
      field?.setSelectionRange(field.value.length, field.value.length)
      return
    }
    if (!takeAsk(asked.id)) return
    const attachments = asked.project ? [projectAttachment(asked.project)] : []
    void sendRef.current({ message: asked.text, attachments }).then((sent) => {
      // Left in an empty composer, so the learner can send it themselves.
      if (!sent) setText((current) => (current.trim() ? current : asked.text))
    })
  }, [asked, inputRef, sendRef, setText])
}
