"use client"

/**
 * The interactive pages of a chat: what `use-saved-pages` keeps, and what the chat does with it. A page
 * the learner has used goes with their next message, so the tutor knows where they are and can change
 * it. A page can suggest a question to send or somewhere in Blitz to go, and is given the learner's
 * progress when it asks for it.
 */

import { useQuery } from "convex/react"
import { useCallback, useMemo, useState } from "react"

import type { SavedChat } from "@/components/chat/chat-context"
import type { DraftAttachment } from "@/components/chat/composer-attachments"
import { newerState, useSavedPages } from "@/components/chat/use-saved-pages"
import type { VizPageUse } from "@/components/ui/interactive-blocks"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useMinuteClock } from "@/hooks/use-minute-clock"
import type { VizBlock, VizUpdateBlock } from "@/lib/interactive-blocks"
import {
  VIZ_ATTACHMENT_PREFIX,
  vizPageAttachment,
  vizPageState,
  vizStudy,
  vizUsesStudy,
  type VizOffer,
} from "@/lib/viz-pages"

/** Messages of a chat that hasn't loaded, kept the same so nothing is worked out again. */
const NO_MESSAGES: SavedChat["messages"] = []

/** A chat's interactive pages. */
export type ChatPages = ReturnType<typeof useChatPages>

/** A page whose question is being sent, and what went wrong in it if that's what it is about. */
export type AskingPage = { key: string; error?: string }

/** How far through its lesson a unit is, in words a page can show. */
function lessonProgress(
  teach: { completed: boolean; sectionIndex: number; sectionCount: number } | null
): string {
  if (!teach?.sectionCount) return "not started"
  if (teach.completed) return "finished"
  return `on section ${teach.sectionIndex + 1} of ${teach.sectionCount}`
}

/**
 * Reads the learner's progress in a module, for the pages that ask for it.
 * @param projectId - The chat's module, or nothing when no page needs it.
 * @returns The progress, undefined while it loads or when there is none, and the units by title.
 */
function useStudy(projectId: Id<"projects"> | undefined) {
  const now = useMinuteClock()
  const project = useQuery(api.projects.getProject, projectId ? { projectId } : "skip")
  const practice = useQuery(api.practice.overview, projectId ? { projectId, now } : "skip")
  const list = useQuery(api.units.listForProject, projectId ? { projectId } : "skip")
  return useMemo(
    () => ({
      study:
        project && practice && list
          ? vizStudy(
              project.title,
              practice,
              list.units.map(({ title, teach }) => ({ title, lesson: lessonProgress(teach) }))
            )
          : undefined,
      units: new Map(list?.units.map(({ id, title }) => [title.toLowerCase(), id])),
    }),
    [project, practice, list]
  )
}

/**
 * Follows a chat's interactive pages.
 *
 * @param options.projectId - The module the chat belongs to, whose progress its pages can use.
 * @param options.embedded - Whether the chat sits beside something being studied, which a page's links
 *   would take the learner away from.
 */
export function useChatPages({
  chat,
  chatId,
  projectId,
  embedded,
}: {
  chat: SavedChat | null | undefined
  chatId: Id<"workspaceChats"> | undefined
  projectId: Id<"projects"> | undefined
  embedded: boolean
}) {
  const messages = chat?.messages ?? NO_MESSAGES
  const { pages, saved, reports, reportsRef, find, flush } = useSavedPages(chatId, messages)
  /** When each page was taken off the next message; using it again puts it back. */
  const [dismissed, setDismissed] = useState<ReadonlyMap<string, number>>(new Map())
  const usesStudy = useMemo(
    () => [...pages.values()].some(({ html }) => vizUsesStudy(html)),
    [pages]
  )
  // Offers name units, so a page that opens one needs them as much as one that shows progress.
  const opensLesson = useMemo(
    () => [...pages.values()].some(({ html }) => /\bopen\b[^\n]{0,20}lesson/.test(html)),
    [pages]
  )
  const { study, units } = useStudy(usesStudy || opensLesson ? projectId : undefined)

  /** When the learner last sent something, which told the tutor about every page used before it. */
  const lastSentAt = messages.findLast(({ role }) => role === "user")?.createdAt ?? 0

  /**
   * Describes the pages used since the last message, for the next one.
   *
   * @param now - The latest reports; the screen's own can be a moment behind.
   * @param asking - A page whose question this message is, which goes along whether or not it was used.
   */
  const attachments = (now: typeof reports, asking?: AskingPage): DraftAttachment[] =>
    [...pages.values()].flatMap((page) => {
      const report = now.get(page.key)
      const known = newerState(report, saved.get(page.key))
      const usedAt = report && !report.used ? saved.get(page.key)?.updatedAt : known?.updatedAt
      const isAsking = asking?.key === page.key
      const unsent =
        usedAt !== undefined &&
        usedAt > lastSentAt &&
        usedAt > (dismissed.get(page.key) ?? 0)
      if (!isAsking && !unsent) return []
      return [
        vizPageAttachment(page, {
          state: vizPageState(page, known),
          note: known?.version === page.version ? known.note : undefined,
          error: isAsking ? asking?.error : undefined,
        }),
      ]
    })

  /** Finds the address an offer opens. */
  const hrefFor = useCallback(
    (offer: VizOffer): string | undefined => {
      if (embedded || offer.kind !== "open") return undefined
      if (offer.place === "review") return "/review"
      if (!projectId) return undefined
      const base = `/projects/${projectId}`
      if (offer.place === "drill") return `${base}/practice/drill`
      if (offer.place === "practice") return `${base}/practice`
      if (offer.place !== "lesson") return undefined
      const unitId = units.get(offer.unit.toLowerCase())
      return unitId && `${base}/learn/${unitId}`
    },
    [embedded, projectId, units]
  )

  return {
    /**
     * Finds the page a block in one reply draws.
     *
     * @param onAsk - Sends a page's question, when the chat is free to take one.
     */
    find: (
      messageId: string,
      block: VizBlock | VizUpdateBlock,
      onAsk?: (text: string, asking: AskingPage) => void
    ): VizPageUse | undefined => {
      const use = find(messageId, block)
      if (!use) return undefined
      return {
        ...use,
        // Without a module there is no progress to wait for.
        ready: use.ready && (!projectId || !vizUsesStudy(use.page.html) || study !== undefined),
        study: vizUsesStudy(use.page.html) ? study : undefined,
        hrefFor,
        ...(onAsk
          ? {
              onAsk: (text: string, error?: string) =>
                onAsk(text, { key: use.page.key, ...(error ? { error } : {}) }),
            }
          : {}),
      }
    },

    /** The pages that will go with the next message, for the composer to show. */
    attachments: attachments(reports),

    /** Saves the pages and describes them for a message being sent now. */
    takeAttachments: (asking?: AskingPage): DraftAttachment[] => {
      const taken = attachments(reportsRef.current, asking)
      flush()
      return taken
    },

    /** Takes a page off the next message, until the learner uses it again. */
    dismiss: (attachmentId: string): void => {
      const page = [...pages.values()].find(
        ({ key }) => attachmentId === `${VIZ_ATTACHMENT_PREFIX}${key}`
      )
      if (page) setDismissed((current) => new Map(current).set(page.key, Date.now()))
    },
  }
}
