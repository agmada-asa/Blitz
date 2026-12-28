"use client"

/**
 * Small pieces of a chat message: the attachment chips above the composer and
 * on sent messages, the draft annotations chip, and a sent message's body with
 * its quoted passage and annotations badge. Used by the chat workspace.
 */
import {
  BookTextIcon,
  File01Icon,
  Folder01Icon,
  Link02Icon,
  QuoteUpIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import Image from "next/image"
import { useMemo, useState } from "react"

import { type FloatingAnnotation } from "@/components/chat/floating-annotation-chip"
import { mentionedText } from "@/components/chat/mention-parts"
import { CancelIcon } from "@/components/ui/icon"
import { Markdown } from "@/components/ui/markdown"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import type { ChatMention } from "@/lib/chat-mentions"
import { cn } from "@/lib/utils"

/** The look every chip shares. */
export const CHIP =
  "flex h-9 max-w-full min-w-0 items-center gap-2 rounded-xl bg-muted px-3 text-[15px] text-foreground"

/**
 * An attached image, or a file icon when it can't be read, such as one whose
 * file has gone.
 *
 * @param alt - What it shows; empty beside its own name.
 * @param className - Its size and shape.
 */
export function AttachmentThumbnail({
  src,
  alt = "",
  className,
}: {
  src: string
  alt?: string
  className: string
}) {
  /** The address that failed, so a new one is tried afresh. */
  const [failed, setFailed] = useState<string>()
  if (failed === src)
    return (
      <span
        role={alt ? "img" : undefined}
        aria-label={alt || undefined}
        className={cn("flex shrink-0 items-center justify-center bg-muted text-muted-foreground", className)}
      >
        <HugeiconsIcon icon={File01Icon} size={16} strokeWidth={1.8} aria-hidden="true" />
      </span>
    )
  return (
    // Its real size isn't known, so its class sets how big it is drawn.
    <Image
      src={src}
      alt={alt}
      width={1600}
      height={1600}
      unoptimized
      className={cn("h-auto w-auto shrink-0 object-cover", className)}
      onError={() => setFailed(src)}
    />
  )
}

/** The cross that takes something off an unsent message. */
export function RemoveChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <button
      type="button"
      aria-label={`Remove ${label}`}
      className="-mr-2 flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-foreground/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      onClick={(event) => {
        event.stopPropagation()
        onRemove()
      }}
    >
      <CancelIcon aria-hidden="true" className="size-3.5" />
    </button>
  )
}

/**
 * Renders one attachment, with a way to take it off while it hasn't been sent.
 *
 * @param onOpen - Opens it here, for an image; otherwise `href` opens in a new tab.
 */
export function AttachmentChip({
  kind,
  label,
  previewUrl,
  href,
  onOpen,
  onRemove,
}: {
  kind: "card" | "project" | "file" | "link"
  label: string
  previewUrl?: string
  href?: string
  onOpen?: () => void
  onRemove?: () => void
}) {
  const content = (
    <>
      {previewUrl ? (
        <AttachmentThumbnail src={previewUrl} className="size-5 rounded" />
      ) : (
        <HugeiconsIcon
          icon={
            kind === "card"
              ? BookTextIcon
              : kind === "project"
                ? Folder01Icon
                : kind === "link"
                  ? Link02Icon
                  : File01Icon
          }
          size={16}
          strokeWidth={1.8}
          className="shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
      )}
      <span className="max-w-60 min-w-0 truncate">{label}</span>
      {onRemove ? <RemoveChip label={label} onRemove={onRemove} /> : null}
    </>
  )

  const link = cn(
    CHIP,
    "cursor-pointer transition-colors outline-none hover:bg-[color-mix(in_oklch,var(--muted),var(--foreground)_6%)] focus-visible:ring-2 focus-visible:ring-ring"
  )
  if (onOpen && !onRemove) {
    return (
      <li>
        <button type="button" className={link} onClick={onOpen}>
          {content}
        </button>
      </li>
    )
  }

  if (href && !onRemove) {
    return (
      <li>
        <a href={href} target="_blank" rel="noreferrer" className={link}>
          {content}
        </a>
      </li>
    )
  }

  return <li className={CHIP}>{content}</li>
}

/**
 * Renders a composer attachment chip showing the number of draft annotations.
 *
 * Clicking the chip opens a popover listing all draft annotations with quotes and notes,
 * allowing the user to select one to jump/expand its edit card on the reply, or clear them all.
 *
 * @param annotations - Array of active draft annotations attached to the current composer turn.
 * @param onSelect - Callback when an annotation in the popover list is clicked to focus or expand it.
 * @param onRemove - Callback to remove/clear all draft annotations.
 */
export function AnnotationAttachmentChip({
  annotations,
  onSelect,
  onRemove,
}: {
  annotations: FloatingAnnotation[]
  onSelect?: (id: string) => void
  onRemove?: () => void
}) {
  const [open, setOpen] = useState(false)
  const count = annotations.length
  const label = `${count} ${count === 1 ? "annotation" : "annotations"}`

  return (
    // Mixed into the page colour rather than see-through, because replies scroll behind it.
    <li
      className={cn(
        CHIP,
        "bg-[color-mix(in_oklab,var(--background),var(--brand)_15%)]"
      )}
    >
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="flex items-center gap-2 rounded font-medium text-brand outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            <HugeiconsIcon
              icon={QuoteUpIcon}
              size={16}
              strokeWidth={1.8}
              className="shrink-0 text-brand"
              aria-hidden="true"
            />
            <span className="truncate">{label}</span>
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          side="top"
          className="max-h-72 w-80 space-y-2.5 overflow-y-auto p-3 text-sm"
        >
          <div className="flex items-center justify-between border-b border-border/50 pb-1 font-medium text-muted-foreground">
            <span>{label}</span>
            {onRemove ? (
              <button
                type="button"
                className="cursor-pointer text-destructive hover:underline"
                onClick={() => {
                  setOpen(false)
                  onRemove()
                }}
              >
                Clear all
              </button>
            ) : null}
          </div>
          <div className="space-y-2">
            {annotations.map((ann, idx) => {
              const num = ann.number ?? idx + 1
              return (
                <div
                  key={ann.id}
                  role="button"
                  tabIndex={0}
                  className="cursor-pointer rounded-lg border border-border/60 bg-muted/40 p-2 text-left transition-colors hover:border-border hover:bg-muted/80"
                  onClick={() => {
                    onSelect?.(ann.id)
                    setOpen(false)
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault()
                      onSelect?.(ann.id)
                      setOpen(false)
                    }
                  }}
                >
                  <div className="flex items-center gap-1.5 font-medium text-brand">
                    <span className="rounded bg-brand/20 px-1 py-0.5 text-[13px]">
                      [{num}]
                    </span>
                    <span className="truncate font-normal text-foreground/80 italic">
                      &ldquo;{ann.selectedText}&rdquo;
                    </span>
                  </div>
                  {ann.note ? (
                    <p className="mt-1 line-clamp-2 text-foreground/90">
                      {ann.note}
                    </p>
                  ) : (
                    <p className="mt-1 text-muted-foreground italic">
                      No note added
                    </p>
                  )}
                </div>
              )
            })}
          </div>
        </PopoverContent>
      </Popover>
      {onRemove ? <RemoveChip label={label} onRemove={onRemove} /> : null}
    </li>
  )
}

/**
 * Shows a quoted lesson passage. Quotes keep their maths as TeX, so those are
 * drawn; anything else stays literal, because a quoted line of code isn't Markdown.
 *
 * @param text - The quote.
 */
export function QuotedPassage({ text }: { text: string }) {
  return text.includes("$") ? <Markdown text={text} /> : <>{text}</>
}

/**
 * Renders a sent message. A passage quoted from a lesson is the message's own
 * subject, so it shows above the text; notes on this chat's replies stay in
 * their badge.
 *
 * @param content - The message text.
 * @param annotations - The annotations sent with it. One whose note is the
 * message itself was quoted from a lesson.
 * @param mentions - What it mentions with `@`, which open from its text.
 */
export function UserMessageBody({
  content,
  annotations,
  mentions,
}: {
  content: string
  annotations: FloatingAnnotation[]
  mentions: readonly ChatMention[]
}) {
  const mentioned = useMemo(
    () =>
      mentions.length
        ? { named: mentions, draw: (text: string) => mentionedText(text, mentions) }
        : undefined,
    [mentions]
  )
  const quotes = annotations.filter((item) => item.note === content)
  const notes = annotations.filter((item) => item.note !== content)
  return (
    <div>
      {quotes.map((quote) => (
        <blockquote
          key={quote.id}
          className="mb-2 line-clamp-4 border-l-2 border-brand pl-3 text-sm font-normal whitespace-pre-line text-muted-foreground"
        >
          <QuotedPassage text={quote.selectedText} />
        </blockquote>
      ))}
      {content ? <Markdown text={content} mentions={mentioned} /> : null}
      {notes.length ? (
        <div className={cn(content ? "mt-1 flex justify-end" : "flex items-center")}>
          <UserMessageAnnotationsBadge annotations={notes} />
        </div>
      ) : null}
    </div>
  )
}

/**
 * Renders a read-only badge on sent user messages showing attached annotations in an interactive popover.
 *
 * Once a turn is submitted, annotations become strictly read-only. This badge informs the reader that
 * annotations were included with the message and allows reviewing the quoted text and attached notes.
 *
 * @param annotations - Array of persisted read-only annotations attached to the user message.
 */
function UserMessageAnnotationsBadge({
  annotations,
}: {
  annotations: FloatingAnnotation[]
}) {
  const count = annotations.length
  if (!count) return null
  const label = `${count} ${count === 1 ? "annotation" : "annotations"}`

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`View ${label}`}
          className="inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-full bg-foreground/8 px-2.5 text-[13px] font-medium text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <HugeiconsIcon
            icon={QuoteUpIcon}
            size={14}
            strokeWidth={2}
            className="shrink-0"
            aria-hidden="true"
          />
          <span>{label}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        side="top"
        className="max-h-72 w-80 space-y-2 overflow-y-auto p-3 text-sm text-foreground"
      >
        <div className="border-b border-border/50 pb-1 font-medium text-muted-foreground">
          Attached {label}
        </div>
        <div className="space-y-2">
          {annotations.map((ann, idx) => {
            const num = ann.number ?? idx + 1
            return (
              <div
                key={ann.id}
                className="rounded-lg border border-border/60 bg-muted/40 p-2 text-left"
              >
                <div className="flex items-center gap-1.5 font-medium text-brand">
                  <span className="rounded bg-brand/20 px-1 py-0.5 text-[13px]">
                    [{num}]
                  </span>
                  <span className="truncate font-normal text-foreground/80 italic">
                    &ldquo;{ann.selectedText}&rdquo;
                  </span>
                </div>
                {ann.note ? (
                  <p className="mt-1 whitespace-pre-wrap text-foreground/90">
                    {ann.note}
                  </p>
                ) : (
                  <p className="mt-1 text-muted-foreground italic">
                    No note added
                  </p>
                )}
              </div>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}
