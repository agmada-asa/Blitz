"use client"

/**
 * The search box. Typing looks through everything in Blitz, chips and a menu
 * narrow what comes back, and the chosen result shows beside the list. What
 * was typed can also be asked as a question, which is offered first when it
 * reads like one.
 *
 * On a phone it fills the screen, and a result opens in a sheet over the list.
 * The keyboard stays in the field throughout: arrows move the choice, Return
 * opens it and ⌘Return asks.
 */

import { useRouter } from "next/navigation"
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react"

import { AskBlitzPreview, ResultPreview } from "@/components/search/search-preview"
import { SearchFilterRow } from "@/components/search/search-filters"
import { usesCommandKey } from "@/components/search/search-provider"
import { AskRow, ResultRow } from "@/components/search/search-rows"
import { useSearch } from "@/components/search/use-search"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogSurface, DialogTitle } from "@/components/ui/dialog"
import { CancelIcon, LoadingIcon, SearchIcon } from "@/components/ui/icon"
import type { PendingAsk } from "@/lib/client/pending-ask"
import {
  MAX_SEARCH_LENGTH,
  readSearch,
  withoutKindWord,
  type SearchFilters,
  type SearchKind,
  type SearchResult,
} from "@/lib/search"
import { searchAsk, type SearchAsk } from "@/lib/search-ask"
import { resultHref } from "@/lib/search-entries"
import { cn } from "@/lib/utils"

/** The row that asks, among the keys of results. */
const ASK = "ask"

/** No filters. */
const EVERYTHING: SearchFilters = { kind: null, projectId: null }

/** Screens wide enough to show a preview beside the results. */
const WIDE = "(min-width: 768px)"

/** Whether there is room for the preview, kept up to date as the window changes. */
function useWide(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const media = window.matchMedia(WIDE)
      media.addEventListener("change", changed)
      return () => media.removeEventListener("change", changed)
    },
    () => window.matchMedia(WIDE).matches,
    () => true
  )
}

/**
 * Renders search.
 *
 * @param initialText - What is in the field as it opens.
 * @param onAsk - Takes a message for Blitz, with the project results were narrowed to.
 */
export function SearchDialog({
  open,
  initialText,
  onClose,
  onAsk,
}: {
  open: boolean
  initialText: string
  onClose: () => void
  onAsk: (ask: SearchAsk, project?: PendingAsk["project"]) => void
}) {
  const router = useRouter()
  const wide = useWide()
  const listId = useId()
  const fieldRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  /** Whether search is closing because something was asked, whose chat takes the keyboard. */
  const askedRef = useRef(false)
  const [text, setText] = useState(initialText)
  const [filters, setFilters] = useState<SearchFilters>(EVERYTHING)
  /** The row the learner moved to. Until they do, the best one is chosen. */
  const [moved, setMoved] = useState<string | null>(null)
  /** The result in the sheet, on a phone. It stays drawn while the sheet closes. */
  const [sheet, setSheet] = useState<{ result: SearchResult; open: boolean } | null>(null)
  const { found, catalogue, searching, failed, retry } = useSearch(text, filters, open)

  const typed = useMemo(() => readSearch(text), [text])
  const { results, recent, query } = found
  const chosenProject = filters.projectId ? catalogue.projects.get(filters.projectId)?.project : undefined
  const projects = useMemo(
    () => [...catalogue.projects.values()].map(({ project }) => project).filter(({ _id }) => found.projectIds.has(_id)),
    [catalogue.projects, found.projectIds]
  )
  const ask = useMemo(() => searchAsk(typed, found), [typed, found])
  const keys = useMemo(
    () => [...(typed.text ? [ASK] : []), ...results.map(({ entry }) => entry.key)],
    [typed.text, results]
  )
  const best = typed.question ? ASK : (results[0]?.entry.key ?? keys[0])
  // A row that has gone from the list can't stay chosen.
  const selected = moved !== null && keys.includes(moved) ? moved : best
  const shown = results.find(({ entry }) => entry.key === selected)
  const narrowed = filters.kind !== null || filters.projectId !== null
  const shortcut = usesCommandKey() ? "⌘↵" : "Ctrl ↵"

  /** Names a row for the field, which says which one is chosen. */
  const rowId = (key: string): string => `${listId}-${keys.indexOf(key)}`

  /** Changes what is searched for, going back to the best match. */
  function type(next: string): void {
    setText(next)
    setMoved(null)
    if (listRef.current) listRef.current.scrollTop = 0
  }

  /** Changes a filter, going back to the best match. */
  function narrow(next: Partial<SearchFilters>): void {
    setFilters((now) => ({ ...now, ...next }))
    setMoved(null)
    if (listRef.current) listRef.current.scrollTop = 0
  }

  /** Shows one kind. A word naming a kind has then done its job, and would only get in the way of another. */
  function chooseKind(kind: SearchKind | null): void {
    if (query.kind && query.text === typed.text) setText(withoutKindWord(query))
    narrow({ kind })
  }

  /** Opens a result's page. */
  function openResult({ entry }: SearchResult): void {
    onClose()
    router.push(resultHref(entry, query))
  }

  /** Asks Blitz what was typed. */
  function askBlitz(): void {
    if (!typed.text) return
    askedRef.current = true
    onAsk(ask, chosenProject && { _id: chosenProject._id, title: chosenProject.title })
  }

  /** Acts on a row that was pressed: chooses it first where its preview shows beside it. */
  function press(result: SearchResult): void {
    const { key } = result.entry
    if (recent || (wide && key === selected)) return openResult(result)
    if (wide) return setMoved(key)
    fieldRef.current?.blur()
    setSheet({ result, open: true })
  }

  /** Moves the choice up or down the list, and brings it into view. */
  function move(step: 1 | -1): void {
    if (!keys.length) return
    const next = keys[Math.min(keys.length - 1, Math.max(0, keys.indexOf(selected ?? "") + step))]
    setMoved(next)
    document.getElementById(rowId(next))?.scrollIntoView({ block: "nearest" })
  }

  /** The list's keys, which work while typing. */
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.nativeEvent.isComposing) return
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      move(event.key === "ArrowDown" ? 1 : -1)
    } else if (event.key === "Enter") {
      event.preventDefault()
      if (event.repeat) return
      if (event.metaKey || event.ctrlKey) return askBlitz()
      if (!wide) return typed.question ? askBlitz() : fieldRef.current?.blur()
      if (selected === ASK) askBlitz()
      else if (shown) openResult(shown)
    }
  }

  useEffect(() => {
    // The caret goes after words that were there already.
    const field = fieldRef.current
    if (open && field) field.setSelectionRange(field.value.length, field.value.length)
  }, [open])

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogSurface
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          fieldRef.current?.focus()
        }}
        onCloseAutoFocus={(event) => {
          if (askedRef.current) event.preventDefault()
        }}
        className={cn(
          "flex flex-col overflow-hidden max-md:inset-0 max-md:bg-background max-md:pt-[max(var(--window-top),env(safe-area-inset-top))]",
          "md:top-[9vh] md:left-1/2 md:h-[80vh] md:w-250 md:max-w-[calc(100vw-48px)] md:-translate-x-1/2 md:rounded-2xl md:border md:border-border md:shadow-lg"
        )}
      >
        <DialogTitle className="sr-only">Search</DialogTitle>
        <div className="flex shrink-0 items-center gap-1 py-2 pr-2 pl-3 md:p-0">
          <div className="flex h-12 min-w-0 flex-1 items-center gap-2.5 rounded-full bg-muted pr-1.5 pl-4 md:h-15 md:rounded-none md:bg-transparent md:pr-3 md:pl-5">
            <SearchIcon aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
            <input
              ref={fieldRef}
              type="search"
              role="combobox"
              aria-label="Search or ask"
              aria-expanded={keys.length > 0}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={wide && selected ? rowId(selected) : undefined}
              placeholder="Search or ask"
              enterKeyHint={typed.question ? "send" : "search"}
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              maxLength={MAX_SEARCH_LENGTH}
              value={text}
              onChange={(event) => type(event.target.value)}
              onKeyDown={onKeyDown}
              className="h-full w-0 min-w-0 flex-1 bg-transparent text-[17px] outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
            />
            {text ? (
              <Button
                type="button"
                variant="ghost"
                aria-label="Clear"
                className="size-9 rounded-full text-muted-foreground"
                onClick={() => {
                  type("")
                  fieldRef.current?.focus()
                }}
              >
                <CancelIcon className="size-5" />
              </Button>
            ) : null}
          </div>
          <Button
            type="button"
            variant="ghost"
            className="h-12 shrink-0 rounded-full px-2.5 text-base md:hidden"
            onClick={onClose}
          >
            Cancel
          </Button>
        </div>
        <SearchFilterRow
          filters={filters}
          kinds={found.kinds}
          projects={projects}
          chosenProject={chosenProject}
          onKind={chooseKind}
          onProject={(projectId) => narrow({ projectId })}
          onDone={() => fieldRef.current?.focus()}
        />
        <div className="flex min-h-0 flex-1 border-t border-border max-md:border-t-0">
          <div
            ref={listRef}
            className="min-h-0 w-full overflow-y-auto overscroll-contain px-2 pb-6 md:w-95 md:shrink-0 md:border-r md:border-border md:p-1.5"
          >
            {failed ? (
              <div role="alert" className="flex items-center gap-3 px-3 py-2">
                <p className="min-w-0 flex-1 text-[15px] text-muted-foreground">Some of Blitz couldn’t be searched.</p>
                <Button type="button" variant="secondary" size="pill-sm" onClick={retry}>
                  Try again
                </Button>
              </div>
            ) : null}
            {recent && results.length ? (
              <p className="px-3 pt-2 pb-1 text-sm font-medium text-muted-foreground">Recent</p>
            ) : null}
            <div role="listbox" id={listId} aria-label="Results" aria-busy={searching}>
              {typed.text ? (
                <AskRow
                  id={rowId(ASK)}
                  selected={selected === ASK}
                  onPress={askBlitz}
                  text={typed.text}
                  question={typed.question}
                  where={chosenProject?.title}
                  shortcut={shortcut}
                />
              ) : null}
              {results.map((result) => (
                <ResultRow
                  key={result.entry.key}
                  id={rowId(result.entry.key)}
                  selected={selected === result.entry.key}
                  onPress={() => press(result)}
                  result={result}
                  recent={recent}
                  terms={query.terms}
                />
              ))}
            </div>
            {results.length ? null : searching ? (
              <p role="status" className="flex items-center gap-2.5 px-3 py-3 text-[15px] text-muted-foreground">
                <LoadingIcon aria-hidden="true" className="size-4.5 animate-spin motion-reduce:animate-none" />
                Searching…
              </p>
            ) : (
              <div className="px-3 py-3">
                <p role="status" className="text-[15px] break-words text-muted-foreground">
                  {typed.text || narrowed
                    ? `Nothing found${typed.text ? ` for “${typed.text}”` : ""}${narrowed ? " with these filters" : ""}`
                    : "Lessons, files, chats and everything else in Blitz can be found here."}
                </p>
                {narrowed ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="pill"
                    className="mt-3"
                    onClick={() => {
                      narrow(EVERYTHING)
                      if (wide) fieldRef.current?.focus()
                    }}
                  >
                    Clear filters
                  </Button>
                ) : null}
              </div>
            )}
          </div>
          {wide ? (
            <section aria-label="Preview" className="flex min-w-0 flex-1 flex-col">
              {selected === ASK && typed.text ? (
                <AskBlitzPreview ask={ask} where={chosenProject?.title} onAsk={askBlitz} />
              ) : shown ? (
                <ResultPreview
                  key={shown.entry.key}
                  entry={shown.entry}
                  query={query}
                  catalogue={catalogue}
                  onLeave={onClose}
                />
              ) : null}
            </section>
          ) : null}
        </div>
        {/* Inside the box, so closing the sheet comes back to the list. */}
        {wide ? null : (
          <Dialog open={sheet?.open ?? false} onOpenChange={(next) => setSheet((now) => now && { ...now, open: next })}>
            <DialogContent
              showCloseButton={false}
              aria-describedby={undefined}
              className="flex h-[78dvh] max-w-none flex-col gap-0 overflow-hidden p-0 max-sm:pt-3 max-sm:pb-0 sm:top-auto sm:bottom-0 sm:translate-y-0 sm:rounded-b-none sm:p-0"
            >
              <DialogTitle className="sr-only">Preview</DialogTitle>
              {sheet ? (
                <ResultPreview
                  key={sheet.result.entry.key}
                  entry={sheet.result.entry}
                  query={query}
                  catalogue={catalogue}
                  onLeave={onClose}
                />
              ) : null}
            </DialogContent>
          </Dialog>
        )}
      </DialogSurface>
    </Dialog>
  )
}
