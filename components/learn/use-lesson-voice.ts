"use client"

/**
 * A voice lesson. The tutor reads the lesson aloud as it writes it, and "next"
 * moves on. Anything else the learner says goes to the side chat, so the lesson
 * holds only lesson content; its answer is read, then the lesson carries on
 * from the sentence it was stopped at.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"

import { useSavedChat } from "@/components/chat/use-saved-chat"
import type { LessonVoice } from "@/components/chat/chat-context"
import type { LessonSidePanelState } from "@/components/learn/lesson-side-panel"
import { spokenReplyText } from "@/components/learn/teach-voice"
import type { LessonChat } from "@/components/learn/use-lesson-progress"
import { useVoiceSession, voiceCutNote, type VoiceReply } from "@/components/voice/voice-conversation"
import { cutTextToEnd } from "@/lib/cut-text"
import { TEACH_QUICK_REPLIES, type TeachOutline } from "@/lib/teach"

/**
 * A spoken question for the side chat. `before` is set once it is sent: the messages already in the
 * chat then, so the first reply not among them is its answer.
 */
type VoiceAsk = NonNullable<LessonVoice["ask"]> & { before?: string[] }

/**
 * Runs the voice lesson for a unit's page.
 *
 * @param options.chat - The lesson's chat, once loaded.
 * @param options.receivedNext - Title of the next section, when it came already written.
 * @param options.busy - Whether a reply is being written or sent, or the session is compacting.
 * @param options.showing - Whether the Lesson tab is open; leaving it ends a voice lesson.
 * @param options.send - Sends a lesson message, or resumes the reply `continuationOf`; resolves to
 *   whether it was taken.
 */
export function useLessonVoice({
  chat,
  outline,
  receivedNext,
  busy,
  showing,
  panel,
  send,
}: {
  chat: LessonChat | null | undefined
  outline: TeachOutline | null
  receivedNext: string | undefined
  busy: boolean
  showing: boolean
  panel: LessonSidePanelState
  send: (message: string, continuationOf?: string, spoken?: boolean, after?: string) => Promise<boolean>
}) {
  const lastMessage = chat?.messages.at(-1)
  const [ask, setAsk] = useState<VoiceAsk | null>(null)
  /** The learner said "next" while this message was the latest; nothing is read until a newer one. */
  const [nextFrom, setNextFrom] = useState<string | null>(null)
  const nextHeld = nextFrom !== null && lastMessage?.id === nextFrom
  /** The "next" already sent, so it goes once. */
  const nextSent = useRef<string | null>(null)
  const askCount = useRef(0)
  /** The side chat had been open before voice asked something, so it stays open afterwards. */
  const keepSideChat = useRef(false)
  // The answer is read from the saved side chat, so it carries on if the panel is closed meanwhile.
  const sideChat = useSavedChat(ask?.before ? chat?.teachSideChatId : undefined)
  const sideAnswer = ask?.before
    ? sideChat?.messages.find((message) => message.role === "assistant" && !ask.before?.includes(message.id))
    : undefined
  const lessonReply: VoiceReply =
    lastMessage?.role === "assistant"
      ? { id: lastMessage.id, text: spokenReplyText(lastMessage.content, outline), complete: lastMessage.status !== "running" }
      : null
  const session = useVoiceSession({
    busy: false,
    readOnStart: true,
    onTurn: async (text, cut) => {
      if (text === TEACH_QUICK_REPLIES.next || /^(next|next section|go on|continue|carry on)[.!?]?$/i.test(text.trim())) {
        setAsk(null)
        setNextFrom(lastMessage?.id ?? "")
        return
      }
      if (!ask) keepSideChat.current = panel.chatOpen
      const note = !cut?.heard ? "" : ask
        ? voiceCutNote(cut)
        : `The learner paused the lesson being read aloud to ask this, just after hearing: "${cutTextToEnd(cut.heard, 1500)}".`
      setAsk({ id: ++askCount.current, text, note })
      panel.openChat()
    },
    // After "next", nothing is read until the next section starts.
    reply: nextHeld
      ? null
      : ask
        ? sideAnswer ? { id: sideAnswer.id, text: sideAnswer.content, complete: sideAnswer.status !== "running" } : null
        : lessonReply,
    onReplyDone: (id) => {
      if (!ask || id !== sideAnswer?.id) return
      // The answer has been read: back to the lesson. A phone's full-screen side chat closes so the
      // lesson shows again, unless the learner had it open already.
      setAsk(null)
      if (!keepSideChat.current && !window.matchMedia("(min-width: 1024px)").matches) panel.close()
    },
  })
  const report = session.report
  const on = session.phase !== "off"

  const currentAsk = useRef(ask)
  // A layout effect, so it is current before the side chat's own effect sends the ask and reports back.
  useLayoutEffect(() => { currentAsk.current = ask })
  /** The side chat sent the question, or couldn't, in which case the lesson carries on. */
  const onAsked = useCallback((id: number, sent: boolean, before?: string[]) => {
    // A send settles only when its reply stream ends, by which time the answer may have been read.
    if (currentAsk.current?.id !== id) return
    setAsk((current) => (current?.id !== id ? current : sent ? { ...current, before: before ?? [] } : null))
    if (!sent) report("Your question didn't reach the side chat. Ask it again.")
  }, [report, setAsk])

  // "Next" goes to the tutor once the section being written has finished, and
  // any compaction after it, which the server refuses messages during.
  useEffect(() => {
    if (!nextHeld || !on || busy || nextSent.current === nextFrom) return
    nextSent.current = nextFrom
    // A failed reply is resumed, as the dock does; moving on from it could
    // repeat its section if its progress wasn't saved. A section that needs no
    // reply is shown instead, as the dock offers.
    const failed =
      lastMessage?.role === "assistant" && lastMessage.status === "failed" && !receivedNext
    void send(
      failed ? "" : TEACH_QUICK_REPLIES.next,
      failed ? nextFrom : undefined,
      true,
      failed ? undefined : nextFrom
    )
      .then((sent) => {
        // A resumed reply keeps its id, so the next "next" must be free to go.
        if (sent && failed) nextSent.current = null
        if (sent) return
        // Saying "next" again retries it; the dock that shows send errors is hidden during voice.
        nextSent.current = null
        report("The next section didn't start. Say next again.")
      })
      .finally(() => setNextFrom(null))
  }, [nextHeld, nextFrom, on, busy, send, report, lastMessage, receivedNext])

  // Leaving the lesson ends a voice lesson, whose controls are on it.
  const stop = session.stop
  useEffect(() => {
    if (!showing) stop()
  }, [showing, stop])

  const say = session.say
  /** Moves the lesson on, as saying "next" does. */
  const next = useCallback(() => say(TEACH_QUICK_REPLIES.next), [say])

  return {
    session,
    /** Whether a voice lesson is running. */
    on,
    /** The question waiting for the side chat to send it. */
    ask: ask && !ask.before ? { id: ask.id, text: ask.text, note: ask.note } : null,
    onAsked,
    /** Starts voice afresh, without a question or "next" left from an earlier session. */
    start: (): void => {
      setAsk(null)
      setNextFrom(null)
      session.start()
    },
    next,
  }
}
