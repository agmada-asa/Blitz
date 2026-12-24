"use client"

/**
 * Keeps the interactive pages in a chat's or lesson's replies: which reply each one lives in, and where
 * the learner has got to in it. State is saved as it changes, so a page opens as it was
 * left, here or on another device.
 *
 * `use-chat-pages` adds what only a chat has: telling the tutor, and the buttons a page suggests.
 */

import { useMutation, useQuery } from "convex/react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import type { VizPageUse } from "@/components/ui/interactive-blocks"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { VizBlock, VizUpdateBlock } from "@/lib/interactive-blocks"
import {
  findVizPage,
  readVizState,
  vizBlocksIn,
  vizPages,
  vizPageState,
  type SavedVizState,
  type VizMessage,
  type VizState,
} from "@/lib/viz-pages"

/** Shortest time between saves, so a slider being dragged isn't saved at every step. */
const SAVE_INTERVAL_MS = 800

/** The latest a page here has reported, which may not be saved yet. */
export type PageReport = SavedVizState & {
  /** Whether the learner has done anything in it since it opened. */
  used: boolean
  /** Whether it is waiting to be saved. */
  unsaved: boolean
}

/** Picks where the learner is in a page: what it last reported here, or what is saved if that is newer. */
export function newerState(
  report: PageReport | undefined,
  saved: SavedVizState | undefined
): SavedVizState | undefined {
  if (!report || !saved) return report ?? saved
  if (report.unsaved) return report
  // A page that has only drawn itself reports what it opened with, which is no newer.
  if (!report.used) return saved.version >= report.version ? saved : report
  return saved.updatedAt > report.updatedAt ? saved : report
}

/** What `useSavedPages` returns. */
export type SavedPages = ReturnType<typeof useSavedPages>

/**
 * Follows the pages in some replies.
 *
 * @param chatId - Chat or lesson the replies belong to; nothing is kept without one.
 * @param messages - Its messages, oldest first.
 */
export function useSavedPages(
  chatId: Id<"workspaceChats"> | undefined,
  messages: readonly VizMessage[]
) {
  // Each reply is parsed again only when its text changes, which only the one being written does.
  const [parsed] = useState(
    () => new Map<string, { source: string; blocks: Array<VizBlock | VizUpdateBlock> }>()
  )
  const pages = useMemo(
    () =>
      vizPages(messages, ({ id, content, status }) => {
        const source = `${status}:${content}`
        const known = parsed.get(id)
        if (known?.source === source) return known.blocks
        const blocks = vizBlocksIn(content, status === "completed")
        parsed.set(id, { source, blocks })
        return blocks
      }),
    [messages, parsed]
  )

  const rows = useQuery(api.vizStates.list, chatId && pages.size ? { chatId } : "skip")
  const save = useMutation(api.vizStates.save)
  /** What pages have reported. A slider reports as it moves, so the screen catches up as it is saved. */
  const reportsRef = useRef<ReadonlyMap<string, PageReport>>(new Map())
  const [reports, setReports] = useState<ReadonlyMap<string, PageReport>>(new Map())
  const timerRef = useRef<number | undefined>(undefined)
  const savedAtRef = useRef(0)

  /** Saves everything waiting to be. */
  const flush = useCallback((): void => {
    window.clearTimeout(timerRef.current)
    savedAtRef.current = Date.now()
    if (!chatId) return
    const waiting = [...reportsRef.current].filter(([, report]) => report.unsaved)
    if (!waiting.length) return
    reportsRef.current = new Map(
      [...reportsRef.current].map(([key, report]) => [key, { ...report, unsaved: false }])
    )
    setReports(reportsRef.current)
    for (const [key, { version, state, note }] of waiting)
      void save({ chatId, key, version, state: JSON.stringify(state), ...(note ? { note } : {}) }).catch(
        () => {
          // Kept here meanwhile, and sent again with the next change.
          const report = reportsRef.current.get(key)
          if (report)
            reportsRef.current = new Map(reportsRef.current).set(key, { ...report, unsaved: true })
        }
      )
  }, [chatId, save])

  // Leaving the chat, closing the tab or putting the phone away mustn't lose the last thing done.
  useEffect(() => {
    /** Saves as the page goes out of sight. */
    const onHidden = (): void => {
      if (document.visibilityState === "hidden") flush()
    }
    window.addEventListener("pagehide", flush)
    document.addEventListener("visibilitychange", onHidden)
    return () => {
      window.removeEventListener("pagehide", flush)
      document.removeEventListener("visibilitychange", onHidden)
      flush()
      // Another chat's pages can have the same ids.
      reportsRef.current = new Map()
      setReports(reportsRef.current)
    }
  }, [flush])

  /** The states saved for this chat, by page. */
  const saved = useMemo(
    () =>
      new Map(
        (rows ?? []).flatMap(({ key, version, state, note, updatedAt }): [string, SavedVizState][] => {
          const values = readVizState(state)
          return values
            ? [[key, { key, version, state: values, ...(note ? { note } : {}), updatedAt }]]
            : []
        })
      ),
    [rows]
  )

  /** Finds the page a block in one reply draws, for `InteractiveBlocksProvider`. */
  const find = useCallback(
    (messageId: string, block: VizBlock | VizUpdateBlock): VizPageUse | undefined => {
      const found = findVizPage(pages, messageId, block)
      if (!found) return undefined
      const { page, current } = found
      const known = newerState(reports.get(page.key), saved.get(page.key))
      const state = vizPageState(page, known)
      return {
        page,
        current,
        ready: !chatId || rows !== undefined,
        state,
        // The status goes with the state it was saved with, which a reply may have changed since.
        note: known && known.version === page.version ? known.note : undefined,
        onSave: ({ state: next, note, used }: { state: VizState; note?: string; used: boolean }) => {
          const before = reportsRef.current.get(page.key)
          const inUse = used || (before?.version === page.version && before.used)
          reportsRef.current = new Map(reportsRef.current).set(page.key, {
            key: page.key,
            version: page.version,
            state: next,
            ...(note ? { note } : {}),
            updatedAt: Date.now(),
            used: inUse,
            unsaved: inUse,
          })
          if (!inUse) return
          window.clearTimeout(timerRef.current)
          // The first change is saved at once: a tab being closed may not get another chance.
          timerRef.current = window.setTimeout(
            flush,
            Math.max(0, savedAtRef.current + SAVE_INTERVAL_MS - Date.now())
          )
        },
      }
    },
    [pages, reports, saved, chatId, rows, flush]
  )

  return { pages, saved, reports, reportsRef, find, flush }
}
