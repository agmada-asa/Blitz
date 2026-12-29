"use client"

/**
 * The interactive pages of a chat: what `use-saved-pages` keeps, and what the chat does with it. A page
 * the learner has used goes with their next message, so the tutor knows where they are and can change
 * it. A page can suggest a question to send or somewhere in Blitz to go, and is given the learner's
 * progress when it asks for it.
 */

import { useQuery } from "convex/react"
import { useCallback, useMemo, useState } from "react"

import type { SavedChat, SavedChatAttachment } from "@/components/chat/chat-context"
import type { DraftAttachment } from "@/components/chat/composer-attachments"
import { newerState, useSavedPages } from "@/components/chat/use-saved-pages"
import type { VizPageUse } from "@/components/ui/interactive-blocks"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useMinuteClock } from "@/hooks/use-minute-clock"
import type { VizBlock, VizUpdateBlock } from "@/lib/interactive-blocks"
import {
  branchedVizVersions,
  VIZ_ATTACHMENT_PREFIX,
  vizPageAttachment,
  vizPageName,
  vizPages,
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

/** What a saved message said went wrong in a page. */
type PageError = SavedChatAttachment["pageError"]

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
  const { pages, saved, reports, latestReports, find, flush } = useSavedPages(chatId, messages)
  /** How each page stood when it was taken off the next message; using it again puts it back. */
  const [dismissed, setDismissed] = useState<ReadonlyMap<string, string>>(new Map())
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

  /** Works out how each page stands, and when the learner last used it. */
  const standing = (now: typeof reports, key: string) => {
    const report = now.get(key)
    const kept = saved.get(key)
    const known = newerState(report, kept)
    return {
      known,
      /** By the server's clock, like messages. What it hasn't dated yet is later than all of them. */
      usedAt:
        report && !report.used ? (kept?.updatedAt ?? 0) : known ? (known.updatedAt ?? Infinity) : 0,
      mark: JSON.stringify([known?.version, known?.state]),
    }
  }

  /**
   * Describes the pages used since the last message, for the next one.
   *
   * @param now - The latest reports; the screen's own can be a moment behind.
   * @param options.asking - A page whose question this message is, which goes along whether or not it
   *   was used.
   * @param options.before - A message being written again, which can only know of the pages before it.
   * @param options.failed - What that message said went wrong in a page, which it still says.
   */
  const attachments = (
    now: typeof reports,
    { asking, before, failed }: { asking?: AskingPage; before?: string; failed?: PageError } = {}
  ): DraftAttachment[] => {
    const end = before ? messages.findIndex(({ id }) => id === before) : messages.length
    const earlier = messages.slice(0, Math.max(0, end))
    // The last message told the tutor about every page used before it.
    const lastSentAt = earlier.findLast(({ role }) => role === "user")?.createdAt ?? 0
    // Replies the edit does away with may have changed a page, which goes back to how it was before.
    const pagesThen = before ? vizPages(earlier) : pages
    const versionThen = branchedVizVersions(pages, pagesThen)
    return [...pagesThen.values()].flatMap((page) => {
      const { known: latest, usedAt, mark } = standing(now, page.key)
      let known = latest
      if (before) {
        // What a page has only drawn has those changes in it; what is saved doesn't.
        known = now.get(page.key)?.used ? latest : saved.get(page.key)
        const version = known && versionThen(page.key, known.version)
        if (!known || !version) return []
        known = { ...known, version }
      }
      const isAsking = asking?.key === page.key
      if (!isAsking && (usedAt <= lastSentAt || dismissed.get(page.key) === mark)) return []
      const error = failed?.page === vizPageName(page) ? failed.error : undefined
      return [
        vizPageAttachment(page, {
          state: vizPageState(page, known),
          note: known?.version === page.version ? known.note : undefined,
          error: isAsking ? asking?.error : error,
        }),
      ]
    })
  }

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

  /**
   * Finds the page a block in one reply draws. It changes only when what it finds
   * can, so a reply holding it isn't redrawn by anything else.
   *
   * @param onAsk - Sends a page's question, when the chat is free to take one.
   */
  const findPage = useCallback(
    (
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
    [find, projectId, study, hrefFor]
  )

  return {
    find: findPage,

    /** The pages that will go with the next message, for the composer to show. */
    attachments: attachments(reports),

    /**
     * Saves the pages and describes them for a message being sent now.
     *
     * @param options.asking - The page whose question it is.
     * @param options.before - The message it replaces, when one is being edited.
     * @param options.failed - What that message said went wrong in a page.
     */
    takeAttachments: (
      options: { asking?: AskingPage; before?: string; failed?: PageError } = {}
    ): DraftAttachment[] => {
      const taken = attachments(latestReports(), options)
      void flush()
      return taken
    },

    /** Saves what the learner has just done, for a copy of the chat or an edit about to be made. */
    flush,

    /** Takes a page off the next message, until the learner uses it again. */
    dismiss: (attachmentId: string): void => {
      const page = [...pages.values()].find(
        ({ key }) => attachmentId === `${VIZ_ATTACHMENT_PREFIX}${key}`
      )
      if (!page) return
      const { mark } = standing(latestReports(), page.key)
      setDismissed((current) => new Map(current).set(page.key, mark))
    },
  }
}
