"use client"

/**
 * The messages of a saved chat, with what can be done to each.
 *
 * Each message is memoised by what it shows, so typing in the composer renders
 * none of them and a streamed write renders only the reply being written. A row
 * is given plain data and handlers that never change, never the chat or the
 * hooks' own objects, which are new on every render.
 */

import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"

import { AnnotatedAssistantMessage } from "@/components/chat/annotated-assistant-message"
import type {
  SavedChat,
  SavedChatAttachment,
  SavedChatMessage,
} from "@/components/chat/chat-context"
import { AttachmentList, type ListedAttachment } from "@/components/chat/attachment-list"
import { UserMessageBody } from "@/components/chat/chat-message-chips"
import { mentionedBy } from "@/components/chat/draft-mentions"
import type { FloatingAnnotation } from "@/components/chat/floating-annotation-chip"
import { MarkdownField } from "@/components/chat/markdown-field"
import { MessageActions } from "@/components/chat/message-actions"
import {
  ContinuedWithNote,
  ProviderHandoffOffer,
} from "@/components/chat/provider-handoff-offer"
import type { SourceSelection } from "@/components/chat/source-pane"
import { ThoughtTrace } from "@/components/chat/thought-trace"
import { TurnNotices } from "@/components/chat/turn-notices"
import type { ChatPages } from "@/components/chat/use-chat-pages"
import type { ChatQuizzes } from "@/components/chat/use-chat-quizzes"
import type { ChatReplies } from "@/components/chat/use-chat-replies"
import type { DraftAnnotations } from "@/components/chat/use-draft-annotations"
import { Button } from "@/components/ui/button"
import { LoadingIcon } from "@/components/ui/icon"
import {
  InteractiveBlocksProvider,
  type InteractiveBlocksContextValue,
} from "@/components/ui/interactive-blocks"
import { type ChatAnnotation } from "@/components/ui/markdown"
import type { Id } from "@/convex/_generated/dataModel"
import { useMinuteClock } from "@/hooks/use-minute-clock"
import { useSmoothText } from "@/hooks/use-smooth-text"
import { useStableHandlers } from "@/hooks/use-stable-handlers"
import type { AgentRequest } from "@/lib/agent-request"
import { linkableAnnotations } from "@/lib/annotation-links"
import type { ChatMention } from "@/lib/chat-mentions"
import type { CitationLink } from "@/lib/citations"
import { liftSent } from "@/lib/client/motion"
import { agentRequestFromValue } from "@/lib/client/workspace-chat-events"
import { dayAndTime, startOfLocalDay } from "@/lib/day-groups"
import type { LabBlock } from "@/lib/interactive-blocks"
import { LESSON_SECTION_LABEL_PREFIX } from "@/lib/lesson-passage"
import type { ProviderActivityEvent } from "@/lib/provider-activity"
import { isHandoffReason } from "@/lib/provider-handoff"
import { sameValue } from "@/lib/same-value"
import { cn } from "@/lib/utils"

/** Sent by the Quiz me action; the reply uses interactive quiz blocks. */
const QUIZ_ME_MESSAGE =
  "Quiz me on this: ask three questions that check I understood the key ideas, then tell me what to review."

/** Opens a fenced block that draws or changes an interactive page. */
const PAGE_FENCE = /(```|~~~)[ \t]*viz/i

/** Copies text on localhost and LAN browsers that lack the async Clipboard API. */
async function writeClipboardText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return
    } catch {
      // LAN HTTP pages may expose the API but reject writes as an insecure context.
    }
  }
  const textarea = document.createElement("textarea")
  textarea.value = text
  textarea.setAttribute("readonly", "")
  textarea.style.position = "fixed"
  textarea.style.opacity = "0"
  document.body.appendChild(textarea)
  textarea.select()
  const copied = document.execCommand("copy")
  textarea.remove()
  if (!copied) throw new Error("Clipboard access is unavailable")
}

/** Describes something saved with a chat for its list, with where its file or page opens. */
export function savedAttachmentItem(
  attachment: SavedChatAttachment,
  chatId: Id<"workspaceChats"> | undefined
): ListedAttachment {
  const { documentId, projectId } = attachment
  const file = documentId
    ? `/api/chat/files?documentId=${encodeURIComponent(documentId)}&${projectId ? `projectId=${encodeURIComponent(projectId)}` : `chatId=${encodeURIComponent(chatId ?? "")}`}`
    : undefined
  const href = file ?? attachment.url ?? undefined
  return {
    id: attachment.id,
    kind: attachment.kind,
    label: attachment.label,
    previewUrl: attachment.mimeType?.startsWith("image/") ? file : undefined,
    href,
    foldable: Boolean(href),
  }
}

/** The message being edited in place, if any. */
export type MessageEditing = ReturnType<typeof useMessageEditing>

/** Keeps the text of the message being edited. */
export function useMessageEditing() {
  const [messageId, setMessageId] = useState<string>()
  const [text, setText] = useState("")
  return {
    messageId,
    text,
    setText,
    /** Opens a message in its inline edit field. */
    begin: (id: string, content: string): void => {
      setMessageId(id)
      setText(content)
    },
    cancel: (): void => {
      setMessageId(undefined)
      setText("")
    },
  }
}

/** Collects the annotations sent with a chat's messages, oldest first. */
function sentAnnotations(messages: readonly SavedChatMessage[]): FloatingAnnotation[] {
  return messages.flatMap((message) =>
    message.role === "user" ? (message.annotations as FloatingAnnotation[]) : []
  )
}

/**
 * Finds what was sent with one of the learner's messages, to show above it.
 * What it mentions shows in its text instead; see `mentionedBy`. Older chats
 * didn't save which message that was, so theirs sit on the first one.
 */
function attachmentsSentWith(
  message: SavedChatMessage,
  { messages, attachments }: SavedChat
): SavedChatAttachment[] {
  if (message.role !== "user") return []
  const sent = messages.filter((item) => item.role === "user")
  return attachments.filter(({ label, clientMessageId, mention }) => {
    // The learner is looking at the lesson; a chip for it adds nothing.
    if (mention || label.startsWith(LESSON_SECTION_LABEL_PREFIX)) return false
    const known =
      clientMessageId &&
      sent.some((item) => item.clientMessageId === clientMessageId)
    return known
      ? clientMessageId === message.clientMessageId
      : sent[0]?.id === message.id
  })
}

/**
 * What a message can ask of the chat around it. The object and its members
 * never change, so they cost no renders.
 */
type RowActions = {
  copy: (messageId: string, content: string) => void
  beginEdit: (messageId: string, content: string) => void
  setEditText: (text: string) => void
  cancelEdit: () => void
  saveEdit: (messageId: Id<"workspaceChatMessages">) => void
  send: ChatReplies["send"]
  continueReply: (messageId: Id<"workspaceChatMessages">) => void
  branchFrom: (messageId: Id<"workspaceChatMessages">) => void
  askPage: (text: string, page: NonNullable<Parameters<ChatReplies["send"]>[0]>["page"]) => void
  answerQuiz: ChatQuizzes["answer"]
  saveQuiz: ChatQuizzes["save"]
  openSource: (messageId: Id<"workspaceChatMessages">, citationId: string) => void
  addAnnotation: DraftAnnotations["add"]
  saveAnnotation: (id: string, note: string, withEnter?: boolean) => void
  removeAnnotation: DraftAnnotations["remove"]
  toggleAnnotation: DraftAnnotations["toggle"]
  /** Notes that a reply's words are still coming in, or that they are all there. */
  setRevealing: (revealing: boolean) => void
}

/** Why the chat's latest reply stopped, and who was writing it. */
type ReplyFailure = {
  reason: SavedChat["lastErrorReason"]
  problem: SavedChat["lastError"]
  providerId: SavedChat["providerId"]
}

/** What only one of Blitz's replies needs, beyond the message itself. */
type ReplyFacts = {
  /** Sent and unsent annotations on this reply. */
  annotations: (FloatingAnnotation & { isDraft: boolean })[]
  /** The annotations sent before this reply, which it can link to, nearest set first. */
  allAnnotations: ChatAnnotation[]
  /** Set when the open annotation chip is one of this reply's. */
  expandedAnnotationId?: string
  /** Tool activity not saved yet, on the reply being written. */
  liveEvents?: ProviderActivityEvent[]
  quizSaving?: ReturnType<ChatQuizzes["savingFor"]>
  answeredQuizzes?: ReturnType<ChatQuizzes["answersFor"]>
  /** Set on a reply with an interactive page. */
  findPage?: ChatPages["find"]
  /** Projects a lab can be made in, on the latest reply once nothing is running. */
  labProjects?: { id: string; title: string }[]
  defaultLabProjectId?: string
  /** Set on the latest reply when it failed. */
  failure?: ReplyFailure
}

/** Everything one message is drawn from. */
export type MessageRowProps = {
  message: SavedChatMessage
  chatId: Id<"workspaceChats">
  embedded: boolean
  /** Whether this is the chat's newest message. */
  latest: boolean
  /** Whether nothing that sends or changes messages can be pressed now. */
  running: boolean
  /** Whether one of this message's own actions is running. */
  pending: boolean
  copied: boolean
  /** When today began, in milliseconds, which the time it was sent is worded from. */
  today: number
  /** The text in the edit field, while this message is being edited. */
  editText?: string
  /** Whether sending that edit removes later messages of the learner's. */
  editRemovesLater?: boolean
  attachments: SavedChatAttachment[]
  /** What it mentions with `@`. */
  mentions: ChatMention[]
  drillHref?: string
  /** Absent on the learner's own messages. */
  reply?: ReplyFacts
  actions: RowActions
}

/** A reply that ended with no text: why, or that it was stopped. */
function EmptyReply({ failure }: { failure: ReplyFailure | undefined }) {
  // The chat's error belongs to its latest reply. An earlier one left
  // empty, or one the learner stopped, such as by talking over it, just
  // says so rather than reporting a failure.
  if (!failure) return <p className="text-muted-foreground">No reply.</p>
  // An unavailable model is the title of the offer below.
  if (failure.reason === "model-unavailable") return null
  if (failure.reason === "aborted")
    return <p className="text-muted-foreground">Stopped.</p>
  return <p>{failure.problem || "Blitz could not finish this reply."}</p>
}

/** One of Blitz's replies: its thinking, notices, text, and an offer to continue it elsewhere. */
function ReplyBody({
  message,
  chatId,
  latest,
  running,
  reply,
  actions,
}: Pick<MessageRowProps, "message" | "chatId" | "latest" | "running" | "actions"> & {
  reply: ReplyFacts
}) {
  const { findPage, quizSaving, failure } = reply
  const { shown, writing } = useSmoothText(message.content, message.status === "running")
  // Only the newest reply is followed, so one before it that ends later mustn't say it is over.
  const followed = writing && latest
  useEffect(() => {
    if (!followed) return
    actions.setRevealing(true)
    return () => actions.setRevealing(false)
  }, [followed, actions])
  /** Opens a source of this reply. Kept the same, so the parts already written aren't drawn again. */
  const openCitation = useCallback(
    (citation: CitationLink): void => actions.openSource(message.id, citation.id),
    [actions, message.id]
  )
  const requests = message.agentRequests
    .map((value) => agentRequestFromValue(value))
    .filter(
      (request): request is AgentRequest =>
        request !== undefined && request.status !== "pending"
    )

  /** Gives this chat full access to a project and has it build the lab it offered. */
  const makeLab = (lab: LabBlock, projectId: string): void => {
    // The offer is the reply just before this, so the message only has to name it.
    void actions.send({
      message: `Make the lab “${lab.title}” you just described.`,
      buildIn: projectId as Id<"projects">,
    })
  }

  const blocks: InteractiveBlocksContextValue = {
    streaming: writing,
    quizSaving: quizSaving && {
      ...quizSaving,
      onSave: (quizIds, unitId) => actions.saveQuiz(message.id, quizIds, unitId),
    },
    answeredQuizzes: reply.answeredQuizzes,
    onQuizAnswer: (block, selected) =>
      actions.answerQuiz(message.id, block, selected),
    // A page asks from wherever it is, since the learner may still be working in it.
    findPage:
      findPage &&
      ((block) =>
        findPage(message.id, block, running ? undefined : actions.askPage)),
    // Suggested follow-ups send a new message from the latest reply only.
    ...(latest && !running
      ? {
          onFollowUp: (text: string) => void actions.send({ message: text }),
          labMaking: {
            projects: reply.labProjects ?? [],
            defaultProjectId: reply.defaultLabProjectId,
            onMake: makeLab,
          },
        }
      : {}),
  }

  return (
    <>
      {message.continuedWith ? (
        <ContinuedWithNote providerId={message.continuedWith.providerId} />
      ) : null}
      <ThoughtTrace
        thought={message.thought}
        durationMs={message.durationMs}
        status={message.status}
        writing={Boolean(message.content)}
        startedAt={message.createdAt}
        events={reply.liveEvents ?? message.providerEvents}
        requests={requests}
      />
      <TurnNotices notices={message.notices} context="chat" />
      {message.content ? (
        <InteractiveBlocksProvider value={blocks}>
          <AnnotatedAssistantMessage
            messageId={message.id}
            content={shown}
            citations={message.citations}
            citationsSpanFiles={message.citationsSpanFiles}
            annotations={reply.annotations}
            allChatAnnotations={reply.allAnnotations}
            expandedAnnotationId={reply.expandedAnnotationId}
            isReadOnly={running}
            onToggleExpand={actions.toggleAnnotation}
            onCitation={openCitation}
            onAddAnnotation={(selectedText, typed) =>
              actions.addAnnotation(message.id, selectedText, typed)
            }
            onSaveAnnotation={actions.saveAnnotation}
            onDeleteAnnotation={actions.removeAnnotation}
          />
        </InteractiveBlocksProvider>
      ) : message.status === "failed" ? (
        <EmptyReply failure={failure} />
      ) : null}
      {failure && isHandoffReason(failure.reason) ? (
        <ProviderHandoffOffer
          chatId={chatId}
          messageId={message.id}
          providerId={failure.providerId}
          reason={failure.reason}
          problem={failure.problem}
          disabled={running}
          onContinue={() => actions.continueReply(message.id)}
        />
      ) : null}
    </>
  )
}

/** The learner's message as it is edited. Sending it takes the chat back to that point and carries on from there. */
function EditMessage({
  text,
  removesLater,
  mentions,
  pending,
  onChange,
  onCancel,
  onSave,
}: {
  text: string
  /** Whether the learner sent more after it, which sending it removes. */
  removesLater: boolean
  /** What the message was sent mentioning. Names still in the text are sent with it again. */
  mentions: readonly ChatMention[]
  pending: boolean
  onChange: (text: string) => void
  onCancel: () => void
  onSave: () => void
}) {
  return (
    <div className="space-y-2">
      <div className="rounded-xl bg-background dark:bg-input/30">
        <MarkdownField
          aria-label="Edit message"
          autoFocus
          maxLength={4_000}
          rows={3}
          value={text}
          mentions={mentions}
          disabled={pending}
          className="max-h-48 min-w-[min(28rem,70vw)] resize-y rounded-xl border-0 px-2.5 py-2 text-base font-normal md:text-base"
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
      {removesLater ? (
        <p className="px-1 text-[13px] font-normal text-muted-foreground">
          The messages after this one will be removed.
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          size="pill-sm"
          className="hover:bg-foreground/10"
          disabled={pending}
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button
          type="button"
          variant="brand"
          size="pill-sm"
          disabled={!text.trim() || pending}
          onClick={onSave}
        >
          {pending ? (
            <LoadingIcon className="animate-spin motion-reduce:animate-none" />
          ) : null}
          Save and send
        </Button>
      </div>
    </div>
  )
}

/**
 * One message with what was sent with it and what can be done to it, redrawn only when that changes.
 *
 * `sameValue` compares every prop there is, so there is no list here to forget one
 * from. Everything a row shows must come in as a prop, not be read from elsewhere
 * while drawing. Exported for `tests/chat-message-redraws.test.ts`.
 */
export const MessageRow = memo(function MessageRow({
  message,
  chatId,
  embedded,
  latest,
  running,
  pending,
  copied,
  today,
  editText,
  editRemovesLater = false,
  attachments,
  mentions,
  drillHref,
  reply,
  actions,
}: MessageRowProps) {
  const fromLearner = message.role === "user"
  const beingEdited = editText !== undefined
  const bubbleRef = useRef<HTMLDivElement>(null)
  const sentText = fromLearner ? message.content : undefined
  useLayoutEffect(() => {
    if (sentText && bubbleRef.current) liftSent(sentText, bubbleRef.current)
  }, [sentText])
  return (
    <article
      // Found by `use-message-markers`, which jumps between the learner's messages.
      data-sent-message={fromLearner ? message.id : undefined}
      className={cn(
        "group leading-relaxed",
        fromLearner
          ? "ml-auto flex max-w-[88%] flex-col items-end text-base outline-none sm:max-w-[78%]"
          : cn(
              "mr-auto w-full min-w-0 text-base",
              !embedded && "text-[17px] md:text-lg md:leading-[1.68]"
            )
      )}
    >
      {attachments.length ? (
        <AttachmentList
          sent
          label="Attached files and context"
          className="mb-1.5 justify-end gap-1.5"
          items={attachments.map((attachment) => savedAttachmentItem(attachment, chatId))}
        />
      ) : null}
      <div
        ref={bubbleRef}
        data-message-bubble={fromLearner || undefined}
        className={cn(
          fromLearner && "rounded-[18px] bg-muted px-4 py-3 font-medium",
          beingEdited && "w-full",
          // Sent with no text or notes, its attachments above are the whole message.
          fromLearner && !message.content && !message.annotations.length && !beingEdited && "hidden",
          message.status === "failed" && !fromLearner && "text-destructive"
        )}
      >
        {reply ? (
          <ReplyBody
            message={message}
            chatId={chatId}
            latest={latest}
            running={running}
            reply={reply}
            actions={actions}
          />
        ) : beingEdited ? (
          <EditMessage
            text={editText}
            removesLater={editRemovesLater}
            mentions={mentions}
            pending={pending}
            onChange={actions.setEditText}
            onCancel={actions.cancelEdit}
            onSave={() => actions.saveEdit(message.id)}
          />
        ) : (
          <UserMessageBody
            content={message.content}
            annotations={message.annotations as FloatingAnnotation[]}
            mentions={mentions}
          />
        )}
      </div>
      {beingEdited ? null : (
        <MessageActions
          role={message.role}
          status={message.status}
          content={message.content}
          time={{
            label: dayAndTime(message.createdAt, today),
            iso: new Date(message.createdAt).toISOString(),
          }}
          latest={latest}
          copied={copied}
          disabled={running}
          pending={pending}
          drillHref={drillHref}
          onCopy={() => actions.copy(message.id, message.content)}
          onEdit={() => actions.beginEdit(message.id, message.content)}
          onContinue={() => actions.continueReply(message.id)}
          onQuiz={() => void actions.send({ message: QUIZ_ME_MESSAGE })}
          onBranch={() => actions.branchFrom(message.id)}
        />
      )}
    </article>
  )
}, sameValue)

/**
 * Renders a chat's messages, oldest first.
 *
 * @param props.actionId - Message whose edit, branch, steer or continuation is under way.
 * @param props.liveEvents - Tool activity of the reply being written, before it is saved.
 * @param props.labProjects - Projects a lab can be made in; `defaultLabProjectId` is offered first.
 * @param props.onAnnotated - Called as Enter saves an annotation, so the next one can send it.
 * @param props.onEditing - Called as a message opens for editing.
 * @param props.onCopyFailed - Called when a message couldn't be copied.
 * @param props.onRevealing - Called as a reply's words start coming in, and once they are all there.
 */
export function ChatMessages({
  chat,
  embedded,
  replies,
  actionId,
  annotations,
  quizzes,
  pages,
  liveEvents,
  editing,
  labProjects,
  defaultLabProjectId,
  onOpenSource,
  onAnnotated,
  onEditing,
  onCopyFailed,
  onRevealing,
}: {
  chat: SavedChat
  embedded: boolean
  replies: ChatReplies
  actionId: string | undefined
  annotations: DraftAnnotations
  quizzes: ChatQuizzes
  pages: ChatPages
  liveEvents: ProviderActivityEvent[]
  editing: MessageEditing
  labProjects: { id: string; title: string }[]
  defaultLabProjectId: string | undefined
  onOpenSource: (selection: SourceSelection) => void
  onAnnotated: () => void
  onEditing: () => void
  onCopyFailed: () => void
  onRevealing: (revealing: boolean) => void
}) {
  const { messages } = chat
  const [copiedId, setCopiedId] = useState<string>()
  // Not the minute itself, which would draw every message again as it passed.
  const today = startOfLocalDay(useMinuteClock())
  const sent = sentAnnotations(messages)
  const onReplies = [
    ...sent.map((item) => ({ ...item, isDraft: false })),
    ...annotations.items.map((item) => ({ ...item, isDraft: true })),
  ]

  const actions = useStableHandlers<RowActions>({
    /** Copies one user or assistant message and confirms the action inline. */
    copy: (messageId, content) =>
      void writeClipboardText(content).then(
        () => setCopiedId(messageId),
        onCopyFailed
      ),
    beginEdit: (messageId, content) => {
      editing.begin(messageId, content)
      onEditing()
    },
    setEditText: editing.setText,
    cancelEdit: editing.cancel,
    saveEdit: (messageId) =>
      void replies.saveEdit(messageId, editing.text, editing.cancel),
    send: replies.send,
    continueReply: (messageId) => void replies.continueReply(messageId),
    branchFrom: (messageId) => void replies.branchFrom(messageId),
    askPage: (text, page) => void replies.send({ message: text, page }),
    answerQuiz: quizzes.answer,
    saveQuiz: quizzes.save,
    openSource: (messageId, citationId) =>
      onOpenSource({ chatId: chat.id, messageId, citationId }),
    addAnnotation: annotations.add,
    saveAnnotation: (id, note, withEnter) => {
      annotations.save(id, note)
      if (withEnter) onAnnotated()
    },
    removeAnnotation: annotations.remove,
    toggleAnnotation: annotations.toggle,
    setRevealing: onRevealing,
  })

  /** Gathers what one reply shows from the rest of the chat. */
  const replyFacts = (
    message: SavedChatMessage,
    index: number,
    latest: boolean
  ): ReplyFacts => {
    const own = onReplies.filter((item) => item.messageId === message.id)
    return {
      annotations: own,
      allAnnotations: linkableAnnotations(messages, index),
      expandedAnnotationId: own.some(({ id }) => id === annotations.expandedId)
        ? annotations.expandedId
        : undefined,
      liveEvents:
        message.status === "running" && liveEvents.length ? liveEvents : undefined,
      quizSaving: quizzes.savingFor(message),
      answeredQuizzes: quizzes.answersFor(message.id),
      findPage: PAGE_FENCE.test(message.content) ? pages.find : undefined,
      ...(latest && !replies.running ? { labProjects, defaultLabProjectId } : {}),
      failure:
        latest && message.status === "failed"
          ? {
              reason: chat.lastErrorReason,
              problem: chat.lastError,
              providerId: chat.providerId,
            }
          : undefined,
    }
  }

  return (
    <div
      className={cn(
        "mx-auto flex w-full max-w-174 flex-col",
        embedded ? "gap-6" : "gap-6 md:gap-7"
      )}
      aria-live="polite"
    >
      {messages.map((message, index) => {
        const latest = index === messages.length - 1
        return (
          <MessageRow
            key={message.id}
            message={message}
            chatId={chat.id}
            embedded={embedded}
            latest={latest}
            running={replies.running}
            pending={actionId === message.id}
            copied={copiedId === message.id}
            today={today}
            editText={editing.messageId === message.id ? editing.text : undefined}
            editRemovesLater={
              editing.messageId === message.id &&
              messages.slice(index + 1).some(({ role }) => role === "user")
            }
            attachments={attachmentsSentWith(message, chat)}
            mentions={mentionedBy(message, chat)}
            // Beside a page being studied, a drill would take the learner away from it.
            drillHref={
              !embedded && chat.projectId
                ? `/projects/${chat.projectId}/practice/drill`
                : undefined
            }
            reply={
              message.role === "assistant" ? replyFacts(message, index, latest) : undefined
            }
            actions={actions}
          />
        )
      })}
    </div>
  )
}
