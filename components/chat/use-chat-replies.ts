"use client"

/**
 * Sends a chat's messages and follows their replies: continuing, pausing and
 * steering one, editing or branching from a message, and holding follow-ups
 * until the reply before each has ended.
 *
 * Replies are tracked per chat, so the learner can open another chat, or start
 * a new one, while a reply is being written.
 */

import { useMutation } from "convex/react"
import { useEffect, useRef, useState, type RefObject } from "react"

import type { ChatLessonContext, SavedChat } from "@/components/chat/chat-context"
import { attachedCard, chatTurnBody, sendsWithoutText } from "@/components/chat/chat-turn-request"
import type { DraftAttachment } from "@/components/chat/composer-attachments"
import { mentionAttachment, mentionedBy, rememberDraft } from "@/components/chat/draft-mentions"
import type { FloatingAnnotation } from "@/components/chat/floating-annotation-chip"
import type { ChatAgentSettings } from "@/components/chat/use-chat-agent-settings"
import type { ChatDraft } from "@/components/chat/use-chat-composer"
import type { AskingPage, ChatPages } from "@/components/chat/use-chat-pages"
import { queuedMessages, type ChatView, type QueuedFollowUp } from "@/components/chat/use-chat-view"
import type { LiveReply } from "@/components/chat/use-live-reply"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { newChatFolderId } from "@/lib/chat-folder"
import { mentionsIn } from "@/lib/chat-mentions"
import { openChats } from "@/lib/client/chat-presence"
import { openChatAgent } from "@/lib/client/open-chat-agent"
import { canSendWatched, canSteer } from "@/lib/client/queued-chat-messages"
import { readChatEvents } from "@/lib/client/workspace-chat-events"
import { cutText } from "@/lib/cut-text"
import {
  EXPLAIN_PASSAGE_MESSAGE,
  LESSON_SECTION_LABEL_PREFIX,
} from "@/lib/lesson-passage"
import { messageForError } from "@/lib/utils"
import { VIZ_ATTACHMENT_PREFIX } from "@/lib/viz-pages"

/** Optional overrides for standard, edited, and continued chat submissions. */
export type SendMessageOptions = {
  spoken?: boolean
  /** Context for the model about the last spoken reply; never shown or saved as the learner's words. */
  voiceNote?: string
  message?: string
  chatId?: Id<"workspaceChats">
  continuationOf?: Id<"workspaceChatMessages">
  steeringPrompt?: string
  attachments?: DraftAttachment[]
  annotations?: FloatingAnnotation[]
  /**
   * The follow-up this sends. It isn't in the composer, which is left alone, and
   * it goes back in the queue if it can't be sent.
   */
  fromQueue?: QueuedFollowUp
  /** Whether it goes because the reply before it ended, rather than because the learner just pressed something. */
  byItself?: boolean
  /** Project this chat gets full access to from this message on, to build a lab in. */
  buildIn?: Id<"projects">
  /** Interactive page the message comes from, which goes with it even if the learner hasn't used it. */
  page?: AskingPage
  /**
   * An earlier message this one replaces, with everything after it. It has a
   * field of its own, so the composer is left alone.
   */
  edit?: {
    messageId: Id<"workspaceChatMessages">
    /** Called once it is saved, if its chat is still on screen, to close the field. */
    onSaved: () => void
  }
}

/** One reply this workspace is streaming. */
type InFlightReply = {
  /** Saved chat receiving the reply; unset until a new chat's first turn starts. */
  chatId?: Id<"workspaceChats">
  /** View that sent the reply, used to match a new chat before it is saved. */
  view: number
  controller: AbortController
  /** Set when the learner pauses or steers, so the abort is not reported as an error. */
  pausedByUser: boolean
  promise?: Promise<boolean>
}

/** Sending, and the state of the replies being written. */
export type ChatReplies = ReturnType<typeof useChatReplies>

/**
 * Finds the reply streaming into one chat, or into the unsaved chat of one view.
 *
 * @param replies - Replies currently in flight.
 * @param chatId - Visible saved chat, or undefined for a new chat.
 * @param view - Visible view number; distinguishes successive new chats.
 * @returns The matching reply, if any.
 */
function replyForView(
  replies: readonly InFlightReply[],
  chatId: Id<"workspaceChats"> | undefined,
  view: number
): InFlightReply | undefined {
  return replies.find((reply) =>
    reply.chatId ? reply.chatId === chatId : !chatId && reply.view === view
  )
}

/**
 * Turns the quoted lesson passage into an annotation on the message sent
 * with it, numbered after any annotations on this chat's own replies.
 *
 * @param message - The question being sent, which becomes the annotation's note.
 * @param others - The other annotations going with this message.
 * @returns The annotation, or nothing when no passage is quoted.
 */
function lessonQuoteAnnotation(
  quote: ChatLessonContext["quote"],
  message: string,
  others: readonly FloatingAnnotation[]
): FloatingAnnotation[] {
  if (!quote) return []
  return [
    {
      id: quote.id,
      number: others.length + 1,
      messageId: quote.messageId,
      selectedText: quote.text,
      note: message,
    },
  ]
}

/**
 * Attaches the lesson section being read. It goes along once, so answers can
 * draw on the rest of it.
 */
function lessonSectionAttachment(
  section: ChatLessonContext["section"],
  chat: SavedChat | null | undefined
): DraftAttachment[] {
  if (!section) return []
  const label = cutText(`${LESSON_SECTION_LABEL_PREFIX}${section.title}`, 255)
  if (chat?.attachments.some((item) => item.label === label)) return []
  return [{ id: `lesson:${label}`, kind: "file", label, text: section.text }]
}

/** Keeps what a chat has left when one of its messages is edited: the messages before it, and what is attached to them or to it. */
function beforeEdit(chat: SavedChat, messageId: string): SavedChat {
  const index = chat.messages.findIndex(({ id }) => id === messageId)
  if (index < 0) return chat
  const removed = new Set(
    chat.messages.slice(index + 1).map(({ clientMessageId }) => clientMessageId)
  )
  // Its reply shares its ID.
  removed.delete(chat.messages[index]!.clientMessageId)
  return {
    ...chat,
    messages: chat.messages.slice(0, index),
    attachments: chat.attachments.filter(
      ({ clientMessageId }) => !clientMessageId || !removed.has(clientMessageId)
    ),
  }
}

/**
 * Stops a running reply on the server, even after a reload.
 *
 * @param failure - What to say when the server can't.
 * @returns Whether it was still running; false when it had already ended.
 */
async function stopReply(
  chatId: Id<"workspaceChats">,
  messageId: Id<"workspaceChatMessages">,
  failure: string
): Promise<boolean> {
  const response = await fetch("/api/chat/pause", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chatId, messageId }),
  })
  if (response.status === 404) return false
  if (!response.ok) throw new Error(failure)
  return true
}

/** How long a stopped reply's saved message has to show that it ended. */
const SAVED_END_MS = 3_000

/**
 * Sends messages for the chat on screen and follows their replies.
 *
 * @param options.initialChatId - Chat the owning panel opened, told when a message reaches it.
 * @param options.passageId - Passage the panel was opened about, to spot the message that carries it.
 * @param options.cardChatStarting - Whether another view is already starting the subject's chat.
 * @param options.savingSettings - Whether the chat's model is being saved, when nothing may be sent.
 * @param options.pages - The chat's interactive pages; the ones used since the last message go with the next.
 * @param options.unreadRef - Chat the learner marked unread, which sending anything clears.
 * @param options.onOpenChat - Shows a saved chat; `keepQueue` carries a new chat's follow-ups into it,
 *   and `keepContext` leaves what is attached to the message being written.
 * @param options.onSending - Called with the words in the composer just before it is emptied to send them.
 * @param options.onSent - Called once a message the learner just sent is saved in the chat on screen. It
 *   isn't for one that waited in the queue and went by itself, as they may still be reading the reply before
 *   it. Continuing a reply without a note adds no message, so it isn't called for that either.
 * @param options.onError - Shows a failure, or clears the last one with "".
 */
export function useChatReplies({
  chat,
  view,
  live,
  composer,
  agent,
  lesson,
  pages,
  initialChatId,
  passageId,
  cardChatStarting,
  savingSettings,
  unreadRef,
  onOpenChat,
  onSending,
  onSent,
  onError,
  onCardChatStarting,
  onCardChatStarted,
}: {
  chat: SavedChat | null | undefined
  view: ChatView
  live: LiveReply
  composer: ChatDraft
  agent: ChatAgentSettings
  lesson: ChatLessonContext | undefined
  pages: ChatPages
  initialChatId: Id<"workspaceChats"> | undefined
  passageId: string | undefined
  cardChatStarting: boolean
  savingSettings: boolean
  unreadRef: RefObject<Id<"workspaceChats"> | undefined>
  onOpenChat: (
    chatId: Id<"workspaceChats">,
    keepQueue?: boolean,
    keepContext?: boolean
  ) => void
  onSending: (message: string) => void
  onSent: () => void
  onError: (message: string) => void
  onCardChatStarting?: (starting: boolean) => void
  onCardChatStarted?: (chatId: Id<"workspaceChats">) => void
}) {
  const { chatId, actionId, setActionId, dismissedId, setDismissedId } = view
  const branchChat = useMutation(api.workspaceChats.branch)
  /** Replies in flight, read synchronously by stream callbacks. */
  const inFlightRef = useRef<InFlightReply[]>([])
  const [inFlight, setInFlight] = useState<InFlightReply[]>([])
  /** The last reply the learner paused here, which holds follow-ups queued before it stops. */
  const pausedReplyRef = useRef<string | undefined>(undefined)
  /** Folder the next new chat's agent was opened in, until its first message takes it. */
  const agentFolderRef = useRef<string | undefined>(undefined)
  /** The chat a new chat's first message just created, so following it keeps voice on. */
  const createdChatIdRef = useRef<Id<"workspaceChats"> | undefined>(undefined)
  /** The latest `send`, for callbacks that outlive the render that made them. */
  const sendRef = useRef<(options?: SendMessageOptions) => Promise<boolean>>(
    async () => false
  )
  const savingSettingsRef = useRef(false)
  /** The saved chat on screen, for what waits on it past the render that started waiting. */
  const chatRef = useRef(chat)

  const latest = chat?.messages.at(-1)
  /** The paused or failed reply the next message carries on, unless the learner chose to ask something else. */
  const continuable =
    latest?.role === "assistant" &&
    latest.status === "failed" &&
    Boolean(latest.content) &&
    dismissedId !== latest.id &&
    // A note on a paused reply can't bring anything new to read, so this is a message of its own.
    !composer.mentions.length &&
    !composer.annotations.written.length &&
    !lesson?.quote &&
    !sendsWithoutText(composer.files.attachments)
      ? latest
      : undefined
  // Only a reply streaming into the visible chat makes this composer busy.
  const sending = Boolean(replyForView(inFlight, chatId, view.number))
  const streaming = sending || chat?.status === "running"
  /** A pane closed since sent the card's question; its chat opens here once it is saved. */
  const startingElsewhere = cardChatStarting && !chatId && !sending
  const running =
    startingElsewhere ||
    composer.files.uploading ||
    streaming ||
    savingSettings ||
    Boolean(actionId)

  /** Replaces the replies in flight, for callbacks and for the screen. */
  const track = (replies: InFlightReply[]): void => {
    inFlightRef.current = replies
    setInFlight(replies)
  }

  /** Finds the reply this view is streaming into the visible chat, from refs. */
  const visibleReply = (): InFlightReply | undefined =>
    replyForView(
      inFlightRef.current,
      view.chatIdRef.current,
      view.numberRef.current
    )

  /**
   * Ends one message action unless a newer action has replaced it, for example
   * after the learner switched chats while the earlier action was finishing.
   */
  const endAction = (messageId: string): void =>
    setActionId((current) => (current === messageId ? undefined : current))

  /**
   * Sends a chat's next follow-up once the reply streamed here has ended. It is
   * handed to the saved chat's watcher instead when only the saved chat can
   * tell that the reply finished, or when this view was closed and an open one
   * can send it with its own settings and somewhere to show a failure.
   *
   * @param target - Chat the reply belongs to.
   * @param finished - Whether the server said the reply finished.
   */
  const releaseQueued = (
    target: Id<"workspaceChats">,
    finished: boolean
  ): void => {
    const waiting = queuedMessages.get(target)
    if (!waiting || waiting.heldAfter) return
    if (!finished || (!view.mountedRef.current && openChats.has(target))) {
      queuedMessages.hold(target, { watched: true })
      return
    }
    // The finished reply leaves the in-flight list first. Until then the follow-up stays queued, so
    // a message the learner sends in the gap goes first and the follow-up waits for its reply.
    setTimeout(() => {
      if (replyForView(inFlightRef.current, target, view.numberRef.current)) return
      // Nothing can be sent while the chat's model is being saved, so the watcher sends it after that.
      if (savingSettingsRef.current) {
        queuedMessages.hold(target, { watched: true })
        return
      }
      sendQueued(target)
    }, 50)
  }

  /**
   * Sends a follow-up already taken out of the queue as a message of its own,
   * with the target chat's own access and instructions.
   *
   * @param byItself - Whether its turn came, rather than the learner sending it now.
   */
  const sendFollowUp = (
    target: Id<"workspaceChats">,
    followUp: QueuedFollowUp,
    byItself = false
  ): Promise<boolean> => {
    // The latest `send`, since the reply may have changed the chat's access, as making a lab does. It
    // knows only the chat on screen, so once the learner has opened another, this render's one goes.
    const sendTo = view.chatIdRef.current === target ? sendRef.current : send
    return sendTo({
      chatId: target,
      message: followUp.message,
      attachments: followUp.attachments,
      annotations: followUp.annotations,
      fromQueue: followUp,
      byItself,
    })
  }

  /** Takes a chat's next follow-up out of the queue and sends it, as its turn has come. */
  const sendQueued = (target: Id<"workspaceChats">): void => {
    const next = queuedMessages.take(target)
    if (next) void sendFollowUp(target, next, true)
  }

  /** Works out what a send carries from the composer, the lesson, the chat's pages and its options. */
  const gather = (options: SendMessageOptions) => {
    // Only what's in the composer carries the quote, not a follow-up chip or a resend.
    const fromComposer = options.message === undefined && !options.continuationOf
    const typed = (options.message ?? composer.text).trim()
    const message =
      typed ||
      (fromComposer && !options.annotations && lesson?.quote
        ? EXPLAIN_PASSAGE_MESSAGE
        : "")
    const notes = fromComposer ? composer.annotations.written : []
    const annotations =
      options.annotations ??
      (fromComposer
        ? [...notes, ...lessonQuoteAnnotation(lesson?.quote, message, notes)]
        : [])
    const attached = options.attachments ?? (fromComposer ? composer.carried : [])
    const known = chat && options.edit ? beforeEdit(chat, options.edit.messageId) : chat
    return {
      fromComposer,
      typed,
      message,
      annotations,
      /** Whether there is anything to send. What goes along by itself, as the lesson's section does, doesn't count. */
      sendable:
        Boolean(message) || annotations.length > 0 || sendsWithoutText(attached),
      attachments: [
        ...attached,
        ...(options.continuationOf
          ? []
          : lessonSectionAttachment(lesson?.section, known)),
      ],
      /** Whether the message goes to the chat on screen, whose pages it can tell the tutor about. An edited one brings its own. */
      carriesPages:
        !options.continuationOf &&
        !options.buildIn &&
        !options.edit &&
        (options.chatId ?? chatId) === chatId &&
        // A follow-up can go after the learner has opened another chat, whose pages these now are.
        (!options.fromQueue || view.chatIdRef.current === chatId),
    }
  }

  /** Empties the composer of what is being sent. */
  const emptyComposer = (
    options: SendMessageOptions,
    fromComposer: boolean,
    startsCardChat: boolean
  ): void => {
    // Sent from the queue, a card or a message in the chat, so what is being written stays as it is.
    if (options.fromQueue || options.buildIn || options.page || options.edit) return
    if (options.continuationOf) {
      if (options.steeringPrompt) composer.write("")
      return
    }
    composer.setText("")
    composer.clearMentions()
    // The panel holds on to a first message itself until its chat is saved.
    if (!startsCardChat) composer.keep("")
    composer.files.setAttachments([])
    composer.annotations.clear()
    if (fromComposer && lesson?.quote) lesson.onQuoteCleared()
  }

  /**
   * Sends a standard, edited, or continuation turn and lets Convex drive the transcript.
   * @returns Whether the turn was taken: its reply finished, or started and was then paused.
   */
  const send = async (options: SendMessageOptions = {}): Promise<boolean> => {
    unreadRef.current = undefined
    const { fromComposer, typed, message, annotations, sendable, carriesPages, ...gathered } =
      gather(options)
    const targetChatId = options.chatId ?? chatId
    if (
      (!sendable && !options.continuationOf) ||
      (!options.continuationOf &&
        replyForView(inFlightRef.current, targetChatId, view.numberRef.current)) ||
      composer.files.uploading ||
      savingSettings ||
      (startingElsewhere && !targetChatId) ||
      (!options.chatId && !options.continuationOf && chat?.status === "running") ||
      (options.continuationOf && !targetChatId)
    ) {
      // Out of the queue already, so it waits there again until it can go.
      if (options.fromQueue && targetChatId)
        queuedMessages.putBack(targetChatId, options.fromQueue, { watched: true })
      return false
    }
    // Sending anything ends dictation, so the reply and what follows aren't written into the box. A
    // follow-up sent when its reply ends may be another chat's, so it leaves the mic alone.
    if (!options.fromQueue) composer.dictation.cancel()
    // A new chat takes the folder its agent was opened in; the one after it names its own.
    const folderId = targetChatId ? undefined : agentFolderRef.current
    if (folderId) agentFolderRef.current = undefined
    /** Whether the message carries what the panel was opened about; one from the pane's own New chat doesn't. */
    const aboutSubject =
      Boolean(attachedCard(gathered.attachments)) ||
      Boolean(passageId && gathered.attachments.some(({ id }) => id === passageId))
    /** This message creates the card's or passage's chat, which no other view may do meanwhile. */
    const startsCardChat = aboutSubject && !targetChatId
    const attachments = carriesPages
      ? [...gathered.attachments, ...pages.takeAttachments({ asking: options.page })]
      : gathered.attachments
    if (fromComposer && message) onSending(message)
    emptyComposer(options, fromComposer, startsCardChat)
    // What another chat is showing stays, when a follow-up goes after the learner has opened that one.
    if (!options.fromQueue || view.chatIdRef.current === targetChatId) {
      onError("")
      live.clearEvents()
    }
    const controller = new AbortController()
    const reply: InFlightReply = {
      ...(targetChatId ? { chatId: targetChatId } : {}),
      view: view.numberRef.current,
      controller,
      pausedByUser: false,
    }
    track([...inFlightRef.current, reply])
    // A new turn, or continuing the paused one, releases the follow-ups the pause held.
    pausedReplyRef.current = undefined
    if (targetChatId && queuedMessages.get(targetChatId)?.heldAfter)
      queuedMessages.hold(targetChatId, { heldAfter: undefined })
    /** Whether the learner is still looking at the chat this reply belongs to. */
    const isVisible = (): boolean =>
      replyForView([reply], view.chatIdRef.current, view.numberRef.current) === reply
    /** Whether the learner is looking at the saved chat this reply went into. */
    const isOpen = (saved: Id<"workspaceChats"> | undefined) =>
      saved !== undefined && saved === view.chatIdRef.current
    let started = false
    let completed = false
    /** Whether the server said the reply finished, rather than the stream just ending. */
    let finished = false
    let savedChatId: Id<"workspaceChats"> | undefined = targetChatId
    const savePick = agent.holdPick()

    /** Follows the chat a turn was saved in, telling the owning panel about it. */
    const start = (startedChatId: Id<"workspaceChats">): void => {
      started = true
      savedChatId = startedChatId
      if (!targetChatId) {
        savePick(startedChatId)
        lesson?.onChatStarted(startedChatId)
        if (aboutSubject) {
          onCardChatStarted?.(startedChatId)
          onCardChatStarting?.(false)
        }
      } else if (targetChatId === initialChatId && !options.continuationOf)
        onCardChatStarted?.(startedChatId)
      // Follow a new chat only if the learner has not moved on to another one.
      const following = isVisible()
      reply.chatId = startedChatId
      track([...inFlightRef.current])
      if (!following) return
      // Now rather than on pressing send, so a message the server refuses leaves the learner where they were.
      if (!options.byItself && (!options.continuationOf || options.steeringPrompt)) onSent()
      if (options.buildIn) return agent.showBuildAccess(options.buildIn)
      if (options.edit) return options.edit.onSaved()
      if (!targetChatId) createdChatIdRef.current = startedChatId
      onOpenChat(startedChatId, true, Boolean(options.fromQueue))
    }

    /** Puts an unsent message back while the composer still shows its chat. */
    const restoreComposer = (): void => {
      if (options.continuationOf) {
        if (options.steeringPrompt) composer.write(options.steeringPrompt)
        return
      }
      if (options.buildIn || options.page || options.edit) return
      // A rejected first turn has not saved its context for a retry.
      // Pages go with the next message by themselves.
      composer.files.setAttachments(
        attachments.filter(({ id, mention }) => !mention && !id.startsWith(VIZ_ATTACHMENT_PREFIX))
      )
      for (const { mention } of attachments) if (mention) composer.addMention(mention)
      composer.setText(typed)
      if (!startsCardChat) composer.keep(typed)
      composer.annotations.restore(annotations)
    }

    const run = async (): Promise<boolean> => {
      try {
        const response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify(
            chatTurnBody(
              {
                message,
                chatId: targetChatId,
                folderId,
                projectId: targetChatId ? undefined : agent.newChatProjectId,
                continuationOf: options.continuationOf,
                steeringPrompt: options.steeringPrompt,
                editOf: options.edit?.messageId,
                attachments,
                annotations,
                spoken: options.spoken,
                voiceNote: options.voiceNote,
                access: agent.access(options.buildIn),
              },
              crypto.randomUUID()
            )
          ),
        })
        if (!response.ok || !response.body) {
          const result = (await response.json().catch(() => null)) as {
            error?: string
          } | null
          throw new Error(result?.error || "Blitz could not start that reply.")
        }
        await readChatEvents(response.body, (event) => {
          if (event.type === "complete") finished = true
          if (event.type === "error") {
            if (reply.pausedByUser || controller.signal.aborted) return
            throw new Error(event.message)
          }
          if (event.type === "started") start(event.chatId)
          // Live progress belongs to the visible chat; others read theirs from Convex.
          if (isVisible()) live.receive(event)
        })
        if (!started && !targetChatId)
          throw new Error("Blitz ended the reply early.")
        completed = true
        if (isVisible()) setDismissedId(undefined)
        // A queued message belongs to the visible chat, so send it only there.
        if (savedChatId && isOpen(savedChatId)) releaseQueued(savedChatId, finished)
      } catch (cause) {
        const paused = controller.signal.aborted || reply.pausedByUser
        // Talking over a reply pauses it; the turn itself was still taken.
        if (paused && started) completed = true
        // The connection can drop while the server carries on, so the saved chat decides about a follow-up.
        if (started && !paused && savedChatId && isOpen(savedChatId))
          releaseQueued(savedChatId, false)
        // It waits for the learner, since sending it again by itself would only fail again.
        if (!started && !paused && options.fromQueue && targetChatId)
          queuedMessages.putBack(targetChatId, options.fromQueue, { watched: false })
        // A failure in another chat is saved on its message; do not show it here.
        if (isVisible()) {
          if (!paused)
            onError(
              messageForError(
                cause,
                "Blitz could not finish that reply. Try again."
              )
            )
          if (!started && !options.fromQueue) restoreComposer()
        }
      } finally {
        track(inFlightRef.current.filter((item) => item !== reply))
        if (startsCardChat && !started) {
          // The panel offers the text again even if this pane has closed, so what it mentions is kept for it.
          if (fromComposer) rememberDraft({}, composer.text, composer.mentions)
          onCardChatStarting?.(false)
        }
      }
      return completed
    }

    if (startsCardChat) onCardChatStarting?.(true)
    reply.promise = run()
    return await reply.promise
  }

  useEffect(() => {
    sendRef.current = send
    savingSettingsRef.current = savingSettings
    chatRef.current = chat
  })

  /** Takes the message being written out of the composer, or returns nothing when there isn't one. */
  const takeDraft = (): QueuedFollowUp | undefined => {
    const { message, annotations, sendable } = gather({})
    if (!sendable) return undefined
    const draft = {
      id: crypto.randomUUID(),
      message,
      attachments: composer.carried,
      annotations,
    }
    composer.dictation.cancel()
    if (lesson?.quote) lesson.onQuoteCleared()
    composer.write("")
    composer.clearMentions()
    composer.files.setAttachments([])
    composer.annotations.clear()
    return draft
  }

  /** Queues the message being written, to go by itself once the reply before it finishes. */
  const queueDraft = (): void => {
    const draft = takeDraft()
    if (!draft) return
    queuedMessages.add(view.queueKey(), draft, {
      // Nothing here ends when a reply streamed by another view does.
      watched: !visibleReply(),
      heldAfter: pausedReplyRef.current,
    })
  }

  /** The reply being written in the visible chat, as it is saved. */
  const runningMessage = () =>
    chat?.messages.findLast(
      (message) => message.role === "assistant" && message.status === "running"
    )

  /**
   * Waits for the saved chat to show that a stopped reply has ended.
   *
   * @returns How it ended, "running" if it still hasn't after `SAVED_END_MS`, or
   *   nothing when its chat is no longer on screen.
   */
  const savedEnd = async (messageId: Id<"workspaceChatMessages">) => {
    const giveUpAt = Date.now() + SAVED_END_MS
    for (;;) {
      const status = chatRef.current?.messages.find(({ id }) => id === messageId)?.status
      if (status !== "running" || Date.now() >= giveUpAt) return status
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  }

  /** Requests exact server cancellation, then stops local delivery even after a reload. */
  const pause = (): void => {
    const message = runningMessage()
    if (!chatId || !message) return
    pausedReplyRef.current = message.id
    // Kept with the follow-ups, so it still holds them when the pane is reopened.
    queuedMessages.hold(chatId, { heldAfter: message.id })
    const reply = replyForView(inFlightRef.current, chatId, view.number)
    if (reply) {
      reply.pausedByUser = true
      reply.controller.abort()
    }
    const stop = () =>
      stopReply(
        chatId,
        message.id,
        "This reply could not be paused. Its provider session may have ended; reload the chat to check its status."
      )
    /** Pauses it, and says so when there is nothing left to pause although the chat still shows it running. */
    const pauseSaved = async (): Promise<void> => {
      if (await stop()) return
      // It usually ended by itself just before. One that had only just begun can be paused by now.
      if ((await savedEnd(message.id)) !== "running" || (await stop())) return
      throw new Error("This reply was cut off, so it can't be paused. Send a message now to carry on.")
    }
    void pauseSaved().catch((cause: unknown) =>
      onError(messageForError(cause, "The reply could not be paused. Try again."))
    )
  }

  /** Resumes the latest interrupted response in the same assistant message, optionally steered with notes. */
  const continueReply = async (
    messageId: Id<"workspaceChatMessages">,
    steeringPrompt?: string
  ): Promise<void> => {
    if (!chatId || running) return
    setActionId(messageId)
    try {
      await send({
        chatId,
        continuationOf: messageId,
        steeringPrompt: steeringPrompt?.trim() || undefined,
      })
      if (steeringPrompt) composer.setText("")
    } finally {
      endAction(messageId)
    }
  }

  /**
   * Whether a message can go ahead of the reply being written. For a moment
   * after sending, the reply isn't saved yet, so it can't be stopped.
   */
  const canSendNow =
    Boolean(chatId) &&
    !actionId &&
    !savingSettings &&
    !composer.files.uploading &&
    (!streaming || Boolean(runningMessage()))

  /**
   * Stops the reply being written, if there is one, and sends a follow-up
   * straight away. The reply carries on with it when it can; see `canSteer`.
   * A follow-up that can't be sent waits at the front of the queue.
   */
  const interruptWith = async (followUp: QueuedFollowUp): Promise<void> => {
    if (!chatId) return
    const message = runningMessage()
    if (!message) {
      await sendFollowUp(chatId, followUp)
      return
    }
    const reply = replyForView(inFlightRef.current, chatId, view.number)
    if (reply) reply.pausedByUser = true
    setActionId(message.id)
    const stop = () =>
      stopReply(
        chatId,
        message.id,
        "This reply could not be stopped, so your message is waiting. Its provider session may have ended; reload the chat to check its status."
      )
    try {
      reply?.controller.abort()
      const stopped = await stop()
      // The stopped request must finish before the next one starts.
      await reply?.promise?.catch(() => {})
      const ended = await savedEnd(message.id)
      // Nothing was writing it, yet it is saved as running. Either it had only just begun, and is stopped
      // now, or Blitz restarted while it was being written, and the message takes over from it.
      if (!stopped && ended === "running") await stop()
      // A reply that finished before it could be stopped has nothing to carry on with.
      const unfinished = ended ? ended !== "completed" : stopped
      if (unfinished && canSteer(followUp))
        await send({
          chatId,
          continuationOf: message.id,
          steeringPrompt: followUp.message,
          fromQueue: followUp,
        })
      else await sendFollowUp(chatId, followUp)
    } catch (cause: unknown) {
      queuedMessages.putBack(chatId, followUp, { watched: true })
      onError(messageForError(cause, "Your message could not be sent now. Try again."))
    } finally {
      endAction(message.id)
    }
  }

  /** Sends the message being written without waiting for the reply, or queues it while that can't be stopped. */
  const sendDraftNow = async (): Promise<void> => {
    if (!canSendNow) return queueDraft()
    const draft = takeDraft()
    if (draft) await interruptWith(draft)
  }

  /** Sends one queued follow-up without waiting for its turn. The others keep theirs. */
  const sendQueuedNow = async (id: string): Promise<void> => {
    if (!chatId || !canSendNow) return
    const followUp = queuedMessages.take(chatId, id)
    if (followUp) await interruptWith(followUp)
  }

  /**
   * Sends an edited message in place of the original. The original and
   * everything after it leave the chat as the edited one is saved, so if it
   * can't be sent the chat stays as it was, with the edit still open.
   *
   * @param onSaved - Closes the edit field.
   */
  const saveEdit = async (
    messageId: Id<"workspaceChatMessages">,
    text: string,
    onSaved: () => void
  ): Promise<void> => {
    const message = text.trim()
    const index = chat?.messages.findIndex(({ id }) => id === messageId) ?? -1
    const original = chat?.messages[index]
    if (!message || !chatId || !chat || !original || running) return
    setActionId(messageId)
    onError("")
    try {
      const failed = chat.attachments.find(
        ({ clientMessageId, pageError }) => pageError && clientMessageId === original.clientMessageId
      )?.pageError
      const attachments = [
        ...pages.takeAttachments({ before: messageId, failed }),
        // Read again, since what they point at may have changed. A name edited out is left behind.
        ...mentionsIn(message, mentionedBy(original, chat)).map(mentionAttachment),
      ]
      // The server takes the pages back to before the message, so it needs the latest of them first.
      await pages.flush()
      await send({
        message,
        chatId,
        attachments,
        annotations: original.annotations as FloatingAnnotation[],
        edit: {
          messageId,
          onSaved: () => {
            composer.annotations.removeFrom(
              new Set(chat.messages.slice(index).map(({ id }) => id))
            )
            endAction(messageId)
            onSaved()
          },
        },
      })
    } finally {
      endAction(messageId)
    }
  }

  /** Copies the transcript through one model response into a new saved chat and opens it. */
  const branchFrom = async (messageId: Id<"workspaceChatMessages">): Promise<void> => {
    if (!chatId || running) return
    setActionId(messageId)
    onError("")
    try {
      // Sent first, and the server takes them in order, so the copy has the latest.
      void pages.flush()
      const branched = await branchChat({ chatId, messageId })
      onOpenChat(branched.chatId)
    } catch (cause) {
      onError(messageForError(cause, "That response could not be branched."))
    } finally {
      endAction(messageId)
    }
  }

  return {
    sending,
    streaming,
    /** Whether nothing may be sent or changed just now. */
    running,
    startingElsewhere,
    continuable,
    createdChatIdRef,
    sendRef,
    send,
    queueDraft,
    pause,
    continueReply,
    canSendNow,
    sendDraftNow,
    sendQueuedNow,
    saveEdit,
    branchFrom,

    /**
     * Opens the agent for the next message, as typing starts or while the microphone opens, so its
     * reply doesn't wait for that. A new chat has no id to open it under yet, so it names a folder
     * that its first message sends again.
     */
    openAgent: (spoken: boolean): void => {
      if (running) return
      const opening = { spoken, ...agent.access() }
      if (chatId) return openChatAgent({ ...opening, chatId })
      agentFolderRef.current ??= newChatFolderId()
      openChatAgent({ ...opening, folderId: agentFolderRef.current })
    },

    /** Sends the next follow-up queued behind a reply another view was streaming; see `useWatchedFollowUp`. */
    sendWatched: (): void => {
      if (!chatId || running) return
      if (!canSendWatched(view.queued, chat)) return
      if (visibleReply()) return
      sendQueued(chatId)
    },
  }
}

/**
 * Sends a follow-up queued behind a reply this view isn't streaming, after the
 * pane was reopened or the page reloaded, once the saved chat shows that reply
 * finished. Call it after anything else that sends by itself: that goes first,
 * and the follow-up waits for its reply.
 */
export function useWatchedFollowUp(
  { sendWatched, running }: ChatReplies,
  chat: SavedChat | null | undefined,
  { chatId, queued }: ChatView
): void {
  const sendWatchedRef = useRef(sendWatched)
  useEffect(() => {
    sendWatchedRef.current = sendWatched
  })
  useEffect(() => sendWatchedRef.current(), [chatId, chat, running, queued])
}
