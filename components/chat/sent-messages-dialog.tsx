"use client"

/**
 * The list of a learner's own messages in a long chat, opened from the chat's
 * menu where there is no room for ticks beside the messages. It is grouped by
 * day and can be searched, and picking a message jumps to it.
 */

import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react"

import { moveFocus } from "@/components/chat/message-markers"
import type { MessageMarkers } from "@/components/chat/use-message-markers"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { SearchIcon } from "@/components/ui/icon"
import { QuotedPassage } from "@/components/ui/markdown"
import { markersByDay, searchMarkers, type MessageMarker } from "@/lib/client/message-markers"
import { cn } from "@/lib/utils"

/** The search field and the messages under it, opening with the one being read in the middle. */
function SentMessageSearch({
  markers,
  readingId,
  onPick,
}: {
  markers: readonly MessageMarker[]
  readingId: string | undefined
  onPick: (id: string) => void
}) {
  const id = useId()
  const listRef = useRef<HTMLDivElement>(null)
  const [now] = useState(() => Date.now())
  const [search, setSearch] = useState("")
  /** The list's height as the search began, kept so a short result doesn't move the field. */
  const [height, setHeight] = useState<number>()
  const searching = Boolean(search.trim())
  const found = useMemo(() => searchMarkers(markers, search), [markers, search])
  const days = useMemo(() => markersByDay(found, now), [found, now])

  // As it opens and as the search changes; between those the learner is scrolling it.
  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    const row = searching ? null : list.querySelector<HTMLElement>("[aria-current]")
    list.scrollTop = row ? row.offsetTop - (list.clientHeight - row.offsetHeight) / 2 : 0
  }, [search, searching])

  /** Moves from the field into the list: to the first match, or the message being read. */
  const enterList = (event: KeyboardEvent): void => {
    // The key is choosing a word being composed, as in Japanese. Safari only says so with 229.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key !== "ArrowDown" && event.key !== "Enter") return
    const list = listRef.current
    const row =
      (searching ? null : list?.querySelector<HTMLElement>("[aria-current]")) ??
      list?.querySelector("button")
    if (!row) return
    event.preventDefault()
    row.focus()
  }

  return (
    <>
      <label className="flex h-11 shrink-0 items-center gap-2.5 rounded-full bg-muted px-4 text-muted-foreground focus-within:ring-2 focus-within:ring-ring">
        <SearchIcon aria-hidden="true" className="size-4.5 shrink-0" />
        <input
          type="search"
          aria-label="Search your messages"
          placeholder="Search your messages"
          enterKeyHint="search"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          value={search}
          onChange={(event) => {
            setHeight((held) => held ?? listRef.current?.offsetHeight)
            setSearch(event.target.value)
          }}
          onKeyDown={enterList}
          className="h-full w-0 min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
        />
      </label>
      <div
        ref={listRef}
        onKeyDown={moveFocus}
        style={height ? { flex: `0 1 ${height}px` } : undefined}
        className="relative -mx-3 -mt-1 min-h-0 flex-1 overflow-y-auto overscroll-contain pb-3"
      >
        {days.map(({ label, markers: sent }, index) => (
          <section key={sent[0]!.id} aria-labelledby={`${id}-${index}`}>
            <h3
              id={`${id}-${index}`}
              className="sticky top-0 z-10 bg-popover px-3 pt-3 pb-1 text-sm font-medium text-muted-foreground"
            >
              {label}
            </h3>
            <ul>
              {sent.map((marker) => (
                <li key={marker.id}>
                  <button
                    type="button"
                    aria-current={marker.id === readingId || undefined}
                    onClick={() => onPick(marker.id)}
                    // Clear of the day above it when the keyboard moves up to it.
                    className="block min-h-12 w-full scroll-mt-9 rounded-xl px-3 py-2.5 text-left text-base outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-muted/60 aria-[current]:bg-muted aria-[current]:font-semibold"
                  >
                    <span className="line-clamp-2">
                      <QuotedPassage text={marker.label} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <div role="status">
          {found.length ? null : (
            <p className="px-3 pt-6 text-base text-muted-foreground">No messages match.</p>
          )}
        </div>
      </div>
    </>
  )
}

/**
 * Lists the learner's messages in a dialog, for a chat with no room for ticks.
 *
 * @param props.readingId - The message being read as it opened.
 * @param props.container - The side pane to open inside, for a chat in one.
 */
export function SentMessagesDialog({
  open,
  onOpenChange,
  markers,
  readingId,
  container,
  onJump,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  markers: readonly MessageMarker[]
  readingId: string | undefined
  container: HTMLElement | null
  onJump: MessageMarkers["jump"]
}) {
  /** The message picked, which is jumped to once the dialog has let go of the page. */
  const pickedRef = useRef<string>(undefined)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        container={container}
        className={cn(
          "flex max-h-[85dvh] flex-col gap-3 overflow-hidden pb-0 max-sm:pb-[env(safe-area-inset-bottom)] sm:pb-0",
          container && "max-h-[calc(100%-2rem)] sm:w-[calc(100%-2rem)] sm:max-w-sm"
        )}
        onOpenAutoFocus={(event) => {
          // Never the field, which would bring up a phone's keyboard. On a touch screen the
          // message being read would only gain a ring, so the dialog itself takes focus.
          event.preventDefault()
          const dialog = event.currentTarget as HTMLElement
          const row = window.matchMedia("(hover: none)").matches
            ? null
            : dialog.querySelector<HTMLElement>("[aria-current]")
          ;(row ?? dialog).focus({ preventScroll: true })
        }}
        onCloseAutoFocus={(event) => {
          const picked = pickedRef.current
          pickedRef.current = undefined
          if (!picked) return
          event.preventDefault()
          onJump(picked, true)
        }}
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>Your messages</DialogTitle>
        </DialogHeader>
        <SentMessageSearch
          markers={markers}
          readingId={readingId}
          onPick={(id) => {
            pickedRef.current = id
            onOpenChange(false)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}
