"use client"

/**
 * Keeps the interactive pages in a chat's or lesson's replies: which reply each one lives in, and where
 * the learner has got to in it. State is saved as it changes, so a page opens as it was
 * left, here or on another device.
 *
 * `use-chat-pages` adds what only a chat has: telling the tutor, and the buttons a page suggests.
 */

import { useMutation, useQuery } from "convex/react"
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"

import type { VizPageUse } from "@/components/ui/interactive-blocks"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useKeptWhileSame } from "@/hooks/use-kept-while-same"
import type { VizBlock, VizUpdateBlock } from "@/lib/interactive-blocks"
import {
  findVizPage,
  readVizState,
  vizBlocksIn,
  vizPages,
  vizPageState,
  type SavedVizState,
  type VizMessage,
  type VizReplyBlock,
  type VizState,
} from "@/lib/viz-pages"

/** Shortest time between saves, so a slider being dragged isn't saved at every step. */
const SAVE_INTERVAL_MS = 800

/** Where the learner is in a page. It has no time until the server has saved it and said when. */
export type PageState = Omit<SavedVizState, "updatedAt"> & { updatedAt?: number }

/** The latest a page here has reported. */
export type PageReport = PageState & {
  /** Whether the learner has done anything in it since it opened. */
  used: boolean
  /** Whether it is waiting to be sent to the server. */
  unsaved: boolean
}

/** What the pages of a chat have reported, by page. */
type Reports = ReadonlyMap<string, PageReport>

/**
 * Picks where the learner is in a page: what it last reported here, or what is saved if that is newer.
 * Only the server's times are compared, since another device's clock can be wrong.
 */
export function newerState(
  report: PageReport | undefined,
  saved: SavedVizState | undefined
): PageState | undefined {
  if (!report || !saved) return report ?? saved
  // A page that has only drawn itself reports what it opened with, which is no newer.
  if (!report.used) return saved.version >= report.version ? saved : report
  return report.updatedAt !== undefined && saved.updatedAt > report.updatedAt ? saved : report
}

/**
 * Holds what pages report. A slider reports at every step, so the screen is only told when `show` is
 * called, while `now` is always up to date.
 */
function createReports() {
  let now: Reports = new Map()
  let shown = now
  const listeners = new Set<() => void>()
  return {
    now: (): Reports => now,
    shown: (): Reports => shown,
    set: (key: string, report: PageReport): void => {
      now = new Map(now).set(key, report)
    },
    clear: (): void => {
      now = new Map()
    },
    /**
     * Forgets saved reports of pages the chat no longer has as they were reported.
     * @returns Whether there were any.
     */
    dropOutdated: (pages: ReadonlyMap<string, { version: number }>): boolean => {
      const current = [...now].filter(
        ([key, { version, unsaved }]) => unsaved || version <= (pages.get(key)?.version ?? 0)
      )
      if (current.length === now.size) return false
      now = new Map(current)
      return true
    },
    show: (): void => {
      shown = now
      for (const listener of listeners) listener()
    },
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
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
    () => new Map<string, { source: string; blocks: VizReplyBlock[] }>()
  )
  const found = useMemo(
    () => [
      ...vizPages(messages, ({ id, content, status }) => {
        const source = `${status}:${content}`
        const known = parsed.get(id)
        if (known?.source === source) return known.blocks
        const blocks = vizBlocksIn(content, status === "completed")
        parsed.set(id, { source, blocks })
        return blocks
      }),
    ],
    [messages, parsed]
  )
  // Messages change with every write of a reply, but the pages seldom do. Keeping them
  // as they were keeps `find` as it was, so finished replies with a page aren't redrawn.
  const kept = useKeptWhileSame(found)
  const pages = useMemo(() => new Map(kept), [kept])

  const rows = useQuery(api.vizStates.list, chatId && pages.size ? { chatId } : "skip")
  const save = useMutation(api.vizStates.save)
  const [store] = useState(createReports)
  const reports = useSyncExternalStore(store.subscribe, store.shown, store.shown)
  const timerRef = useRef<number | undefined>(undefined)
  const savedAtRef = useRef(0)
  /** Settles once every save sent so far has. */
  const savingRef = useRef<Promise<unknown>>(Promise.resolve())

  // Editing a message takes away the replies after it, and what they did to a page. The server puts the
  // saved state back to match, so what was reported about the later version mustn't outlast it here.
  useEffect(() => {
    if (store.dropOutdated(pages)) store.show()
  }, [pages, store])

  /**
   * Saves everything waiting to be.
   * @returns Once everything sent so far has been saved, or couldn't be.
   */
  const flush = useCallback((): Promise<unknown> => {
    window.clearTimeout(timerRef.current)
    savedAtRef.current = Date.now()
    const waiting = chatId ? [...store.now()].filter(([, report]) => report.unsaved) : []
    if (!chatId || !waiting.length) return savingRef.current
    const saves = waiting.map(([key, report]) => {
      const sent: PageReport = { ...report, unsaved: false }
      store.set(key, sent)
      /** Notes how the save went, unless the page has changed again since. */
      const settle = (result: Partial<PageReport>): void => {
        if (store.now().get(key) !== sent) return
        store.set(key, { ...sent, ...result })
        store.show()
      }
      const { version, state, note } = report
      return save({
        chatId,
        key,
        version,
        state: JSON.stringify(state),
        ...(note ? { note } : {}),
      }).then(
        // Nothing saved means there is a newer version somewhere, which any time is later than.
        (updatedAt) => settle({ updatedAt: updatedAt ?? 0 }),
        // Kept here meanwhile, and sent again with the next change.
        () => settle({ unsaved: true })
      )
    })
    savingRef.current = Promise.all([savingRef.current, ...saves])
    store.show()
    return savingRef.current
  }, [chatId, save, store])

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
      store.clear()
      store.show()
    }
  }, [flush, store])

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
      // A page that has just moved opens from this, so it can't be behind what the learner last did.
      const known = newerState(store.now().get(page.key), saved.get(page.key))
      const state = vizPageState(page, known)
      return {
        page,
        current,
        ready: !chatId || rows !== undefined,
        state,
        // The status goes with the state it was saved with, which a reply may have changed since.
        note: known && known.version === page.version ? known.note : undefined,
        onSave: ({ state: next, note, used }: { state: VizState; note?: string; used: boolean }) => {
          const before = store.now().get(page.key)
          // A reply can change the page before the last thing done in it is saved. The page then opens
          // with that in it, so it is saved from here.
          const carriesOn =
            before?.version === page.version ||
            (before !== undefined && before.updatedAt === undefined && before.version >= page.writtenAt)
          const inUse = used || (carriesOn && before.used)
          store.set(page.key, {
            key: page.key,
            version: page.version,
            state: next,
            ...(note ? { note } : {}),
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
    // `reports` isn't read here, but a change to it is when the screen should ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pages, reports, saved, chatId, rows, flush, store]
  )

  return {
    pages,
    saved,
    /** What pages have reported, as last shown. */
    reports,
    /** What pages have reported up to now. */
    latestReports: store.now,
    find,
    flush,
  }
}
