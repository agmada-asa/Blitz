"use client"

/**
 * The messages waiting over a chat's composer, in the order they will be sent.
 * Each can be sent straight away or deleted.
 */

import { SendIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useEffect, useId, useRef, type ReactNode } from "react"

import type { QueuedFollowUp } from "@/components/chat/use-chat-view"
import { Fold } from "@/components/motion/fold"
import { LiveList } from "@/components/motion/live-list"
import { Button } from "@/components/ui/button"
import { DeleteIcon } from "@/components/ui/icon"
import { draftInWords } from "@/lib/markdown-draft"
import { cn } from "@/lib/utils"

/** Shared so an empty queue is always the same list. */
const NOTHING: readonly QueuedFollowUp[] = []

/** Describes a waiting message in one line, by what goes with it when it has no text. */
function inWords({ message, attachments, annotations }: QueuedFollowUp): string {
  const words = draftInWords(message, attachments.flatMap(({ mention }) => mention ?? []))
  if (words) return words
  const [count, noun] = attachments.length
    ? [attachments.length, "attachment"]
    : [annotations.length, "annotation"]
  return `${count} ${noun}${count === 1 ? "" : "s"}`
}

/** One of a waiting message's two actions, named by its tooltip and described by the message. */
function RowButton({
  label,
  describedBy,
  className,
  ...props
}: {
  label: string
  describedBy: string
  className: string
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-pill"
      aria-label={label}
      aria-describedby={describedBy}
      title={label}
      className={cn(
        "size-10 text-muted-foreground hover:bg-foreground/10 dark:hover:bg-foreground/10 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    />
  )
}

/**
 * Renders the tray, which opens with the first message and closes after the last.
 *
 * @param messages - What is waiting, next first.
 * @param canSendNow - Whether one can go ahead of the reply being written.
 */
export function QueuedMessages({
  messages = NOTHING,
  canSendNow,
  onSendNow,
  onDelete,
}: {
  messages?: readonly QueuedFollowUp[]
  canSendNow: boolean
  onSendNow: (id: string) => void
  onDelete: (id: string) => void
}) {
  const id = useId()
  const trayRef = useRef<HTMLDivElement>(null)
  const lastId = messages.at(-1)?.id
  // A message just queued goes last, which can be out of sight once there are more than fit.
  useEffect(() => {
    const tray = trayRef.current
    if (!lastId || !tray) return
    // Followed while the row opens, as its height is what there is to scroll to.
    const row = tray.querySelector(`[data-queued="${lastId}"]`)
    if (!row || typeof ResizeObserver !== "function") return
    const observer = new ResizeObserver(() => tray.scrollTo({ top: tray.scrollHeight }))
    observer.observe(row)
    const timer = window.setTimeout(() => observer.disconnect(), 500)
    return () => {
      observer.disconnect()
      window.clearTimeout(timer)
    }
  }, [lastId])

  return (
    <div className="relative">
      {/* The chat's messages pass behind the tray. This hides them between it and the box, and in the box's
          top corners. */}
      {messages.length > 0 ? (
        <div aria-hidden="true" className="absolute inset-x-0 top-6 -bottom-7 -z-10 bg-background" />
      ) : null}
      <Fold open={messages.length > 0} appear>
        {/* Tall enough to show that a fifth message is there. */}
        <div ref={trayRef} className="mb-2 max-h-46 overflow-y-auto rounded-2xl bg-muted py-1 pr-1">
          <LiveList ordered aria-label="Queued messages">
            {messages.map((followUp) => {
              const textId = `${id}-${followUp.id}`
              return (
                <li
                  key={followUp.id}
                  data-queued={followUp.id}
                  className="flex items-center pl-4 text-[15px]"
                >
                  <span id={textId} className="min-w-0 flex-1 truncate pr-2">
                    {inWords(followUp)}
                  </span>
                  <RowButton
                    label="Send now"
                    describedBy={textId}
                    className="hover:text-foreground"
                    disabled={!canSendNow}
                    onClick={() => onSendNow(followUp.id)}
                  >
                    <HugeiconsIcon icon={SendIcon} strokeWidth={2} aria-hidden="true" />
                  </RowButton>
                  <RowButton
                    label="Delete"
                    describedBy={textId}
                    className="hover:text-destructive"
                    onClick={() => onDelete(followUp.id)}
                  >
                    <DeleteIcon aria-hidden="true" />
                  </RowButton>
                </li>
              )
            })}
          </LiveList>
        </div>
      </Fold>
    </div>
  )
}
