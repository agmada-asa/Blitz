"use client"

/**
 * Opens search from anywhere in Blitz, with ⌘K (Ctrl+K on Windows and Linux)
 * or from a button, and lets the page underneath take part: a lesson or chat
 * says how to find words in it, which ⌘F then does, and a lesson takes what is
 * asked from search into its own side chat.
 */

import { usePathname, useRouter } from "next/navigation"
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"

import { useBackgroundNotice } from "@/components/background-notices"
import { SearchBoundary } from "@/components/search/search-boundary"
import { holdAsk, type PendingAsk } from "@/lib/client/pending-ask"
import type { SearchAsk } from "@/lib/search-ask"

/**
 * Fetches the search box's code, which comes apart from the page since most
 * visits don't open it. Browsers keep it, so asking twice costs nothing.
 */
const loadDialog = () => import("@/components/search/search-dialog").then((module) => module.SearchDialog)

/** A part of the page whose words can be found. */
export type PageFinder = {
  /** Whether the keyboard is in it, which picks it over the page's own. */
  hasFocus: () => boolean
  /** Whether it is what the page is about, rather than a chat beside it. */
  main: boolean
  /** Opens its find bar, or returns to it when it is open. */
  open: () => void
}

/** A part of the page that takes what is asked from search. */
export type PageAsk = { projectId: string; ask: (ask: SearchAsk) => void }

/** What the rest of Blitz can do with search. */
type SearchControls = {
  /** Opens search, with some words already in it when given. */
  open: (text?: string) => void
  /** Offers the page's words to ⌘F. Returns how to stop. */
  registerFinder: (finder: PageFinder) => () => void
  /** Takes what is asked from search. Returns how to stop. */
  registerAsk: (handler: PageAsk) => () => void
}

/** Does nothing, for parts drawn outside the app's layout, as in tests. */
const nothing = (): (() => void) => () => undefined

const SearchContext = createContext<SearchControls>({ open: nothing, registerFinder: nothing, registerAsk: nothing })

/** Gives a component the ways to use search. They keep their identity between renders. */
export function useSearchControls(): SearchControls {
  return useContext(SearchContext)
}

/** Whether this computer's shortcuts use ⌘ rather than Ctrl. */
export function usesCommandKey(): boolean {
  return typeof navigator !== "undefined" && /(Mac|iPhone|iPod|iPad)/i.test(navigator.platform || navigator.userAgent)
}

/** Whether a dialog is open that search would cover. */
function dialogOpen(): boolean {
  return document.querySelector('[data-slot="dialog-content"][data-state="open"]') !== null
}

/** Holds search's state, listens for its shortcuts, and draws it over the page. */
export function SearchProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const finders = useRef(new Set<PageFinder>())
  const askers = useRef(new Set<PageAsk>())
  /** What search was opened with, and on which page: going to another, or back, closes it. */
  const [opened, setOpened] = useState<{ text: string; pathname: string } | null>(null)
  /** Counts openings, so each starts afresh. */
  const [count, setCount] = useState(0)
  /** The search box once its code has arrived, and whether it has been opened. It stays, so closing can be seen. */
  const [SearchDialog, setSearchDialog] = useState<Awaited<ReturnType<typeof loadDialog>> | null>(null)
  const [everOpened, setEverOpened] = useState(false)
  const notify = useBackgroundNotice()
  const isOpen = opened !== null && opened.pathname === pathname
  // Forgotten once the page has changed, so coming back to it doesn't open search again.
  if (opened && !isOpen) setOpened(null)

  /** Closes search and says so, when its code can't be fetched or it breaks. */
  const giveUp = useCallback(() => {
    setOpened(null)
    notify("Search couldn’t open. Reload the page to try again.", undefined, "Reload", "search", () =>
      window.location.reload()
    )
  }, [notify])

  const open = useCallback(
    (text = "") => {
      setEverOpened(true)
      setCount((now) => now + 1)
      setOpened({ text, pathname })
      loadDialog().then(
        (loaded) => setSearchDialog(() => loaded),
        // The connection dropped, or Blitz has been updated since this page opened.
        giveUp
      )
    },
    [giveUp, pathname]
  )
  const close = useCallback(() => setOpened(null), [])

  const registerFinder = useCallback((finder: PageFinder) => {
    finders.current.add(finder)
    return () => void finders.current.delete(finder)
  }, [])
  const registerAsk = useCallback((handler: PageAsk) => {
    askers.current.add(handler)
    return () => void askers.current.delete(handler)
  }, [])

  /** Hands over what was asked: to the lesson on the page, or to a new chat. */
  const ask = useCallback(
    (message: SearchAsk, project?: PendingAsk["project"]) => {
      close()
      const here = [...askers.current].at(-1)
      // Asked about another project, it has nothing to do with this lesson.
      if (here && (!project || project._id === here.projectId)) return here.ask(message)
      const id = holdAsk({ ...message, project })
      router.push(`/chat?ask=${id}`)
    },
    [close, router]
  )

  useEffect(() => {
    // Fetched once the page has settled, so the first press opens search at once.
    const timer = window.setTimeout(() => void loadDialog().catch(() => undefined), 2_000)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    /** Opens or closes search, or opens the page's find bar. */
    function onKeyDown(event: KeyboardEvent): void {
      const command = usesCommandKey() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
      if (!command || event.altKey || event.shiftKey || event.defaultPrevented) return
      const key = event.key.toLowerCase()
      if (key === "k") {
        if (!isOpen && dialogOpen()) return
        event.preventDefault()
        if (!event.repeat) (isOpen ? close : open)()
        return
      }
      if (key !== "f" || isOpen) return
      const all = [...finders.current]
      const finder = all.find(({ hasFocus }) => hasFocus()) ?? (dialogOpen() ? undefined : all.findLast(({ main }) => main))
      // With nothing of ours to look in, the browser's own search opens.
      if (!finder) return
      event.preventDefault()
      finder.open()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [close, isOpen, open])

  const controls = useMemo(() => ({ open, registerFinder, registerAsk }), [open, registerFinder, registerAsk])
  return (
    <SearchContext.Provider value={controls}>
      {children}
      {everOpened && SearchDialog ? (
        <SearchBoundary key={count} fallback={null} onFail={giveUp}>
          <SearchDialog open={isOpen} initialText={opened?.text ?? ""} onClose={close} onAsk={ask} />
        </SearchBoundary>
      ) : null}
    </SearchContext.Provider>
  )
}
