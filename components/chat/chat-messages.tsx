"use client"

/** The messages of a saved chat, with what can be done to each. */

import { useState } from "react"

import { AnnotatedAssistantMessage } from "@/components/chat/annotated-assistant-message"
import type {
  SavedChat,
  SavedChatAttachment,
  SavedChatMessage,
} from "@/components/chat/chat-context"
import { AttachmentChip, UserMessageBody } from "@/components/chat/chat-message-chips"
import type { FloatingAnnotation } from "@/components/chat/floating-annotation-chip"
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
import { InteractiveBlocksProvider } from "@/components/ui/interactive-blocks"
import { type ChatAnnotation } from "@/components/ui/markdown"
import { Textarea } from "@/components/ui/textarea"
import type { Id } from "@/convex/_generated/dataModel"
import type { AgentRequest } from "@/lib/agent-request"
import { agentRequestFromValue } from "@/lib/client/workspace-chat-events"
import type { LabBlock } from "@/lib/interactive-blocks"
import { LESSON_SECTION_LABEL_PREFIX } from "@/lib/lesson-passage"
import type { ProviderActivityEvent } from "@/lib/provider-activity"
import { isHandoffReason } from "@/lib/provider-handoff"
import { cn } from "@/lib/utils"

/** Sent by the Quiz me action; the reply uses interactive quiz blocks. */
const QUIZ_ME_MESSAGE =
  "Quiz me on this: ask three questions that check I understood the key ideas, then tell me what to review."

/** Formats a message creation time as a local 24-hour clock value. */
function formatMessageTime(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(timestamp)
}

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

/** Shows something saved with a chat, linking to the file or page it came from. */
export function SavedAttachmentChip({
  attachment,
  chatId,
}: {
  attachment: SavedChatAttachment
  chatId: Id<"workspaceChats"> | undefined
}) {
  const { documentId, projectId } = attachment
  const file = documentId
    ? `/api/chat/files?documentId=${encodeURIComponent(documentId)}&${projectId ? `projectId=${encodeURIComponent(projectId)}` : `chatId=${encodeURIComponent(chatId ?? "")}`}`
    : undefined
  return (
    <AttachmentChip
      kind={attachment.kind}
      label={attachment.label}
      previewUrl={attachment.mimeType?.startsWith("image/") ? file : undefined}
      href={file ?? attachment.url ?? undefined}
    />
  )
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

/** Numbers every annotation in the chat, so a reply can refer to one sent earlier. */
function chatAnnotations(
  sent: readonly FloatingAnnotation[],
  drafts: readonly FloatingAnnotation[]
): ChatAnnotation[] {
  return [
    ...sent.map((item, index) => ({ ...item, number: item.number ?? index + 1 })),
    ...drafts,
  ].map(({ id, number, messageId, selectedText, note, createdAt }) => ({
    id,
    number,
    messageId,
    selectedText,
    note,
    createdAt,
  }))
}

/**
 * Finds what was sent with one of the learner's messages. Older chats didn't
 * save which message that was, so theirs sit on the first one.
 */
function attachmentsSentWith(
  message: SavedChatMessage,
  { messages, attachments }: SavedChat
): SavedChatAttachment[] {
  if (message.role !== "user") return []
  const sent = messages.filter((item) => item.role === "user")
  return attachments.filter(({ label, clientMessageId }) => {
    // The learner is looking at the lesson; a chip for it adds nothing.
    if (label.startsWith(LESSON_SECTION_LABEL_PREFIX)) return false
    const known =
      clientMessageId &&
      sent.some((item) => item.clientMessageId === clientMessageId)
    return known
      ? clientMessageId === message.clientMessageId
      : sent[0]?.id === message.id
  })
}

/** What every message needs from the chat around it. */
type MessageContext = {
  chat: SavedChat
  embedded: boolean
  replies: ChatReplies
  /** Message whose edit, branch, steer or continuation is under way. */
  actionId: string | undefined
  annotations: DraftAnnotations
  quizzes: ChatQuizzes
  pages: ChatPages
  /** Called as a page sends a question, whose answer lands below the page. */
  onPageAsk: () => void
  /** Tool activity of the reply being written, before it is saved. */
  liveEvents: ProviderActivityEvent[]
  editing: MessageEditing
  /** Projects a lab can be made in, and the one it is offered in first. */
  labProjects: { id: string; title: string }[]
  defaultLabProjectId: string | undefined
  onOpenSource: (selection: SourceSelection) => void
}

/** A reply that ended with no text: why, or that it was stopped. */
function EmptyReply({ chat, latest }: { chat: SavedChat; latest: boolean }) {
  // The chat's error belongs to its latest reply. An earlier one left
  // empty, or one the learner stopped, such as by talking over it, just
  // says so rather than reporting a failure.
  if (!latest) return <p className="text-muted-foreground">No reply.</p>
  // An unavailable model is the title of the offer below.
  if (chat.lastErrorReason === "model-unavailable") return null
  if (chat.lastErrorReason === "aborted")
    return <p className="text-muted-foreground">Stopped.</p>
  return <p>{chat.lastError || "Blitz could not finish this reply."}</p>
}

/** One of Blitz's replies: its thinking, notices, text, and an offer to continue it elsewhere. */
function ReplyBody({
  message,
  latest,
  allAnnotations,
  ...context
}: MessageContext & {
  message: SavedChatMessage
  latest: boolean
  allAnnotations: ChatAnnotation[]
}) {
  const { chat, replies, annotations, quizzes, pages, liveEvents } = context
  const requests = message.agentRequests
    .map((value) => agentRequestFromValue(value))
    .filter(
      (request): request is AgentRequest =>
        request !== undefined && request.status !== "pending"
    )
  const ownAnnotations = [
    ...sentAnnotations(chat.messages).map((item) => ({ ...item, isDraft: false })),
    ...annotations.items.map((item) => ({ ...item, isDraft: true })),
  ].filter((item) => item.messageId === message.id)

  /** Gives this chat full access to a project and has it build the lab it offered. */
  const makeLab = (lab: LabBlock, projectId: string): void => {
    // The offer is the reply just before this, so the message only has to name it.
    void replies.send({
      message: `Make the lab “${lab.title}” you just described.`,
      buildIn: projectId as Id<"projects">,
    })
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
        startedAt={message.createdAt}
        events={
          message.status === "running" && liveEvents.length
            ? liveEvents
            : message.providerEvents
        }
        requests={requests}
      />
      <TurnNotices notices={message.notices} context="chat" />
      {message.content ? (
        <InteractiveBlocksProvider
          value={{
            streaming: message.status === "running",
            quizSaving: quizzes.savingFor(message),
            answeredQuizzes: quizzes.answersFor(message.id),
            onQuizAnswer: (block, selected) =>
              quizzes.answer(message.id, block, selected),
            // A page asks from wherever it is, since the learner may still be working in it.
            findPage: (block) =>
              pages.find(
                message.id,
                block,
                replies.running
                  ? undefined
                  : (text, page) => {
                      context.onPageAsk()
                      void replies.send({ message: text, page })
                    }
              ),
            // Suggested follow-ups send a new message from the latest reply only.
            ...(latest && !replies.running
              ? {
                  onFollowUp: (text: string) => void replies.send({ message: text }),
                  labMaking: {
                    projects: context.labProjects,
                    defaultProjectId: context.defaultLabProjectId,
                    onMake: makeLab,
                  },
                }
              : {}),
          }}
        >
          <AnnotatedAssistantMessage
            messageId={message.id}
            content={message.content}
            citations={message.citations}
            citationsSpanFiles={message.citationsSpanFiles}
            annotations={ownAnnotations}
            allChatAnnotations={allAnnotations}
            expandedAnnotationId={annotations.expandedId}
            isReadOnly={replies.running}
            onToggleExpand={annotations.toggle}
            onCitation={(citation) =>
              context.onOpenSource({
                chatId: chat.id,
                messageId: message.id,
                citationId: citation.id,
              })
            }
            onAddAnnotation={(selectedText) =>
              annotations.add(message.id, selectedText)
            }
            onSaveAnnotation={annotations.save}
            onDeleteAnnotation={annotations.remove}
          />
        </InteractiveBlocksProvider>
      ) : message.status === "failed" ? (
        <EmptyReply chat={chat} latest={latest} />
      ) : null}
      {latest &&
      message.status === "failed" &&
      isHandoffReason(chat.lastErrorReason) ? (
        <ProviderHandoffOffer
          chatId={chat.id}
          messageId={message.id}
          providerId={chat.providerId}
          reason={chat.lastErrorReason}
          problem={chat.lastError}
          disabled={replies.running}
          onContinue={() => replies.continueReply(message.id)}
        />
      ) : null}
    </>
  )
}

/** The learner's message as it is edited, sent again from a branch of the chat. */
function EditMessage({
  editing,
  pending,
  onSave,
}: {
  editing: MessageEditing
  pending: boolean
  onSave: () => void
}) {
  return (
    <div className="space-y-2">
      <Textarea
        aria-label="Edit message"
        autoFocus
        maxLength={4_000}
        rows={3}
        value={editing.text}
        disabled={pending}
        className="max-h-48 min-w-[min(28rem,70vw)] resize-y rounded-xl border-0 bg-background text-base font-normal md:text-base"
        onChange={(event) => editing.setText(event.target.value)}
      />
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          size="pill-sm"
          className="hover:bg-foreground/10"
          disabled={pending}
          onClick={editing.cancel}
        >
          Cancel
        </Button>
        <Button
          type="button"
          variant="brand"
          size="pill-sm"
          disabled={!editing.text.trim() || pending}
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
 * Renders a chat's messages, oldest first.
 *
 * @param props.onEditing - Called as a message opens for editing.
 * @param props.onCopyFailed - Called when a message couldn't be copied.
 */
export function ChatMessages({
  onEditing,
  onCopyFailed,
  ...context
}: MessageContext & {
  onEditing: () => void
  onCopyFailed: () => void
}) {
  const { chat, embedded, replies, actionId, editing } = context
  const { messages } = chat
  const [copiedId, setCopiedId] = useState<string>()
  const allAnnotations = chatAnnotations(
    sentAnnotations(messages),
    context.annotations.items
  )

  /** Copies one user or assistant message and confirms the action inline. */
  const copy = async ({ id, content }: SavedChatMessage): Promise<void> => {
    try {
      await writeClipboardText(content)
      setCopiedId(id)
    } catch {
      onCopyFailed()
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
        const fromLearner = message.role === "user"
        const beingEdited = editing.messageId === message.id
        const latest = index === messages.length - 1
        const pending = actionId === message.id
        const attachments = attachmentsSentWith(message, chat)
        return (
          <article
            key={message.id}
            className={cn(
              "group leading-relaxed",
              fromLearner
                ? "ml-auto flex max-w-[88%] flex-col items-end text-base sm:max-w-[78%]"
                : cn(
                    "mr-auto w-full min-w-0 text-base",
                    !embedded && "text-[17px] md:text-lg md:leading-[1.68]"
                  )
            )}
          >
            {attachments.length ? (
              <ul
                aria-label="Attached files and context"
                className="mb-1.5 flex min-w-0 flex-wrap items-center justify-end gap-1.5"
              >
                {attachments.map((attachment) => (
                  <SavedAttachmentChip
                    key={attachment.id}
                    attachment={attachment}
                    chatId={chat.id}
                  />
                ))}
              </ul>
            ) : null}
            <div
              className={cn(
                fromLearner && "rounded-[18px] bg-muted px-4 py-3 font-medium",
                beingEdited && "w-full",
                message.status === "failed" && !fromLearner && "text-destructive"
              )}
            >
              {!fromLearner ? (
                <ReplyBody
                  {...context}
                  message={message}
                  latest={latest}
                  allAnnotations={allAnnotations}
                />
              ) : beingEdited ? (
                <EditMessage
                  editing={editing}
                  pending={pending}
                  onSave={() => void replies.saveEdit(message.id, editing.text)}
                />
              ) : (
                <UserMessageBody
                  content={message.content}
                  annotations={message.annotations as FloatingAnnotation[]}
                />
              )}
            </div>
            {beingEdited ? null : (
              <MessageActions
                role={message.role}
                status={message.status}
                content={message.content}
                time={{
                  label: formatMessageTime(message.createdAt),
                  iso: new Date(message.createdAt).toISOString(),
                }}
                latest={latest}
                copied={copiedId === message.id}
                disabled={replies.running}
                pending={pending}
                // Beside a page being studied, a drill would take the learner away from it.
                drillHref={
                  !embedded && chat.projectId
                    ? `/projects/${chat.projectId}/practice/drill`
                    : undefined
                }
                onCopy={() => void copy(message)}
                onEdit={() => {
                  editing.begin(message.id, message.content)
                  onEditing()
                }}
                onContinue={() => void replies.continueReply(message.id)}
                onQuiz={() => void replies.send({ message: QUIZ_ME_MESSAGE })}
                onBranch={() => void replies.branchFrom(message.id)}
              />
            )}
          </article>
        )
      })}
    </div>
  )
}
