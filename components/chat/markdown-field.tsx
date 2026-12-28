"use client"

/**
 * The text field a chat message is written or edited in, which shows Markdown
 * as formatting while it is typed and keeps lists going.
 *
 * It stays a plain field, so undo, dictation, spelling and input methods work
 * as they do anywhere. Once there is something to format, a copy of the text
 * underneath draws it and the field's own text turns clear.
 */

import {
  Fragment,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react"

import { MentionedName } from "@/components/chat/mention-parts"
import { Textarea } from "@/components/ui/textarea"
import { splitMentions, type ChatMention } from "@/lib/chat-mentions"
import { editField } from "@/lib/client/field-edit"
import { continueList, shiftItem } from "@/lib/list-editing"
import { draftRuns, type DraftRun, type DraftStyle } from "@/lib/markdown-draft"
import { cn } from "@/lib/utils"

/**
 * How each style looks while it is typed. None may change the width of a
 * letter, or the cursor would no longer be where it looks: bold is an outline
 * rather than a heavier weight, and code keeps the message's font.
 */
const LOOKS: Record<DraftStyle, string> = {
  strong: "[-webkit-text-stroke:0.04em_currentColor]",
  heading: "[-webkit-text-stroke:0.04em_currentColor]",
  em: "italic",
  math: "italic",
  strike: "line-through",
  code: "rounded-[3px] bg-foreground/10 box-decoration-clone",
  link: "text-brand underline underline-offset-3",
  quote: "text-muted-foreground",
  bullet: "text-muted-foreground",
  // Last, since a symbol is faint whatever it is part of.
  mark: "bg-transparent text-muted-foreground/70 no-underline not-italic [-webkit-text-stroke:0]",
}

/**
 * Keeps letters the same distance apart in the field and its copy. A browser
 * doesn't kern across a change of style, such as into italics, but does in the
 * field, where there is none. It is always off, so that text doesn't move as
 * its first formatting appears.
 */
const EVEN_LETTERS = "[font-kerning:none]"

/**
 * Letters that Blitz's font doesn't have. The font drawn instead can have
 * italics of its own, which are a different width from its upright letters.
 */
const OTHER_LETTERS = /[^\p{Script=Latin}\p{Script=Greek}\p{Script=Common}\p{Script=Inherited}]/u

/** The classes for the styles of some text. */
const lookOf = (styles: readonly DraftStyle[], text: string): string =>
  cn(styles.map((style) => LOOKS[style]), OTHER_LETTERS.test(text) && "not-italic")

/** Draws one part of a draft, from `from` up to `to`, a span for each of its styled stretches. */
function drawRuns(text: string, runs: readonly DraftRun[], from: number, to: number): ReactNode {
  return runs.map(({ start, end, styles }) => {
    const part = text.slice(Math.max(start, from), Math.min(end, to))
    if (end <= from || start >= to) return null
    return styles.length ? (
      <span key={start} className={lookOf(styles, part)}>
        {part}
      </span>
    ) : (
      <Fragment key={start}>{part}</Fragment>
    )
  })
}

/**
 * The field's text again, with its Markdown and mentions drawn, to lie under
 * the field. Nothing in it may take different room from the plain text.
 */
function DrawnDraft({
  text,
  runs,
  mentions,
}: {
  text: string
  runs: readonly DraftRun[]
  mentions: readonly ChatMention[]
}) {
  const parts: ReactNode[] = []
  let at = 0
  for (const { text: part, mention } of splitMentions(text, mentions)) {
    const from = at
    at += part.length
    const styles = runs.find(({ start, end }) => start <= from && from < end)?.styles ?? []
    parts.push(
      mention ? (
        <span key={from} className={lookOf(styles, part)}>
          <MentionedName mention={mention} text={part} />
        </span>
      ) : (
        <Fragment key={from}>{drawRuns(text, runs, from, at)}</Fragment>
      )
    )
  }
  return (
    <>
      {parts}
      {/* A last empty line only has height when something is on it. */}
      {"\u200b"}
    </>
  )
}

/** What nothing is mentioned with, kept as one object so that it never looks new. */
const NO_MENTIONS: readonly ChatMention[] = []

/**
 * A text field for a chat message.
 *
 * @param inputRef - The field, for a parent that focuses or reads it.
 * @param mentions - What the text mentions with `@`, which is marked in it.
 * @param className - The field's look. Its font and padding apply to the drawn copy too; it can't have a background, which would cover that.
 * @param onKeyDown - Sees a key first. Keys it calls `preventDefault` on are left alone, such as an Enter that sends.
 */
export function MarkdownField({
  inputRef,
  value,
  mentions = NO_MENTIONS,
  maxLength,
  disabled,
  className,
  onKeyDown,
  ...props
}: Omit<ComponentProps<typeof Textarea>, "ref" | "value" | "maxLength" | "onScroll"> & {
  inputRef?: RefObject<HTMLTextAreaElement | null>
  value: string
  maxLength: number
  mentions?: readonly ChatMention[]
}) {
  const ownRef = useRef<HTMLTextAreaElement>(null)
  const fieldRef = inputRef ?? ownRef
  const copyRef = useRef<HTMLDivElement>(null)
  const runs = useMemo(() => draftRuns(value, mentions), [value, mentions])
  const drawn = mentions.length > 0 || runs.some(({ styles }) => styles.length > 0)

  /** Keeps the copy on the same lines as the field, which may have scrolled before there was a copy. */
  const follow = useCallback((): void => {
    if (copyRef.current && fieldRef.current) copyRef.current.scrollTop = fieldRef.current.scrollTop
  }, [fieldRef])
  useLayoutEffect(follow, [follow, value, drawn])

  /** Carries a list on over a new line, and nests its items with Tab. */
  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    onKeyDown?.(event)
    // Safari only marks a key that an input method takes with this key code.
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.metaKey || event.ctrlKey) return
    const field = event.currentTarget
    const { selectionStart: cursor, selectionEnd } = field
    if (cursor !== selectionEnd) return
    const edit =
      event.key === "Enter"
        ? continueList(field.value, cursor)
        : event.key === "Tab" && !event.altKey
          ? shiftItem(field.value, cursor, event.shiftKey ? "out" : "in")
          : undefined
    // Text that doesn't fit would be cut off, and with it the items below.
    if (!edit || edit.text.length > maxLength) return
    event.preventDefault()
    editField(field, edit)
  }

  return (
    <div className="relative">
      {drawn ? (
        <div
          ref={copyRef}
          aria-hidden="true"
          className={cn(
            className,
            EVEN_LETTERS,
            "pointer-events-none absolute inset-0 max-h-none overflow-hidden wrap-break-word whitespace-pre-wrap",
            disabled && "opacity-50"
          )}
        >
          <DrawnDraft text={value} runs={runs} mentions={mentions} />
        </div>
      ) : null}
      <Textarea
        ref={fieldRef}
        value={value}
        maxLength={maxLength}
        disabled={disabled}
        className={cn(
          className,
          EVEN_LETTERS,
          "relative bg-transparent dark:bg-transparent dark:disabled:bg-transparent",
          // A scroll bar would leave the field narrower than its copy, and a solid selection would hide it.
          drawn &&
            "[scrollbar-width:none] text-transparent caret-foreground selection:bg-brand/30 selection:text-transparent"
        )}
        onScroll={follow}
        onKeyDown={handleKeyDown}
        {...props}
      />
    </div>
  )
}
