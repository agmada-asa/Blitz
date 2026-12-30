"use client"

/**
 * Renders a Teach session as a lesson: tutor replies follow one another as
 * plain sections with citations and interactive blocks, the messages that move
 * the lesson along are left out, and questions the learner asked here before
 * the side chat existed stay visible as chat bubbles. Compactions
 * and lesson updates show as dividers where they happened, a section taught again
 * from the outline replaces its earlier reply in place and says how it was
 * redone, a section taught again after an update says so and keeps the
 * earlier version above it, and a reply that stopped short because of a refusal
 * or a blocked tool says so.
 */

import type { FunctionReturnType } from "convex/server"
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react"

import { ReadAloudButton } from "@/components/chat/read-aloud-button"
import { ContinuedWithNote } from "@/components/chat/provider-handoff-offer"
import { TurnNotices } from "@/components/chat/turn-notices"
import { useSavedPages } from "@/components/chat/use-saved-pages"
import { ElapsedTime } from "@/components/ui/elapsed-time"
import { LoadingIcon } from "@/components/ui/icon"
import { InteractiveBlocksProvider } from "@/components/ui/interactive-blocks"
import { Markdown } from "@/components/ui/markdown"
import type { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useSmoothText } from "@/hooks/use-smooth-text"
import type { CitationLink } from "@/lib/citations"
import { playSection, SECTION_ARRIVAL_MS, SECTION_LANDING_MS } from "@/lib/client/section-reveal"
import type { QuizBlock, VizBlock, VizUpdateBlock } from "@/lib/interactive-blocks"
import {
  isTeachPrecheck,
  parseTeachSectionMarker,
  stripTeachMarkers,
  TEACH_QUICK_REPLIES,
  TEACH_REDO_STYLES,
  type TeachOutline,
} from "@/lib/teach"
import {
  AFTER_LAST_MESSAGE,
  placeTeachCompactions,
  teachCompactionText,
  type PlacedTeachCompaction,
  type TeachCompactionRecord,
} from "@/lib/teach-compactions"
import {
  arrangeTeachReplacements,
  teachReplyUpdateLabels,
  teachUpdateDividerText,
  type TeachReplyMarker,
  type TeachReplyUpdateLabel,
  type TeachUpdateRecord,
} from "@/lib/teach-updates"

/** One saved message from the Teach session. */
export type TeachMessage = NonNullable<
  FunctionReturnType<typeof api.workspaceChats.get>
>["messages"][number]

/** Latest answers keyed by message ID, then quiz ID. */
export type AnsweredQuizzes = FunctionReturnType<typeof api.teach.answeredQuizzes>

/** Messages that only move the lesson along. */
const NAVIGATION_TEXT = new Set<string>([
  TEACH_QUICK_REPLIES.start,
  TEACH_QUICK_REPLIES.next,
  TEACH_QUICK_REPLIES.precheckDone,
  TEACH_QUICK_REPLIES.skipPrecheck,
])

/** Returns whether a learner message moved the lesson along or jumped to a section. */
function isNavigationMessage(content: string): boolean {
  return NAVIGATION_TEXT.has(content.trim()) || /^Teach section \d+:/i.test(content.trim())
}

/** Props for the lesson stream. */
type TeachLessonProps = {
  /** The lesson's chat, which its interactive pages are saved with. */
  chatId: Id<"workspaceChats">
  messages: TeachMessage[]
  outline: TeachOutline | null
  answered: AnsweredQuizzes | undefined
  onCitation: (messageId: string, citation: CitationLink) => void
  onQuizAnswer: (
    messageId: string,
    block: QuizBlock,
    selectedOptionIds: string[],
    confidence?: "guess"
  ) => Promise<{ correct: boolean } | null>
  /**
   * Asks a suggested question from the reply with this id. The session sends it to the side chat,
   * so the lesson itself holds only lesson content.
   */
  onFollowUp: (messageId: string, text: string) => void
  /** The session's compactions, shown as dividers where they happened. */
  compactions: readonly TeachCompactionRecord[]
  /** The session's finished lesson updates, shown as dividers where they happened. */
  updates: readonly TeachUpdateRecord[]
  /** Each reply's section marker, in lesson order. */
  replyMarkers: readonly TeachReplyMarker[]
  /** The reply to what was last pressed on this page, which plays its arrival if it was already written. */
  arrivingId?: string
  /** Told once such a reply is on screen, just before it is painted. */
  onArrive: (reply: HTMLElement) => void
}

/** A quiet divider marking something that happened to the session itself. */
function LessonDivider({ text }: { text: string }) {
  return (
    <div className="flex items-center gap-3" role="note">
      <span aria-hidden="true" className="h-px flex-1 bg-border" />
      <span className="max-w-[85%] text-center text-[15px] text-balance text-muted-foreground">{text}</span>
      <span aria-hidden="true" className="h-px flex-1 bg-border" />
    </div>
  )
}

/** A divider marking a lesson update, with what the new files changed. */
function UpdateDivider({ update }: { update: TeachUpdateRecord }) {
  return (
    <div className="space-y-2">
      <LessonDivider text={teachUpdateDividerText(update)} />
      <p className="text-center text-base text-balance text-muted-foreground">{update.summary}</p>
    </div>
  )
}

/** The wording beside a section heading for each update label. */
const UPDATE_LABEL_TEXT: Record<TeachReplyUpdateLabel, string> = {
  updated: "Updated with new material.",
  added: "Added from new material.",
  superseded: "Earlier version. The updated one is further down.",
}

/**
 * Renders every message in order. Each tutor reply that starts a section is
 * anchored with `id="teach-section-<id>"` so the outline can scroll to it.
 */
export function TeachLesson({
  chatId,
  messages,
  outline,
  answered,
  onCitation,
  onQuizAnswer,
  onFollowUp,
  compactions,
  updates,
  replyMarkers,
  arrivingId,
  onArrive,
}: TeachLessonProps) {
  // A reply still being finished after it ran out of room says so in place;
  // its divider appears once it is done.
  const finishing = new Set(
    compactions
      .filter((compaction) => compaction.origin === "overflow" && compaction.messageId)
      .map((compaction) => compaction.messageId!)
      .filter((id) => messages.some((message) => message.id === id && message.status === "running"))
  )
  const placed = placeTeachCompactions(
    messages,
    compactions.filter(
      (compaction) => !(compaction.messageId && finishing.has(compaction.messageId))
    ),
    outline
  )
  // A lesson update shows before the first message written after it.
  const placedUpdates = new Map<string, TeachUpdateRecord[]>()
  for (const update of updates) {
    const key = messages.find((message) => message.createdAt > update.at)?.id ?? AFTER_LAST_MESSAGE
    placedUpdates.set(key, [...(placedUpdates.get(key) ?? []), update])
  }
  // A section taught again shows in its earlier reply's place; dividers stay
  // where they happened, except a compaction tied to a moved reply, which
  // moves with it so "the reply above" still means that reply.
  const arranged = arrangeTeachReplacements(messages)
  const moved = new Set<string>(
    arranged.flatMap(({ message: slot, show }) => (show && show.id !== slot.id ? [show.id] : []))
  )
  const shown = new Set<string>(arranged.flatMap(({ show }) => (show ? [show.id] : [])))
  const compactionDivider = (compaction: PlacedTeachCompaction) => (
    <LessonDivider key={`compaction-${compaction.at}`} text={teachCompactionText(compaction)} />
  )
  const dividers = (key: string) => [
    ...(placed.get(key) ?? [])
      .filter((compaction) => !(compaction.messageId && moved.has(compaction.messageId)))
      // An overflow divider talks about the reply above it; once that reply
      // has been replaced and isn't shown, the divider has nothing to describe.
      .filter(
        (compaction) =>
          !(compaction.origin === "overflow" && compaction.messageId && !shown.has(compaction.messageId))
      )
      .map(compactionDivider),
    ...(placedUpdates.get(key) ?? []).map((update) => (
      <UpdateDivider key={`update-${update.at}`} update={update} />
    )),
  ]
  /**
   * The compactions tied to a reply shown in an earlier slot: those that ran
   * before it (`auto`) or after it (the rest).
   */
  const movedDividers = (messageId: string, before: boolean) =>
    !moved.has(messageId)
      ? []
      : [...placed.values()]
          .flat()
          .filter(
            (compaction) =>
              compaction.messageId === messageId && (compaction.origin === "auto") === before
          )
          .map(compactionDivider)
  const updateLabels = teachReplyUpdateLabels(replyMarkers, updates)
  // A section taught twice keeps one anchor, so the outline scrolls to the latest version.
  const anchoredReplies = new Set(
    new Map(
      replyMarkers.map((marker) => [marker.done ? "done" : marker.sectionId, marker.id])
    ).values()
  )
  return (
    <div className="space-y-14 text-[17px] md:space-y-18 md:text-lg">
      {arranged.flatMap(({ message: slot, show: message }) => [
        ...dividers(slot.id),
        ...(message ? movedDividers(message.id, true) : []),
        !message ? null : message.role === "user" ? (
          // Moving through the lesson shows as the section that follows, not as a message.
          isNavigationMessage(message.content) ? null : (
            <LearnerMessage key={message.id} content={message.content} />
          )
        ) : (
          <TutorReply
            key={message.id}
            chatId={chatId}
            message={message}
            outline={outline}
            answered={answered?.[message.id]}
            onCitation={onCitation}
            onQuizAnswer={onQuizAnswer}
            onFollowUp={onFollowUp}
            finishingAfterOverflow={finishing.has(message.id)}
            updateLabel={updateLabels.get(message.id)}
            anchored={anchoredReplies.has(message.id)}
            arriving={message.id === arrivingId}
            onArrive={onArrive}
          />
        ),
        ...(message ? movedDividers(message.id, false) : []),
      ])}
      {dividers(AFTER_LAST_MESSAGE)}
    </div>
  )
}

/** Shows a question the learner once asked in the lesson itself; newer ones go to the side chat. */
function LearnerMessage({ content }: { content: string }) {
  return (
    <div className="flex justify-end">
      <p className="max-w-[85%] rounded-2xl rounded-br-md bg-muted px-4 py-2.5 text-base whitespace-pre-wrap break-words">
        <span className="sr-only">You asked: </span>
        {content}
      </p>
    </div>
  )
}

/** Props for one tutor reply. */
type TutorReplyProps = {
  chatId: Id<"workspaceChats">
  message: TeachMessage
  outline: TeachOutline | null
  answered: Record<string, { selectedOptionIds: string[]; correct: boolean }> | undefined
  onCitation: TeachLessonProps["onCitation"]
  onQuizAnswer: TeachLessonProps["onQuizAnswer"]
  onFollowUp: TeachLessonProps["onFollowUp"]
  /** The reply ran out of room and is being finished after a compaction. */
  finishingAfterOverflow: boolean
  /** How a lesson update affected this reply, when it did. */
  updateLabel: TeachReplyUpdateLabel | undefined
  /** This is the latest reply for its section, so the outline scrolls to it. */
  anchored: boolean
  /** It answers what was last pressed on this page. */
  arriving: boolean
  onArrive: TeachLessonProps["onArrive"]
}

/**
 * Plays a section's arrival when it was written before Next was pressed.
 *
 * @param landed Whether the reply was there, in whole or in part, when it was asked for.
 * @returns Whether it is still arriving.
 */
function useSectionArrival(
  ref: RefObject<HTMLElement | null>,
  landed: boolean,
  onArrive: TeachLessonProps["onArrive"]
): boolean {
  const [arrived, setArrived] = useState(false)
  const arriving = landed && !arrived
  useLayoutEffect(() => {
    const reply = ref.current
    if (!arriving || !reply) return
    // Behind another tab there is nothing to watch, so it is simply there on return.
    const visible = reply.getClientRects().length > 0
    if (visible) onArrive(reply)
    const stop = visible ? playSection(reply) : undefined
    const timer = window.setTimeout(() => setArrived(true), visible ? SECTION_ARRIVAL_MS : 0)
    return () => {
      window.clearTimeout(timer)
      stop?.()
    }
  }, [ref, arriving, onArrive])
  return arriving
}

/**
 * Renders one tutor reply with its section heading and read aloud control, the lesson body, and a
 * waiting state before the first words arrive. A reply that only planned the lesson shows nothing.
 * Memoised because a streaming reply re-renders several times a second.
 */
const TutorReply = memo(function TutorReply({
  chatId,
  message,
  outline,
  answered,
  onCitation,
  onQuizAnswer,
  onFollowUp,
  finishingAfterOverflow,
  updateLabel,
  anchored,
  arriving,
  onArrive,
}: TutorReplyProps) {
  const streaming = message.status === "running"
  const marker = useMemo(() => parseTeachSectionMarker(message.content), [message.content])
  const precheck = useMemo(() => isTeachPrecheck(message.content), [message.content])
  const body = useMemo(() => stripTeachMarkers(message.content), [message.content])
  const { shown, writing, landed } = useSmoothText(body, streaming, arriving ? SECTION_LANDING_MS : undefined)
  const articleRef = useRef<HTMLElement>(null)
  const landing = useSectionArrival(articleRef, landed, onArrive)
  /** Opens a source of this reply. Kept the same, so the parts already written aren't drawn again. */
  const openCitation = useCallback(
    (citation: CitationLink) => onCitation(message.id, citation),
    [onCitation, message.id]
  )
  const sectionNumber =
    marker?.kind === "section" && outline
      ? outline.sections.findIndex((section) => section.id === marker.id)
      : -1
  // Pages here only keep their place. Changing one, or asking from it, belongs in the side chat.
  const { find: findPage } = useSavedPages(chatId, useMemo(() => [message], [message]))
  const interactive = useMemo(
    () => ({
      streaming: writing,
      answeredQuizzes: answered,
      acceptsConfidence: true,
      onQuizAnswer: (block: QuizBlock, selected: string[], confidence?: "guess") =>
        onQuizAnswer(message.id, block, selected, confidence),
      // Suggestions go to the side chat, which is free while the lesson is being written.
      onFollowUp: (text: string) => onFollowUp(message.id, text),
      findPage: (block: VizBlock | VizUpdateBlock) => findPage(message.id, block),
    }),
    [writing, answered, onQuizAnswer, onFollowUp, findPage, message.id]
  )

  return (
    <article
      ref={articleRef}
      id={
        !anchored
          ? undefined
          : marker?.kind === "section"
            ? `teach-section-${marker.id}`
            : marker?.kind === "done"
              ? "teach-section-done"
              : undefined
      }
      aria-label={
        sectionNumber >= 0
          ? `Section ${sectionNumber + 1}: ${outline!.sections[sectionNumber].title}`
          : marker?.kind === "done"
            ? "Unit recap"
            : "Tutor reply"
      }
      data-message-id={message.id}
      // Tells the header's line that this has no end to reach yet.
      data-writing={streaming || writing ? "" : undefined}
      className="scroll-mt-6 empty:hidden md:scroll-mt-12"
    >
      {sectionNumber >= 0 ? (
        <ReplyHeading
          title={outline!.sections[sectionNumber].title}
          note={[
            message.redoStyle ? `${TEACH_REDO_STYLES[message.redoStyle].eyebrow}.` : "",
            updateLabel ? UPDATE_LABEL_TEXT[updateLabel] : "",
          ]
            .filter(Boolean)
            .join(" ")}
          spoken={body.trim() && `${outline!.sections[sectionNumber].title}\n\n${body}`}
          streaming={streaming}
        />
      ) : precheck ? (
        <ReplyHeading
          title="Quick check"
          note="Answer what you can. Sections you already know will be shorter."
          streaming={streaming}
        />
      ) : marker?.kind === "done" ? (
        <ReplyHeading title="Recap" spoken={body.trim()} streaming={streaming} />
      ) : null}
      {message.continuedWith ? (
        <ContinuedWithNote providerId={message.continuedWith.providerId} />
      ) : null}
      <TurnNotices notices={message.notices} context="teach" />
      {body.trim() ? (
        <InteractiveBlocksProvider value={interactive}>
          <Markdown
            text={shown}
            citations={message.citations}
            citationsSpanFiles={message.citationsSpanFiles}
            streaming={writing}
            wide
            arriving={landing}
            onCitation={openCitation}
          />
        </InteractiveBlocksProvider>
      ) : streaming ? (
        <p role="status" className="flex items-center gap-2 text-base text-muted-foreground">
          <span aria-hidden="true" className="size-2 rounded-full bg-brand motion-safe:animate-pulse" />
          Reading your material…
          <ElapsedTime since={message.createdAt} />
        </p>
      ) : null}
      {finishingAfterOverflow ? (
        <p role="status" className="mt-4 flex items-center gap-2 text-base text-muted-foreground">
          <LoadingIcon aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />
          The session ran out of room. Blitz compacted it and is finishing this reply.
        </p>
      ) : null}
      {message.status === "failed" && !streaming ? (
        <p className="mt-3 text-base text-muted-foreground">
          {body.trim() ? "This reply stopped early." : "Stopped before anything was written."}
        </p>
      ) : null}
    </article>
  )
})

/** A reply's heading, with its read aloud control and any quiet note about it. */
function ReplyHeading({
  title,
  note,
  spoken,
  streaming,
}: {
  title: string
  note?: string
  /** The text to read aloud; the control waits until there is some. */
  spoken?: string
  streaming: boolean
}) {
  return (
    <header className="mb-4 md:mb-5">
      <div className="flex items-start gap-2">
        <h2 className="min-w-0 flex-1 font-heading text-[26px] leading-[1.18] font-semibold tracking-[-0.022em] text-balance break-words md:text-[32px]">
          {title}
        </h2>
        {spoken ? (
          <div className="-mt-1.5 -mr-2.5 shrink-0 md:-mt-0.5">
            <ReadAloudButton compact text={spoken} streaming={streaming} />
          </div>
        ) : null}
      </div>
      {note ? <p className="mt-1.5 text-[15px] text-pretty text-muted-foreground md:text-base">{note}</p> : null}
    </header>
  )
}
