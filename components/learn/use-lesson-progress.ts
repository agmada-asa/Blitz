/**
 * Works out where the learner is in a lesson: its outline and plan, the
 * sections taught so far, and the one that comes next.
 */

import type { FunctionReturnType } from "convex/server"
import { useMemo } from "react"

import type { api } from "@/convex/_generated/api"
import {
  parseTeachOutline,
  parseTeachPlan,
  parseTeachSectionMarker,
  TEACH_QUICK_REPLIES,
  type TeachOutline,
  type TeachSectionPlan,
} from "@/lib/teach"
import {
  followTeachReplies,
  nextTeachTarget,
  receivedTeachTarget,
  replacesCountedReply,
  type TeachReplyMarker,
} from "@/lib/teach-updates"

/** Unit data returned by `units.get`. */
export type LoadedUnit = NonNullable<FunctionReturnType<typeof api.units.get>>

/** A session's saved chat. */
export type LessonChat = NonNullable<FunctionReturnType<typeof api.workspaceChats.get>>

/**
 * Follows a lesson's progress through its messages.
 *
 * @param unit - The unit, with the progress saved on it.
 * @param messages - The session's messages, oldest first.
 * @param lastUpdateAt - When the lesson was last updated from new files; 0 if it never was.
 */
export function useLessonProgress(
  unit: LoadedUnit,
  messages: LessonChat["messages"],
  lastUpdateAt: number
) {
  // The saved outline wins; until the first reply finishes, read it live.
  const outline: TeachOutline | null = useMemo(() => {
    if (unit.outline) return unit.outline
    const first = messages.find((message) => message.role === "assistant")
    return first ? (parseTeachOutline(first.content) ?? null) : null
  }, [unit.outline, messages])

  // Each reply's section marker, read once for everything below.
  const replyMarkers: TeachReplyMarker[] = useMemo(() => {
    const counted = messages.map((message) => ({
      id: message.id,
      status: message.status,
      createdAt: message.createdAt,
      content: message.content,
      replacesMessageId: message.replacesMessageId,
      redoSectionId: message.redoSectionId,
    }))
    return messages.flatMap((message, index) => {
      if (message.role !== "assistant") return []
      const marker = parseTeachSectionMarker(message.content)
      if (!marker) return []
      // A redo that taught another section than the one asked for counts for
      // nothing, as the server records it.
      if (
        message.redoSectionId &&
        !(marker.kind === "section" && marker.id === message.redoSectionId)
      )
        return []
      // A section taught again in place counts as taught without moving the
      // learner, as the server records it, when its slot already moved them
      // (see `replacesCountedReply`). A redo that stopped isn't recorded on
      // the server until it is resumed and finishes, so it doesn't move the
      // learner here either.
      const stoppedRedo =
        Boolean(message.replacesMessageId) &&
        message.status !== "completed" &&
        message.status !== "running"
      const inPlace =
        stoppedRedo || replacesCountedReply(counted[index], counted) ? { inPlace: true } : {}
      return [
        marker.kind === "done"
          ? { id: message.id, createdAt: message.createdAt, done: true, ...inPlace }
          : { id: message.id, createdAt: message.createdAt, sectionId: marker.id, ...inPlace },
      ]
    })
  }, [messages])

  // The latest section marker is the current section; every marker seen is a
  // taught section. Reading them from messages keeps progress live while a
  // reply streams; the saved values cover anything not loaded. Markers older
  // than the latest lesson update no longer move the learner.
  const savedPending = unit.teach?.update?.pendingSections
  const { sectionIndex, taughtSectionIds, pendingSections } = useMemo(() => {
    if (!outline)
      return {
        sectionIndex: 0,
        taughtSectionIds: new Set(unit.teach?.taughtSectionIds ?? []),
        pendingSections: [],
      }
    const followed = followTeachReplies(
      {
        sectionIndex: Math.max(0, unit.teach?.sectionIndex ?? 0),
        taughtSectionIds: unit.teach?.taughtSectionIds ?? [],
        pending: savedPending ?? [],
        lastUpdateAt,
        sections: outline.sections,
      },
      replyMarkers
    )
    return {
      sectionIndex: followed.sectionIndex,
      taughtSectionIds: followed.taughtSectionIds,
      pendingSections: followed.pending,
    }
  }, [outline, replyMarkers, lastUpdateAt, savedPending, unit.teach?.sectionIndex, unit.teach?.taughtSectionIds])

  // The saved plan wins; until the planning reply finishes, read it live.
  const plan: TeachSectionPlan | null = useMemo(() => {
    if (unit.plan) return unit.plan
    if (!outline) return null
    for (const message of messages) {
      if (message.role !== "assistant") continue
      const found = parseTeachPlan(message.content, outline)
      if (found) return found
    }
    return null
  }, [unit.plan, outline, messages])

  // The section the Next button teaches, decided as the server decides it.
  const target = outline
    ? nextTeachTarget({ outline, plan, taughtSectionIds, pending: pendingSections, sectionIndex })
    : null
  // A section that came in a `.blitz` file needs no agent, so a failed reply
  // doesn't hold it up. Judged from the saved progress alone, as the server
  // does: a reply that stopped part way has shown its section but not taught it.
  const receivedNextId =
    outline &&
    receivedTeachTarget(
      TEACH_QUICK_REPLIES.next,
      {
        outline,
        plan,
        taughtSectionIds: new Set(unit.teach?.taughtSectionIds),
        pending: savedPending ?? [],
        sectionIndex: Math.max(0, unit.teach?.sectionIndex ?? 0),
      },
      new Set(unit.teach?.received?.sectionIds),
      false
    )

  return {
    outline,
    plan,
    /** The section each reply taught, oldest first. */
    replyMarkers,
    sectionIndex,
    taughtSectionIds,
    /** Sections an update added or changed, waiting to be taught. */
    pendingSections,
    /** Whether every section has been taught. */
    complete: Boolean(outline) && sectionIndex >= (outline?.sections.length ?? 0),
    /** Title of the section that comes next; null for the recap. */
    nextTitle: target?.kind === "section" ? target.section.title : null,
    /** Title of the next section when it came already written in a `.blitz` file. */
    receivedNext: outline?.sections.find(({ id }) => id === receivedNextId)?.title,
  }
}
