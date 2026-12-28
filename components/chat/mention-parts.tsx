"use client"

/** How an @ mention looks: its icon, its name while it is being written, and its link in a sent message. */

import {
  BookOpen01Icon,
  Chat01Icon,
  File01Icon,
  Folder01Icon,
  HeadphonesIcon,
  TestTube01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type HugeiconsIconProps } from "@hugeicons/react"
import Link from "next/link"
import type { ReactNode } from "react"

import {
  MENTION_KINDS,
  mentionHref,
  splitMentions,
  type ChatMention,
  type MentionType,
} from "@/lib/chat-mentions"
import { cn } from "@/lib/utils"

/** The picture for each kind of thing. */
const ICONS: Record<MentionType, HugeiconsIconProps["icon"]> = {
  lesson: BookOpen01Icon,
  file: File01Icon,
  lab: TestTube01Icon,
  recording: HeadphonesIcon,
  chat: Chat01Icon,
  project: Folder01Icon,
}

/** The icon of one kind of thing. The kind is always named in words beside it or on its link. */
export function MentionIcon({
  type,
  size,
  className,
}: {
  type: MentionType
  size: number
  className?: string
}) {
  return (
    <HugeiconsIcon
      icon={ICONS[type]}
      size={size}
      strokeWidth={1.8}
      className={cn("shrink-0", className)}
      aria-hidden="true"
    />
  )
}

/** The tint behind a mention, wherever it is. Its edge is a shadow, which takes no room from the words around it. */
const MENTION =
  "rounded-[3px] box-decoration-clone bg-accent text-accent-foreground shadow-[0_0_0_2px_var(--accent)]"

/** The name of something mentioned, with its icon where the `@` was typed and exactly as wide. */
function MentionName({ mention, text }: { mention: ChatMention; text: string }) {
  return (
    <>
      <span className="relative">
        <span className="opacity-0">@</span>
        <MentionIcon type={mention.type} size={12} className="absolute inset-y-0 left-0 my-auto" />
      </span>
      {text.slice(1)}
    </>
  )
}

/**
 * The composer's text again, with its mentions marked, to lie under the text
 * field. Nothing in it may take different room from the plain text, or the
 * cursor would no longer be where it looks.
 */
export function MentionedDraft({ text, mentions }: { text: string; mentions: readonly ChatMention[] }) {
  return (
    <>
      {splitMentions(text, mentions).map(({ text: part, mention }, index) =>
        mention ? (
          <span key={index} className={MENTION}>
            <MentionName mention={mention} text={part} />
          </span>
        ) : (
          part
        )
      )}
      {/* A last empty line only has height when something is on it. */}
      {"\u200b"}
    </>
  )
}

/**
 * Draws a run of a sent message's text with its mentions as links.
 *
 * @param mentions - What was saved as mentioned with the message.
 */
export function mentionedText(text: string, mentions: readonly ChatMention[]): ReactNode {
  const parts = splitMentions(text, mentions)
  if (!parts.some(({ mention }) => mention)) return text
  return parts.map(({ text: part, mention }, index) => {
    if (!mention) return part
    const href = mentionHref(mention)
    const name = <MentionName mention={mention} text={part} />
    return href ? (
      <Link
        key={index}
        href={href}
        prefetch={false}
        aria-label={`${MENTION_KINDS[mention.type]}: ${mention.label}`}
        // Important, since links in Markdown are otherwise blue and underlined.
        className={cn(MENTION, "text-accent-foreground! no-underline! hover:underline!")}
      >
        {name}
      </Link>
    ) : (
      <span key={index} className={MENTION}>
        {name}
      </span>
    )
  })
}

/** A name in the list with the part that was typed made bold. */
export function MatchedName({ name, query }: { name: string; query: string }) {
  const needle = query.trim().toLowerCase()
  const at = needle ? name.toLowerCase().indexOf(needle) : -1
  if (at < 0) return name
  return (
    <>
      {name.slice(0, at)}
      <b className="font-semibold">{name.slice(at, at + needle.length)}</b>
      {name.slice(at + needle.length)}
    </>
  )
}
