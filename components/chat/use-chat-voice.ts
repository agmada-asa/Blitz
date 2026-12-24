"use client"

/** Sends what is asked in a chat without its composer: by voice, or from the lesson beside it. */

import { useEffect, useRef } from "react"

import type { ChatLessonContext, SavedChat } from "@/components/chat/chat-context"
import type { ChatDraft } from "@/components/chat/use-chat-composer"
import type { ChatReplies } from "@/components/chat/use-chat-replies"
import {
  useVoiceSession,
  voiceCutNote,
  type VoiceSession,
} from "@/components/voice/voice-conversation"
import type { Id } from "@/convex/_generated/dataModel"

/** Runs hands-free voice for one chat: the bar takes the composer's place, and the chat keeps every turn. */
export function useChatVoice(
  chatId: Id<"workspaceChats"> | undefined,
  chat: SavedChat | null | undefined,
  { running, send, pause, openAgent, createdChatIdRef }: ChatReplies,
  { files }: ChatDraft
): VoiceSession {
  const lastReply = chat?.messages.findLast((message) => message.role === "assistant")
  const voice = useVoiceSession({
    busy: running,
    onStart: () => openAgent(true),
    onInterrupt: pause,
    onTurn: async (text, cut) => {
      // The first spoken message starts the chat, so it takes the card or files attached here with it.
      const context = chatId ? {} : { attachments: files.attachments }
      if (!(await send({ ...context, message: text, spoken: true, voiceNote: voiceCutNote(cut) })))
        throw new Error("That didn't send. Say it again, or end voice to type it.")
    },
    reply: lastReply
      ? { id: lastReply.id, text: lastReply.content, complete: lastReply.status !== "running" }
      : null,
  })
  // Voice belongs to one chat; switching chats ends it. A new chat getting its id from the first
  // spoken turn is the same conversation, so voice carries on into it.
  const stopVoice = voice.stop
  const voiceChatId = useRef(chatId)
  useEffect(() => {
    if (voiceChatId.current === chatId) return
    const created = !voiceChatId.current && chatId === createdChatIdRef.current
    voiceChatId.current = chatId
    if (!created) stopVoice()
  }, [chatId, createdChatIdRef, stopVoice])
  return voice
}

/**
 * Sends questions from the lesson beside a chat, once the chat has loaded and
 * is free: a Teach voice lesson's spoken ones, and suggestions picked under a
 * section, which go as typed questions.
 *
 * @param setText - Changes the composer, where a suggestion that can't be sent is left.
 */
export function useLessonQuestions(
  lesson: ChatLessonContext | undefined,
  chatId: Id<"workspaceChats"> | undefined,
  chat: SavedChat | null | undefined,
  { running, sendRef }: ChatReplies,
  setText: ChatDraft["setText"]
): void {
  const free = !(chatId && chat === undefined) && !running
  const spoken = lesson?.voice?.ask
  const onSpoken = lesson?.voice?.onAsked
  const spokenId = useRef(0)
  useEffect(() => {
    if (!spoken || spokenId.current === spoken.id || !free) return
    const { id, text, note } = spoken
    spokenId.current = id
    onSpoken?.(id, true, (chat?.messages ?? []).map((message) => message.id))
    void sendRef.current({ message: text, spoken: true, voiceNote: note }).then((sent) => {
      if (!sent) onSpoken?.(id, false)
    })
  }, [spoken, chat, free, onSpoken, sendRef])

  const picked = lesson?.ask
  const onPicked = lesson?.onAsked
  const pickedId = useRef(0)
  useEffect(() => {
    if (!picked || pickedId.current === picked.id || !free) return
    const { id, text } = picked
    pickedId.current = id
    onPicked?.(id, true)
    void sendRef.current({ message: text }).then((sent) => {
      if (sent) return
      // Left in an empty composer, so the learner can send it themselves.
      setText((current) => (current.trim() ? current : text))
      onPicked?.(id, false)
    })
  }, [picked, free, onPicked, sendRef, setText])
}
