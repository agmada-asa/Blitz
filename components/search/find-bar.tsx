"use client"

/**
 * The bar that finds words in the lesson or chat on the page. Return goes to
 * the next match, Shift+Return to the last one, and Escape closes it. Words
 * that aren't there can be looked for in the rest of Blitz.
 */

import type { ReactNode } from "react"

import { useSearchControls, usesCommandKey } from "@/components/search/search-provider"
import type { Find } from "@/components/search/use-find"
import { Button } from "@/components/ui/button"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { ArrowDownIcon, ArrowUpIcon, CancelIcon, SearchIcon } from "@/components/ui/icon"
import { MAX_MATCHES } from "@/lib/client/find-text"
import { cn } from "@/lib/utils"

/** One of the bar's round buttons. */
function BarButton({
  label,
  disabled,
  onPress,
  children,
}: {
  label: string
  disabled?: boolean
  onPress: () => void
  children: ReactNode
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      aria-label={label}
      title={label}
      disabled={disabled}
      // Typing can carry on after a match has been stepped to.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onPress}
      className="size-10 shrink-0 rounded-full md:size-9"
    >
      {children}
    </Button>
  )
}

/** Renders the bar. The page mounts it only while it is open. */
export function FindBar({ find, className }: { find: Find; className?: string }) {
  const { open: openSearch } = useSearchControls()
  const { place, text, count, at, fieldRef } = find
  const typed = text.trim()
  return (
    <div role="search" aria-label={`Find in this ${place}`} className={cn("relative w-full", className)}>
      <div className="flex h-12 w-full items-center rounded-full bg-muted pr-1 pl-4 focus-within:ring-2 focus-within:ring-ring md:h-11">
        <SearchIcon aria-hidden="true" className="size-4.5 shrink-0 text-muted-foreground" />
        <input
          ref={fieldRef}
          type="search"
          enterKeyHint="search"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          maxLength={200}
          aria-label={`Find in this ${place}`}
          placeholder={`Find in this ${place}`}
          value={text}
          onChange={(event) => find.type(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === "Enter") {
              event.preventDefault()
              find.step(event.shiftKey ? -1 : 1)
            } else if (event.key === "Escape") {
              // Only the bar, not the pane or sheet it is in.
              event.preventDefault()
              event.stopPropagation()
              find.close()
            }
          }}
          className="ml-2.5 h-full w-0 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
        />
        {typed ? (
          <span role="status" className="shrink-0 px-1 text-sm whitespace-nowrap text-muted-foreground tabular-nums">
            {count ? `${at + 1} of ${count}${count >= MAX_MATCHES ? "+" : ""}` : "None"}
          </span>
        ) : null}
        <BarButton label="Previous match" disabled={!count} onPress={() => find.step(-1)}>
          <ArrowUpIcon className="size-5" />
        </BarButton>
        <BarButton label="Next match" disabled={!count} onPress={() => find.step(1)}>
          <ArrowDownIcon className="size-5" />
        </BarButton>
        <BarButton label="Close" onPress={find.close}>
          <CancelIcon className="size-5" />
        </BarButton>
      </div>
      {typed && !count ? (
        <div className="absolute inset-x-0 top-full z-40 mt-2 flex items-center gap-2 rounded-2xl border border-border bg-popover py-1.5 pr-1.5 pl-4 text-[15px] text-popover-foreground shadow-md">
          <span className="min-w-0 flex-1 truncate text-muted-foreground">Not in this {place}</span>
          <Button
            type="button"
            variant="secondary"
            size="pill-sm"
            onClick={() => {
              find.close()
              openSearch(typed)
            }}
          >
            Search all of Blitz
          </Button>
        </div>
      ) : null}
    </div>
  )
}

/** The menu row that opens the bar, for a page's ⋯ menu. */
export function FindMenuItem({ find, icon, className }: { find: Find; icon?: ReactNode; className?: string }) {
  return (
    <DropdownMenuItem onSelect={find.open} className={className}>
      {icon}
      Find in this {find.place}
      <kbd className="ml-auto pl-4 font-sans text-sm text-muted-foreground max-md:hidden">
        {usesCommandKey() ? "⌘F" : "Ctrl F"}
      </kbd>
    </DropdownMenuItem>
  )
}
