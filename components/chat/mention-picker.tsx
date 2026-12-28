"use client"

/**
 * The list that opens when `@` is typed in the chat's composer, and what the
 * keyboard does in it.
 *
 * The cursor never leaves the message: the arrow keys move through the list,
 * Enter or Tab picks, Escape closes it, and typing narrows it. `useMentionPicker`
 * holds all of that and changes the message; `MentionList` draws the list.
 * Finding and ranking are in `lib/chat-mentions.ts`.
 */

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react"

import type { DraftMention } from "@/components/chat/draft-mentions"
import { MatchedName, MentionIcon } from "@/components/chat/mention-parts"
import { MAX_MESSAGE_LENGTH, type ChatDraft } from "@/components/chat/use-chat-composer"
import { useMentionOptions } from "@/components/chat/use-mention-options"
import { Button } from "@/components/ui/button"
import { PopoverContent } from "@/components/ui/popover"
import {
  distinctMention,
  findMentions,
  MAX_MENTIONS,
  MENTION_KINDS,
  mentionEndingAt,
  mentionKey,
  mentionQueryAt,
  type MentionOption,
  type MentionQuery,
} from "@/lib/chat-mentions"
import { cn } from "@/lib/utils"

/** The list's state and what the text field needs from it. */
export type MentionPicker = ReturnType<typeof useMentionPicker>

/**
 * Follows the `@` being typed in the composer.
 *
 * @param options.chatId - The chat on screen, which can't be mentioned in itself.
 * @param options.projectId - The project it belongs to, whose things come first.
 * @param options.queued - What a waiting follow-up mentions. The two may go as one message, so their names must differ.
 */
export function useMentionPicker({
  inputRef,
  composer,
  chatId,
  projectId,
  queued,
  onError,
}: {
  inputRef: RefObject<HTMLTextAreaElement | null>
  composer: ChatDraft
  chatId: string | undefined
  projectId: string | undefined
  queued: readonly DraftMention[]
  onError: (message: string) => void
}) {
  const listId = useId()
  /** The `@` being typed, and the message as it was then. */
  const [typed, setTyped] = useState<MentionQuery & { text: string }>()
  /** Where the `@` is that Escape closed the list on, which typing on doesn't open again. */
  const [closedAt, setClosedAt] = useState<number>()
  const [activeKey, setActiveKey] = useState<string>()
  // Typing always comes through `follow`. Text that changed without it was sent, dictated or put back.
  if (typed && typed.text !== composer.text) {
    setTyped(undefined)
    setClosedAt(undefined)
  }

  const wanted = typed !== undefined && typed.start !== closedAt
  const { options, loading, failed, retry } = useMentionOptions(wanted)
  const query = typed?.query ?? ""
  const { mentions } = composer
  const found = useMemo(
    () =>
      wanted
        ? findMentions(
            options.filter(({ type, id }) => type !== "chat" || id !== chatId),
            query,
            { projectId, mentioned: mentions }
          )
        : [],
    [wanted, options, query, chatId, projectId, mentions]
  )
  // "@ 3pm works" is a sentence once nothing is called that.
  const open = wanted && (found.length > 0 || !query.includes(" "))
  const active = Math.max(0, found.findIndex((option) => mentionKey(option) === activeKey))

  /** Looks at the text around the cursor again. */
  const follow = (field: HTMLTextAreaElement): void => {
    const { value, selectionStart, selectionEnd } = field
    const next = selectionStart === selectionEnd ? mentionQueryAt(value, selectionStart, mentions) : undefined
    setTyped(next && { ...next, text: value })
    if (next?.start === typed?.start && next?.query === typed?.query) return
    // What was picked out belonged to the old search.
    setActiveKey(undefined)
    // The next `@`, or this one typed again, opens the list.
    if (next?.start !== closedAt) setClosedAt(undefined)
  }

  /** Closes the list, leaving the text as it is. */
  const close = (): void => setClosedAt(typed?.start)

  /**
   * Puts text in the message where the cursor or selection is, as if typed, so
   * Undo takes it out again.
   * @returns Whether it fitted.
   */
  const insert = (text: string, from: number, to: number): boolean => {
    const field = inputRef.current
    if (!field) return false
    const { value } = field
    if (value.length - (to - from) + text.length > MAX_MESSAGE_LENGTH) {
      onError(
        `That doesn’t fit. A message can be up to ${MAX_MESSAGE_LENGTH.toLocaleString("en")} characters.`
      )
      return false
    }
    onError("")
    field.focus()
    field.setSelectionRange(from, to)
    // The only way to change a field and keep its undo history. A browser without it still gets the text.
    if (!document.execCommand("insertText", false, text)) {
      composer.write(`${value.slice(0, from)}${text}${value.slice(to)}`)
      requestAnimationFrame(() => field.setSelectionRange(from + text.length, from + text.length))
    }
    return true
  }

  /** Puts something from the list in the message, in place of what was typed. */
  const pick = (option: MentionOption): void => {
    const field = inputRef.current
    if (!field || !typed) return
    const already = [...mentions, ...queued]
    if (new Set([...already, option].map(mentionKey)).size > MAX_MENTIONS) {
      onError(`A message can mention ${MAX_MENTIONS} things. Send this one first, or take one out.`)
      return close()
    }
    const mention = distinctMention(option, already)
    const end = typed.start + 1 + typed.query.length
    // Ready to type on, unless what follows already has its space or is punctuation.
    const space = /^[\s.,;:!?)\]}]/.test(field.value.slice(end)) ? "" : " "
    if (!insert(`@${mention.label}${space}`, typed.start, end)) return
    composer.addMention({ ...mention, ...(option.unitId ? { unitId: option.unitId } : {}) })
    setTyped(undefined)
  }

  return {
    listId,
    open,
    query,
    found,
    active,
    loading,
    failed,
    retry,
    close,
    pick,
    /** Moves to a row, as the pointer does. */
    point: (option: MentionOption): void => setActiveKey(mentionKey(option)),
    /** Call after the text changes. */
    onChange: follow,
    /** Call when the cursor moves, which narrows or closes the list but never opens it. */
    onSelect: (field: HTMLTextAreaElement): void => {
      if (typed) follow(field)
    },
    /** Types an `@` where the cursor is, which opens the list. */
    start: (): void => {
      const field = inputRef.current
      if (!field) return
      const { value, selectionStart, selectionEnd } = field
      const apart = selectionStart > 0 && !/\s/.test(value[selectionStart - 1])
      setClosedAt(undefined)
      insert(apart ? " @" : "@", selectionStart, selectionEnd)
    },
    /**
     * Handles a key before the composer does. Don't pass one that an input method is composing with.
     * @returns Whether the key was for the list or a mention, so the composer leaves it.
     */
    onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
      const field = event.currentTarget
      const plain = !event.metaKey && !event.ctrlKey && !event.altKey
      if (event.key === "Backspace" && plain && field.selectionStart === field.selectionEnd) {
        const mention = mentionEndingAt(field.value, field.selectionStart, mentions)
        if (!mention) return false
        // Selected first, so it is clear that all of it goes with the next press.
        event.preventDefault()
        field.setSelectionRange(mention.start, mention.end)
        return true
      }
      const { value, selectionStart: cursor, selectionEnd } = field
      if (
        /^[.,;:!?)]$/.test(event.key) &&
        cursor === selectionEnd &&
        value[cursor - 1] === " " &&
        mentionEndingAt(value, cursor - 1, mentions)
      ) {
        // Punctuation takes the place of the space that `pick` added.
        field.setSelectionRange(cursor - 1, cursor)
        return false
      }
      if (!open || !plain) return false
      if (event.key === "Escape") {
        event.preventDefault()
        // A panel this composer is in would close too.
        event.stopPropagation()
        close()
        return true
      }
      if (event.shiftKey) return false
      if (!found.length) {
        // Until the list has loaded, Enter is for what it will have rather than to send half a name.
        if (!loading || (event.key !== "Enter" && event.key !== "Tab")) return false
        event.preventDefault()
        return true
      }
      const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0
      if (step) {
        event.preventDefault()
        setActiveKey(mentionKey(found[(active + step + found.length) % found.length]))
        return true
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault()
        pick(found[active])
        return true
      }
      return false
    },
  }
}

/** The ID of one row, which the text field points at while the row is picked out. */
export const mentionRowId = (listId: string, index: number): string => `${listId}-${index}`

/** Says what the list has, for someone who can't see it open. */
function listStatus({ found, loading, failed, query }: MentionPicker): string {
  if (found.length) return `${found.length} ${found.length === 1 ? "thing" : "things"} to mention`
  if (loading) return "Loading what you can mention"
  if (failed) return "What you can mention could not be loaded"
  return query ? `Nothing called ${query}` : "Nothing to mention yet"
}

/**
 * The list, inside a `Popover` whose anchor is the composer's box.
 *
 * @param anchorRef - That box. Pressing in it leaves the list open.
 */
export function MentionList({
  picker,
  anchorRef,
}: {
  picker: MentionPicker
  anchorRef: RefObject<HTMLElement | null>
}) {
  const { listId, query, found, active, loading, failed } = picker
  const list = useRef<HTMLDivElement>(null)
  // The keyboard can pick out a row that is scrolled away.
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" })
  }, [active, found])

  return (
    <PopoverContent
      side="top"
      align="start"
      sideOffset={8}
      collisionPadding={12}
      aria-label="Mention"
      className="flex max-h-[min(20rem,var(--radix-popover-content-available-height))] w-(--radix-popover-trigger-width) flex-col overflow-hidden rounded-2xl p-1"
      // The cursor stays in the message throughout.
      onOpenAutoFocus={(event) => event.preventDefault()}
      onCloseAutoFocus={(event) => event.preventDefault()}
      onMouseDown={(event) => event.preventDefault()}
      onInteractOutside={(event) => {
        if (anchorRef.current?.contains(event.target as Node)) event.preventDefault()
      }}
    >
      <p role="status" className="sr-only">
        {listStatus(picker)}
      </p>
      {found.length ? (
        <>
          {query.trim() ? null : (
            <p id={`${listId}-heading`} className="px-3 pt-2 pb-1 text-sm text-muted-foreground">
              Recent
            </p>
          )}
          <div
            ref={list}
            id={listId}
            role="listbox"
            aria-label="Things to mention"
            className="min-h-0 overflow-y-auto overscroll-contain"
          >
            {found.map((option, index) => (
              <div
                key={mentionKey(option)}
                id={mentionRowId(listId, index)}
                role="option"
                aria-selected={index === active}
                className={cn(
                  "flex min-h-12 cursor-pointer items-center gap-3 rounded-xl px-3 py-1.5",
                  index === active && "bg-muted"
                )}
                // Moving, since a list that opens under a still pointer shouldn't jump to it.
                onPointerMove={() => {
                  if (index !== active) picker.point(option)
                }}
                onClick={() => picker.pick(option)}
              >
                <MentionIcon type={option.type} size={18} className="text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] leading-5">
                    <MatchedName name={option.label} query={query} />
                  </span>
                  <span className="block truncate text-[13px] leading-[1.125rem] text-muted-foreground">
                    {[MENTION_KINDS[option.type], option.where].filter(Boolean).join(" · ")}
                  </span>
                </span>
              </div>
            ))}
          </div>
        </>
      ) : failed ? (
        <div className="flex items-center justify-between gap-3 py-1 pr-1 pl-3 text-[15px]">
          <span className="text-muted-foreground">Couldn’t load what you can mention.</span>
          <Button type="button" variant="ghost" size="pill-sm" onClick={picker.retry}>
            Try again
          </Button>
        </div>
      ) : (
        <p aria-hidden="true" className="px-3 py-2.5 text-[15px] text-muted-foreground">
          {loading
            ? "Loading…"
            : query
              ? `Nothing called “${query}”`
              : "Nothing to mention yet. Add material in Library first."}
        </p>
      )}
    </PopoverContent>
  )
}
