"use client"

/**
 * What a message carries, above the composer and on sent messages. A few files
 * each get a chip; more fold into one pill, so a whole exam's screenshots can't
 * cover the conversation. An unsent message's pill opens a list to take files
 * off, and a sent one opens a viewer. The Labs request box uses it too.
 */
import { File01Icon, Link02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useState, type KeyboardEvent, type ReactNode } from "react"

import {
  AttachmentChip,
  AttachmentThumbnail,
  CHIP,
  RemoveChip,
} from "@/components/chat/chat-message-chips"
import { Button } from "@/components/ui/button"
import { CutText } from "@/components/ui/cut-text"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { ArrowLeftIcon, ArrowRightIcon } from "@/components/ui/icon"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { attachmentCountLabel, foldsAttachments } from "@/lib/attachment-groups"
import { cn } from "@/lib/utils"

/** One thing attached to a message. */
export type ListedAttachment = {
  id: string
  kind: "card" | "project" | "file" | "link"
  label: string
  /** Address of the image itself, for an image. */
  previewUrl?: string
  /** Where a sent file or link opens. */
  href?: string
  /** Whether it is an upload or a link, which fold together. Cards, projects and quoted passages keep their chips. */
  foldable: boolean
  /** Takes it off an unsent message. */
  onRemove?: () => void
}

/** Up to three small overlapping previews, or a file icon when nothing has one. */
function ThumbnailStack({ items }: { items: readonly ListedAttachment[] }) {
  const images = items.filter((item) => item.previewUrl).slice(0, 3)
  if (!images.length)
    return (
      <HugeiconsIcon
        icon={File01Icon}
        size={16}
        strokeWidth={1.8}
        className="shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
    )
  return (
    <span className="flex shrink-0 -space-x-2.5" aria-hidden="true">
      {images.map((image) => (
        <AttachmentThumbnail
          key={image.id}
          src={image.previewUrl!}
          className="size-6 rounded-md ring-2 ring-muted"
        />
      ))}
    </span>
  )
}

/** The pill of an unsent message, whose list takes files off one by one. */
function DraftPill({
  items,
  open,
  onOpenChange,
}: {
  items: readonly ListedAttachment[]
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const label = attachmentCountLabel(items)
  const removable = items.filter((item) => item.onRemove)
  return (
    <li className={CHIP}>
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="flex h-full min-w-0 cursor-pointer items-center gap-2 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ThumbnailStack items={items} />
            <span title={label} className="truncate">{label}</span>
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          side="top"
          sideOffset={8}
          collisionPadding={12}
          className="max-h-[min(20rem,var(--radix-popover-content-available-height))] w-80 max-w-[calc(100vw-1.5rem)] overflow-y-auto p-1.5"
        >
          <ul aria-label={label}>
            {items.map((item) => (
              <li key={item.id} className="flex min-h-11 items-center gap-2.5 pr-2 pl-1.5 text-[15px]">
                {item.previewUrl ? (
                  <AttachmentThumbnail src={item.previewUrl} className="size-8 rounded-lg" />
                ) : (
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                    <HugeiconsIcon
                      icon={item.kind === "link" ? Link02Icon : File01Icon}
                      size={16}
                      strokeWidth={1.8}
                      aria-hidden="true"
                    />
                  </span>
                )}
                <CutText text={item.label} className="flex-1" />
                {item.onRemove ? (
                  <RemoveChip label={item.label} onRemove={item.onRemove} />
                ) : null}
              </li>
            ))}
          </ul>
        </PopoverContent>
      </Popover>
      {removable.length ? (
        <RemoveChip
          label={`all ${label}`}
          onRemove={() => {
            onOpenChange(false)
            for (const item of removable) item.onRemove?.()
          }}
        />
      ) : null}
    </li>
  )
}

/** What a viewer shows: everything, or one image by its ID. */
type Viewed = "all" | { id: string }

/**
 * Shows a sent message's files: all of them in a grid, or one image at a time.
 * Files that aren't images open in a tab of their own.
 */
function AttachmentViewer({
  items,
  viewed,
  onView,
}: {
  items: readonly ListedAttachment[]
  /** Undefined while closed. */
  viewed: Viewed | undefined
  onView: (viewed: Viewed | undefined) => void
}) {
  const images = items.filter((item) => item.previewUrl)
  const index = viewed && viewed !== "all" ? images.findIndex(({ id }) => id === viewed.id) : -1
  const image = images[index]
  /** Shows the image a number of places along, going round at the ends. */
  const move = (by: number): void =>
    onView({ id: images[(index + by + images.length) % images.length].id })
  /** Moves between images with the arrow keys. */
  const handleKeyDown = (event: KeyboardEvent): void => {
    if (!image || images.length < 2) return
    if (event.key === "ArrowLeft") move(-1)
    else if (event.key === "ArrowRight") move(1)
    else return
    event.preventDefault()
  }
  return (
    <Dialog open={Boolean(viewed)} onOpenChange={(open) => (open ? undefined : onView(undefined))}>
      <DialogContent
        className="grid-rows-[auto_minmax(0,1fr)] gap-4 overflow-hidden max-sm:h-[88dvh] sm:h-[min(46rem,calc(100dvh-2rem))] sm:max-w-3xl"
        onKeyDown={handleKeyDown}
      >
        <div className="-mt-0.5 flex h-7 min-w-0 items-center gap-1 pr-10 sm:-mt-1.5">
          {image && items.length > 1 ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="-ml-2 size-10 shrink-0 rounded-full"
              aria-label="Show all"
              onClick={() => onView("all")}
            >
              <ArrowLeftIcon aria-hidden="true" />
            </Button>
          ) : null}
          <DialogTitle className="min-w-0 flex-1 pr-2 text-lg">
            <CutText text={image ? image.label : attachmentCountLabel(items)} />
          </DialogTitle>
          <DialogDescription className="sr-only">
            {image ? "Sent with this message" : "Choose one to open it"}
          </DialogDescription>
        </div>
        {image ? (
          <div className="grid min-h-0 grid-rows-[minmax(0,1fr)_auto] gap-3">
            <div className="flex min-h-0 items-center justify-center">
              {/* A new element for each image, so the last one never shows under the next one's name. */}
              <AttachmentThumbnail
                key={image.id}
                src={image.previewUrl!}
                alt={image.label}
                className="max-h-full max-w-full rounded-xl object-contain"
              />
            </div>
            {/* Under the image, where they can't cover any of it. */}
            {images.length > 1 ? (
              <div className="flex items-center justify-center gap-3">
                <Button
                  type="button"
                  variant="secondary"
                  size="icon-pill"
                  aria-label="Previous image"
                  onClick={() => move(-1)}
                >
                  <ArrowLeftIcon aria-hidden="true" />
                </Button>
                <span className="min-w-20 text-center text-[15px] text-muted-foreground tabular-nums">
                  {index + 1} of {images.length}
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  size="icon-pill"
                  aria-label="Next image"
                  onClick={() => move(1)}
                >
                  <ArrowRightIcon aria-hidden="true" />
                </Button>
              </div>
            ) : null}
          </div>
        ) : (
          <ul className="-m-1 grid auto-rows-min grid-cols-3 gap-3 overflow-y-auto p-1 sm:grid-cols-5">
            {items.map((item) => (
              <li key={item.id} className="min-w-0">
                <ViewerTile item={item} onView={onView} />
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** One file in the viewer's grid. */
function ViewerTile({
  item,
  onView,
}: {
  item: ListedAttachment
  onView: (viewed: Viewed) => void
}) {
  const className =
    "block w-full cursor-pointer rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
  const name = (
    <span title={item.label} className="mt-1.5 block truncate text-center text-[13px] text-muted-foreground">
      {item.label}
    </span>
  )
  if (item.previewUrl)
    return (
      <button type="button" className={className} onClick={() => onView({ id: item.id })}>
        <AttachmentThumbnail
          src={item.previewUrl}
          className="aspect-square w-full rounded-xl object-top"
        />
        {name}
      </button>
    )
  return (
    <a href={item.href} target="_blank" rel="noreferrer" className={className}>
      <span className="flex aspect-square w-full items-center justify-center rounded-xl bg-muted text-muted-foreground">
        <HugeiconsIcon
          icon={item.kind === "link" ? Link02Icon : File01Icon}
          size={28}
          strokeWidth={1.6}
          aria-hidden="true"
        />
      </span>
      {name}
    </a>
  )
}

/**
 * Lists what a message carries, folding its files into one pill when there are
 * more than a few.
 *
 * @param label - Accessible name of the list.
 * @param sent - Whether the message has gone, so its images open in the viewer.
 * @param children - Further chips, such as the draft's annotations.
 */
export function AttachmentList({
  items,
  label,
  sent = false,
  className,
  children,
}: {
  items: readonly ListedAttachment[]
  label: string
  sent?: boolean
  className?: string
  children?: ReactNode
}) {
  const [listOpen, setListOpen] = useState(false)
  const [viewed, setViewed] = useState<Viewed>()
  const files = items.filter((item) => item.foldable)
  // Emptying or sending an open list closes it, so the next file attached doesn't open it again.
  if (listOpen && !files.length) setListOpen(false)
  // An open list stays open while it is emptied, rather than turning into chips under the pointer.
  const folded = foldsAttachments(files.length) || (listOpen && files.length > 0)
  const chips = folded ? items.filter((item) => !item.foldable) : items
  return (
    <>
      <ul aria-label={label} className={cn("flex min-w-0 flex-wrap items-center gap-2", className)}>
        {chips.map((item) => (
          <AttachmentChip
            key={item.id}
            kind={item.kind}
            label={item.label}
            previewUrl={item.previewUrl}
            href={item.href}
            onOpen={sent && item.previewUrl ? () => setViewed({ id: item.id }) : undefined}
            onRemove={item.onRemove}
          />
        ))}
        {!folded ? null : sent ? (
          <li>
            <button
              type="button"
              className={cn(
                CHIP,
                "cursor-pointer transition-colors outline-none hover:bg-[color-mix(in_oklch,var(--muted),var(--foreground)_6%)] focus-visible:ring-2 focus-visible:ring-ring"
              )}
              onClick={() => setViewed("all")}
            >
              <ThumbnailStack items={files} />
              <span className="truncate">{attachmentCountLabel(files)}</span>
            </button>
          </li>
        ) : (
          <DraftPill items={files} open={listOpen} onOpenChange={setListOpen} />
        )}
        {children}
      </ul>
      {sent ? <AttachmentViewer items={files} viewed={viewed} onView={setViewed} /> : null}
    </>
  )
}
