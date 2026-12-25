"use client"

/**
 * Reads a saved chat for the screen. It subscribes to the transcript and to the
 * reply being written separately, so a streamed write sends that reply alone
 * instead of the whole chat. The chat screen, the Teach screen and lesson voice
 * all read chats through it.
 */

import { useMemo } from "react"
import { useQuery } from "convex/react"

import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { mergeSavedChat } from "@/lib/saved-chat"

/**
 * Follows one saved chat.
 *
 * @param chatId - The chat to follow; absent to follow none.
 * @returns What `workspaceChats.get` would: null for a deleted chat, undefined
 *   while loading or without a chat. The same object until either half changes.
 */
export function useSavedChat(chatId: Id<"workspaceChats"> | null | undefined) {
  const args = chatId ? { chatId } : "skip"
  const transcript = useQuery(api.workspaceChats.transcript, args)
  // Subscribed while idle too: one started as a turn does would arrive late.
  const writing = useQuery(api.workspaceChats.liveReply, args)
  return useMemo(() => mergeSavedChat(transcript, writing), [transcript, writing])
}
