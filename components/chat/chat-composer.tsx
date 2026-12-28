"use client"

/** The box a chat message is written in, with everything that sits on top of it and under it. */

import {
  ArrowDown01Icon,
  PauseIcon,
  PlayIcon,
  SendIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react"

import { AgentRequestPanel } from "@/components/chat/agent-request-panel"
import { AttachmentList } from "@/components/chat/attachment-list"
import {
  ChatAgentControls,
  type ChatAgentProject,
} from "@/components/chat/chat-agent-controls"
import type {
  ChatLessonContext,
  SavedChatAttachment,
} from "@/components/chat/chat-context"
import { AnnotationAttachmentChip } from "@/components/chat/chat-message-chips"
import { savedAttachmentItem } from "@/components/chat/chat-messages"
import { sendsWithoutText } from "@/components/chat/chat-turn-request"
import {
  AddToMessageMenu,
  COMPOSER_BOX,
  COMPOSER_OPTIONS,
  COMPOSER_OPTIONS_BUTTON,
  COMPOSER_TEXT,
  UploadStatus,
  type DraftAttachment,
} from "@/components/chat/composer-attachments"
import { MentionedDraft } from "@/components/chat/mention-parts"
import {
  MentionList,
  mentionRowId,
  useMentionPicker,
  type MentionPicker,
} from "@/components/chat/mention-picker"
import { ReplyModelName, ReplyModelPicker } from "@/components/chat/reply-model-picker"
import type { ChatAgentSettings } from "@/components/chat/use-chat-agent-settings"
import { MAX_MESSAGE_LENGTH, type ChatDraft } from "@/components/chat/use-chat-composer"
import type { ChatPages } from "@/components/chat/use-chat-pages"
import type { ChatReplies } from "@/components/chat/use-chat-replies"
import type { ChatView } from "@/components/chat/use-chat-view"
import type { LiveReply } from "@/components/chat/use-live-reply"
import { DictationButton, DictationStatus } from "@/components/learn/teach-voice"
import { Button } from "@/components/ui/button"
import { CancelIcon } from "@/components/ui/icon"
import { QuotedPassage } from "@/components/ui/markdown"
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Textarea } from "@/components/ui/textarea"
import {
  TalkButton,
  VoiceBar,
  VoiceError,
  type VoiceSession,
} from "@/components/voice/voice-conversation"
import type { Id } from "@/convex/_generated/dataModel"
import { cn } from "@/lib/utils"

/** Subscribes to platform changes (static across browser runtime). */
function subscribeToPlatform() {
  return () => {}
}

/** Reads whether the client platform is macOS or iOS. */
function getPlatformIsMac(): boolean {
  return typeof navigator !== "undefined"
    ? /(Mac|iPhone|iPod|iPad)/i.test(navigator.platform || navigator.userAgent)
    : true
}

/** Default snapshot for server rendering (Mac desktop default). */
function getServerPlatformIsMac(): boolean {
  return true
}

/** What the composer needs from the chat around it. */
type ChatComposerProps = {
  inputRef: RefObject<HTMLTextAreaElement | null>
  view: ChatView
  composer: ChatDraft
  replies: ChatReplies
  pages: ChatPages
  live: LiveReply
  agent: ChatAgentSettings
  voice: VoiceSession
  lesson: ChatLessonContext | undefined
  embedded: boolean
  /** The chat's own project, which goes without a chip. */
  homeProjectId: Id<"projects"> | undefined
  projects: ChatAgentProject[] | undefined
  /** Whether the chat's model is being saved. */
  savingSettings: boolean
  onSavingSettings: (saving: boolean) => void
  /** Saved files and links with no message to sit on. */
  orphans: SavedChatAttachment[]
  /** Whether there are messages above, which the button over the composer scrolls to the end of. */
  hasMessages: boolean
  scrolledUp: boolean
  onScrollToLatest: () => void
  onAttachProject: () => void
  error: string
  /** Shows a failure, or clears the last one with "". */
  onError: (message: string) => void
}

/** One line over the composer about what happens next, with a way out of it. */
function ComposerNote({
  children,
  action,
}: {
  children: ReactNode
  action: ReactNode
}) {
  return (
    <div className="mb-2 flex items-center justify-between gap-2 rounded-2xl bg-muted py-1 pr-1 pl-4 text-[15px]">
      {children}
      {action}
    </div>
  )
}

/** Moves to the newest message, or shows that a reply is being written. */
function LatestMessageButton({
  streaming,
  onClick,
}: {
  streaming: boolean
  onClick: () => void
}) {
  const label = streaming ? "Generating response" : "Scroll to latest message"
  return (
    <Button
      type="button"
      variant="secondary"
      size="icon"
      aria-label={label}
      title={label}
      disabled={streaming}
      onClick={onClick}
      className="absolute -top-12 left-1/2 z-10 size-10 -translate-x-1/2 rounded-full"
    >
      {streaming ? (
        <span className="flex items-center gap-0.5" aria-hidden="true">
          <span className="size-1 animate-bounce rounded-full bg-current motion-reduce:animate-none" />
          <span className="size-1 animate-bounce rounded-full bg-current [animation-delay:120ms] motion-reduce:animate-none" />
          <span className="size-1 animate-bounce rounded-full bg-current [animation-delay:240ms] motion-reduce:animate-none" />
        </span>
      ) : (
        <HugeiconsIcon icon={ArrowDown01Icon} size={16} aria-hidden="true" />
      )}
    </Button>
  )
}

/** Everything the next message takes with it, and saved files that no message shows. */
function AttachedContext({
  view,
  composer,
  pages,
  agent,
  embedded,
  homeProjectId,
  orphans,
}: Pick<
  ChatComposerProps,
  "view" | "composer" | "pages" | "agent" | "embedded" | "homeProjectId" | "orphans"
>) {
  const { files, annotations } = composer
  const { newChatProjectId } = agent
  // The Chat page also shows the project a new chat will belong to, since that can still be changed.
  const changeableProject = !embedded && !view.chatId
  const unsent = files.attachments.filter(
    ({ kind, projectId }) =>
      kind !== "project" || projectId !== homeProjectId || changeableProject
  )
  if (
    !orphans.length &&
    !unsent.length &&
    !pages.attachments.length &&
    !annotations.items.length
  )
    return null

  /** Takes something back out of the next message. A new chat without its project belongs to none. */
  const remove = (attachment: DraftAttachment): void => {
    files.remove(attachment)
    if (attachment.kind === "project") agent.leaveProject(attachment.projectId)
  }

  return (
    <AttachmentList
      label="Attached context"
      className="mb-2"
      items={[
        ...orphans.map((attachment) => savedAttachmentItem(attachment, view.chatId)),
        ...unsent.map((attachment) => ({
          id: attachment.id,
          kind: attachment.kind,
          label: attachment.label,
          previewUrl: attachment.previewUrl,
          foldable: Boolean(attachment.documentId || attachment.url),
          onRemove:
            // A file already saved into the chat's project keeps the chat there.
            attachment.kind === "project" &&
            attachment.projectId === newChatProjectId &&
            files.attachments.some((item) => item.documentId && !item.ownerToken)
              ? undefined
              : () => remove(attachment),
        })),
        ...pages.attachments.map(({ id, kind, label }) => ({
          id,
          kind,
          label,
          foldable: false,
          onRemove: () => pages.dismiss(id),
        })),
      ]}
    >
      {annotations.items.length ? (
        <AnnotationAttachmentChip
          annotations={annotations.items}
          onSelect={annotations.expand}
          onRemove={annotations.clear}
        />
      ) : null}
    </AttachmentList>
  )
}

/** The model, access level and working project, behind the button that names the model. */
function ReplyOptions({
  composer,
  agent,
  projects,
  disabled,
  onSavingSettings,
}: Pick<
  ChatComposerProps,
  "composer" | "agent" | "projects" | "onSavingSettings"
> & { disabled: boolean }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="pill-sm"
          className={COMPOSER_OPTIONS_BUTTON}
          disabled={disabled}
        >
          <span className="sr-only">Reply options, </span>
          <ReplyModelName />
          <HugeiconsIcon icon={ArrowDown01Icon} aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className={COMPOSER_OPTIONS}>
        <div className="space-y-5">
          <section className="space-y-2.5">
            <h2 className="text-[15px] font-medium">Model</h2>
            {/* Settings are read when a turn starts, so changes made
                during a reply apply to the next message. */}
            <ReplyModelPicker
              chatProvider={agent.providerId}
              access={agent.accessLevel}
              onAccessChange={agent.changeAccess}
              disabled={disabled}
              onSaveStateChange={onSavingSettings}
            />
          </section>
          <section className="space-y-2.5">
            <h2 className="text-[15px] font-medium">Working project</h2>
            <ChatAgentControls
              workingProjectId={agent.workingProjectId}
              projects={projects}
              disabled={disabled}
              onWorkingProjectChange={(projectId) =>
                agent.changeWorkingProject(projectId, composer.files.attachments)
              }
            />
          </section>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** The buttons at the end of the box: send, or whatever the reply on screen allows instead. */
function SendButtons({
  view,
  composer,
  replies,
  voice,
  lesson,
}: Pick<ChatComposerProps, "view" | "composer" | "replies" | "voice" | "lesson">) {
  const { continuable, running, streaming } = replies
  const text = composer.text.trim()
  const busy = Boolean(view.actionId)

  if (streaming) {
    const hasDraft =
      text ||
      sendsWithoutText(composer.files.attachments) ||
      composer.annotations.written.length > 0
    if (!hasDraft)
      return (
        <Button
          type="button"
          variant="brand"
          size="icon-pill"
          aria-label="Pause reply"
          className="ml-auto"
          disabled={busy}
          onClick={replies.pause}
        >
          <HugeiconsIcon icon={PauseIcon} size={18} strokeWidth={2} />
        </Button>
      )
    return (
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        {/* A message that mentions something, quotes the lesson or has no text can only go next; see `steer`. */}
        {composer.mentions.length || lesson?.quote || !text ? null : (
          <Button
            type="button"
            size="pill"
            variant="ghost"
            className="px-4 hover:bg-foreground/10 dark:hover:bg-foreground/10"
            disabled={busy}
            onClick={() => void replies.steer()}
            title="Stop this reply and send now"
          >
            Send now
          </Button>
        )}
        <Button
          type="button"
          variant="brand"
          size="icon-pill"
          disabled={busy}
          onClick={replies.queueDraft}
          aria-label="Queue message"
        >
          <HugeiconsIcon icon={SendIcon} size={16} strokeWidth={2} />
        </Button>
      </div>
    )
  }

  if (continuable)
    return (
      <Button
        type="button"
        variant="brand"
        size="icon-pill"
        aria-label={text ? "Send and continue reply" : "Continue reply"}
        className="ml-auto"
        disabled={running}
        onClick={() => void replies.continueReply(continuable.id, text || undefined)}
      >
        <HugeiconsIcon icon={PlayIcon} size={18} strokeWidth={2} />
      </Button>
    )

  return (
    <>
      {lesson ? null : (
        <TalkButton session={voice} disabled={composer.dictation.state !== "idle"} />
      )}
      <DictationButton dictation={composer.dictation} disabled={running} />
      <Button
        type="button"
        variant="brand"
        size="icon-pill"
        aria-label="Send message"
        disabled={
          (!text &&
            !composer.annotations.items.length &&
            !lesson?.quote &&
            !sendsWithoutText(composer.files.attachments)) ||
          running
        }
        onClick={() => void replies.send()}
      >
        <HugeiconsIcon icon={SendIcon} size={18} strokeWidth={2} />
      </Button>
    </>
  )
}

/**
 * The text field. Once the text mentions something, it is drawn by a copy of
 * itself underneath, where names can be marked, and the field's own text turns
 * clear. It stays a plain field all the same, so undo, dictation, spelling and
 * input methods work as they do anywhere.
 */
function MessageField({
  inputRef,
  composer,
  picker,
  disabled,
  ...props
}: Pick<ChatComposerProps, "inputRef" | "composer"> & { picker: MentionPicker } & Omit<
    ComponentProps<typeof Textarea>,
    "ref" | "value"
  >) {
  const { text, mentions } = composer
  const drawn = useRef<HTMLDivElement>(null)
  const marked = mentions.length > 0
  /** Keeps the copy on the same lines as the field, which may have scrolled before there was a copy. */
  const follow = useCallback((): void => {
    if (drawn.current && inputRef.current) drawn.current.scrollTop = inputRef.current.scrollTop
  }, [inputRef])
  useLayoutEffect(follow, [follow, text, marked])

  return (
    <div className="relative">
      {marked ? (
        <div
          ref={drawn}
          aria-hidden="true"
          className={cn(
            COMPOSER_TEXT,
            "pointer-events-none absolute inset-0 overflow-hidden wrap-break-word whitespace-pre-wrap",
            disabled && "opacity-50"
          )}
        >
          <MentionedDraft text={text} mentions={mentions} />
        </div>
      ) : null}
      <Textarea
        ref={inputRef}
        value={text}
        maxLength={MAX_MESSAGE_LENGTH}
        rows={1}
        disabled={disabled}
        aria-autocomplete="list"
        aria-controls={picker.open && picker.found.length ? picker.listId : undefined}
        aria-activedescendant={
          picker.open && picker.found.length
            ? mentionRowId(picker.listId, picker.active)
            : undefined
        }
        className={cn(
          COMPOSER_TEXT,
          "relative max-h-40",
          // A scroll bar would leave the field narrower than its copy, and a solid selection would hide it.
          marked &&
            "[scrollbar-width:none] text-transparent caret-foreground selection:bg-brand/30 selection:text-transparent"
        )}
        onScroll={follow}
        onSelect={(event) => picker.onSelect(event.currentTarget)}
        {...props}
      />
    </div>
  )
}

/**
 * Renders the composer stuck to the bottom of the conversation, with the
 * agent's requests, the queued follow-up and the voice bar over it.
 */
export function ChatComposer({
  inputRef,
  view,
  composer,
  replies,
  pages,
  live,
  agent,
  voice,
  lesson,
  embedded,
  homeProjectId,
  projects,
  savingSettings,
  onSavingSettings,
  orphans,
  hasMessages,
  scrolledUp,
  onScrollToLatest,
  onAttachProject,
  error,
  onError,
}: ChatComposerProps) {
  const isMac = useSyncExternalStore(
    subscribeToPlatform,
    getPlatformIsMac,
    getServerPlatformIsMac
  )
  const { files, dictation } = composer
  const { continuable, running, streaming } = replies
  const { queued } = view
  const voiceOn = voice.phase !== "off"
  const boxRef = useRef<HTMLDivElement>(null)
  const picker = useMentionPicker({
    inputRef,
    composer,
    chatId: view.chatId,
    projectId: homeProjectId,
    queued: (queued?.attachments ?? []).flatMap(({ mention }) => mention ?? []),
    onError,
  })

  /** Sends on Enter, queues while running, or hot-steers with ⌘Enter / Ctrl+Enter. */
  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    // Enter that accepts what an input method suggests isn't for the message. Safari only marks it with this key code.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (picker.onKeyDown(event)) return
    if (event.key !== "Enter" || event.shiftKey || event.altKey) return
    event.preventDefault()
    // Enter held a moment too long on an annotation, which brings the cursor here, doesn't send it.
    if (event.repeat) return
    const text = composer.text.trim()
    if (streaming) {
      if (!event.metaKey && !event.ctrlKey) replies.queueDraft()
      else void replies.steer()
    } else if (continuable)
      void replies.continueReply(continuable.id, text || undefined)
    else void replies.send()
  }

  return (
    // Above the messages' own markers. Its empty edges let clicks through to the messages.
    <div className="pointer-events-none sticky bottom-0 isolate z-40 shrink-0">
      <div className="relative mx-auto w-full max-w-180 px-3 *:pointer-events-auto">
        {hasMessages && (scrolledUp || streaming) ? (
          <LatestMessageButton streaming={streaming} onClick={onScrollToLatest} />
        ) : null}
        <AttachedContext
          view={view}
          composer={composer}
          pages={pages}
          agent={agent}
          embedded={embedded}
          homeProjectId={homeProjectId}
          orphans={orphans}
        />
        {live.request ? (
          <AgentRequestPanel key={live.request.request.id} {...live.request} />
        ) : null}
        {queued ? (
          <ComposerNote
            action={
              <Button
                type="button"
                variant="ghost"
                size="pill-sm"
                className="px-3 text-muted-foreground hover:text-destructive"
                onClick={view.dropQueued}
                aria-label="Delete queued message"
              >
                Delete
              </Button>
            }
          >
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 text-muted-foreground">Next:</span>
              <span className="truncate text-foreground">
                {queued.message ||
                  (queued.attachments.length
                    ? `${queued.attachments.length} ${queued.attachments.length === 1 ? "attachment" : "attachments"}`
                    : "Queued message")}
              </span>
            </div>
          </ComposerNote>
        ) : null}
        {continuable ? (
          <ComposerNote
            action={
              <Button
                type="button"
                variant="ghost"
                size="pill-sm"
                className="px-3"
                onClick={() => view.setDismissedId(continuable.id)}
              >
                Ask something else
              </Button>
            }
          >
            <span className="text-muted-foreground">Reply paused</span>
          </ComposerNote>
        ) : null}
        <VoiceError session={voice} onTypeInstead={composer.focus} />
        {lesson?.voice?.bar ?? null}
        {voiceOn ? (
          <VoiceBar
            session={voice}
            hint="Ask anything. Blitz answers out loud."
            onTypeInstead={() => {
              voice.stop()
              window.requestAnimationFrame(composer.focus)
            }}
          />
        ) : null}
        <Popover open={picker.open} onOpenChange={(open) => !open && picker.close()}>
          <PopoverAnchor virtualRef={boxRef} />
          <MentionList picker={picker} anchorRef={boxRef} />
        </Popover>
        <div
          ref={boxRef}
          className={cn(
            COMPOSER_BOX,
            files.dragging && "ring-2 ring-brand",
            (voiceOn || lesson?.voice?.bar) && "hidden"
          )}
        >
          {lesson?.quote ? (
            <div className="flex items-start gap-1 pt-1.5 pl-3">
              <blockquote className="line-clamp-3 min-w-0 flex-1 border-l-2 border-brand pl-3 text-sm whitespace-pre-line text-muted-foreground">
                <QuotedPassage text={lesson.quote.text} />
              </blockquote>
              <Button
                type="button"
                variant="ghost"
                className="-mt-1.5 size-9 rounded-full p-0 text-muted-foreground"
                aria-label="Remove quoted passage"
                onClick={() => {
                  lesson.onQuoteCleared()
                  composer.focus()
                }}
              >
                <CancelIcon aria-hidden="true" />
              </Button>
            </div>
          ) : null}
          {/* File drops bubble to the chat pane's single drop handler. */}
          <MessageField
            inputRef={inputRef}
            composer={composer}
            picker={picker}
            aria-label="Message Blitz"
            autoFocus={embedded}
            disabled={files.uploading || savingSettings || Boolean(view.actionId)}
            placeholder={
              streaming
                ? isMac
                  ? "Enter sends next, ⌘Enter sends now"
                  : "Enter sends next, Ctrl+Enter sends now"
                : continuable
                  ? "Add a note, or press play to continue"
                  : lesson?.quote
                    ? "Ask about this, or just press Enter"
                    : "Message Blitz"
            }
            onChange={(event) => {
              if (!composer.text.trim() && event.target.value.trim())
                replies.openAgent(false)
              composer.write(event.target.value)
              picker.onChange(event.target)
            }}
            onPaste={(event) => files.paste(event, running)}
            onKeyDown={handleKeyDown}
          />
          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="flex min-w-0 flex-1 items-center">
              <AddToMessageMenu
                disabled={running || Boolean(continuable)}
                onMention={picker.start}
                onFiles={(chosen) => void files.chooseFiles(chosen)}
                onProject={onAttachProject}
              />
              <ReplyOptions
                composer={composer}
                agent={agent}
                projects={projects}
                disabled={Boolean(continuable)}
                onSavingSettings={onSavingSettings}
              />
            </div>
            <SendButtons
              view={view}
              composer={composer}
              replies={replies}
              voice={voice}
              lesson={lesson}
            />
          </div>
        </div>
      </div>
      {/* Messages fade out before this line, so it stays readable. */}
      <div
        className={cn(
          "relative bg-background pb-2 before:absolute before:inset-x-0 before:bottom-full before:-z-10 before:h-10 before:bg-linear-to-t before:from-background before:to-transparent",
          !embedded && "md:pb-3"
        )}
      >
        <div className="pointer-events-auto mx-auto min-h-6 w-full max-w-180 px-6 pt-2">
          {voiceOn ? null : <DictationStatus dictation={dictation} />}
          {files.uploading ? (
            <p role="status" className="text-sm text-muted-foreground">
              <UploadStatus {...files.progress} />
            </p>
          ) : null}
          {replies.startingElsewhere ? (
            <p role="status" className="text-sm text-muted-foreground">
              Sending your question…
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : (
            <p className="text-center text-[13px] text-muted-foreground">
              Blitz can make mistakes. Check important details.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
