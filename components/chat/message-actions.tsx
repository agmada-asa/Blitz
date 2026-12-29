"use client"

/**
 * What can be done with one chat message, on a line under it. Your own message
 * has Copy and Edit, which wait until it is pointed at; a reply has Copy, Read
 * aloud and a way into a drill, with the rest in a menu.
 */

import {
  Copy01Icon,
  MoreHorizontalIcon,
  PencilEdit02Icon,
  PlayIcon,
  Quiz01Icon,
  SplitIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import Link from "next/link"
import { useState } from "react"

import { ReadAloudButton } from "@/components/chat/read-aloud-button"
import { RollingLabel } from "@/components/motion/rolling-label"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { LoadingIcon, ZapIcon } from "@/components/ui/icon"
import { cn } from "@/lib/utils"

/** The message a line of actions belongs to, and what each action does. */
type MessageActionsProps = {
  role: "user" | "assistant"
  status: string
  content: string
  /** When it was sent, already formatted, and as a machine-readable date. */
  time?: { label: string; iso: string }
  /** Whether this is the chat's newest message, which more can be done with. */
  latest: boolean
  /** Whether the text has just been copied. */
  copied: boolean
  /** Whether nothing that sends or changes messages can be pressed now. */
  disabled: boolean
  /** Whether one of this message's own actions is running. */
  pending: boolean
  /** Where a drill on this chat's project starts, when it belongs to one. */
  drillHref?: string
  onCopy: () => void
  onEdit: () => void
  /** Finishes a reply that stopped early, or asks for it again. */
  onContinue: () => void
  onQuiz: () => void
  onBranch: () => void
}

/** A reply's text buttons, tighter on a phone so they and the menu fit on one line. */
const ACTION = "px-3 font-normal max-sm:gap-1.5 max-sm:px-2"

/** Renders the line for either side of the conversation. */
export function MessageActions({
  role,
  status,
  content,
  time,
  latest,
  copied,
  disabled,
  pending,
  drillHref,
  onCopy,
  onEdit,
  onContinue,
  onQuiz,
  onBranch,
}: MessageActionsProps) {
  const own = role === "user"
  // Only a reply seen without its words has buttons that arrive; the rest of a chat is just there.
  const [arrives] = useState(!content)
  const completed = latest && status === "completed"
  const failed = latest && status === "failed"
  const sentAt = time ? (
    <time
      dateTime={time.iso}
      aria-label={`Sent at ${time.label}`}
      className="shrink-0 text-[13px] whitespace-nowrap text-muted-foreground opacity-0 transition-opacity select-none group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:hidden"
    >
      {time.label}
    </time>
  ) : null

  if (own)
    return (
      // A touch screen can't point at a message, so there the buttons always show.
      <div className="mt-1 flex w-full items-center justify-end text-muted-foreground transition-opacity [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-focus-within:opacity-100 [@media(hover:hover)]:group-hover:opacity-100">
        {sentAt}
        {content ? (
          <Button
            type="button"
            variant="ghost"
            className="ml-1 size-9 rounded-full p-0"
            aria-label={copied ? "Copied" : "Copy"}
            title="Copy"
            onClick={onCopy}
          >
            <HugeiconsIcon icon={copied ? Tick02Icon : Copy01Icon} aria-hidden="true" />
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          className="size-9 rounded-full p-0"
          aria-label="Edit"
          title="Edit"
          disabled={disabled}
          onClick={onEdit}
        >
          <HugeiconsIcon icon={PencilEdit02Icon} aria-hidden="true" />
        </Button>
      </div>
    )

  return (
    // As tall as its buttons from the start, so a reply's first words don't push the page down for them.
    <div className="mt-2 flex min-h-10 w-full items-center justify-between gap-2">
      <div
        // Drawn afresh, and so faded in, as a reply gets its first words.
        key={content ? "ready" : "waiting"}
        className={cn(
          "-ml-2 flex min-w-0 flex-wrap items-center text-muted-foreground sm:-ml-3",
          arrives && "animate-in duration-300 fade-in-0 motion-reduce:animate-none"
        )}
      >
        {content ? (
          <>
            <Button
              type="button"
              variant="ghost"
              size="pill-sm"
              className={ACTION}
              onClick={onCopy}
            >
              <HugeiconsIcon icon={copied ? Tick02Icon : Copy01Icon} aria-hidden="true" />
              <RollingLabel text={copied ? "Copied" : "Copy"} />
            </Button>
            <ReadAloudButton text={content} prepare={latest} streaming={status === "running"} />
          </>
        ) : null}
        {completed && drillHref ? (
          <Button asChild variant="ghost" size="pill-sm" className={ACTION}>
            <Link href={drillHref}>
              <ZapIcon aria-hidden="true" />
              Start practice quiz
            </Link>
          </Button>
        ) : null}
        {failed ? (
          <Button
            type="button"
            variant="ghost"
            size="pill-sm"
            className={ACTION}
            disabled={disabled}
            onClick={onContinue}
          >
            {pending ? (
              <LoadingIcon className="animate-spin motion-reduce:animate-none" />
            ) : (
              <HugeiconsIcon icon={PlayIcon} aria-hidden="true" />
            )}
            {content ? "Continue reply" : "Try again"}
          </Button>
        ) : null}
        {content ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                className="size-10 rounded-full p-0"
                aria-label="More for this reply"
                title="More"
                disabled={disabled}
              >
                {pending && !failed ? (
                  <LoadingIcon className="animate-spin motion-reduce:animate-none" />
                ) : (
                  <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {completed ? (
                <DropdownMenuItem onSelect={onQuiz}>
                  <HugeiconsIcon icon={Quiz01Icon} aria-hidden="true" />
                  Quiz me on this
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem onSelect={onBranch}>
                <HugeiconsIcon icon={SplitIcon} className="rotate-90" aria-hidden="true" />
                Continue in a new chat
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      {sentAt}
    </div>
  )
}
