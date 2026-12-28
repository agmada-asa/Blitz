/**
 * Carries @ mentions between a message's text, what is sent with it and what
 * is saved beside it. A mention travels as an attachment, so queueing,
 * combining and restoring a message treat it like a file; the message shows it
 * in its text rather than as a chip.
 */

import type { SavedChat, SavedChatMessage } from "@/components/chat/chat-context"
import type { DraftAttachment } from "@/components/chat/composer-attachments"
import { mentionKey, type ChatMention } from "@/lib/chat-mentions"

/** A mention picked in the composer. */
export type DraftMention = ChatMention & {
  /** The unit it belongs to, so the rest of that lesson comes first in the list. */
  unitId?: string
}

/** Most picks kept for one message, and most unsent messages remembered. */
const MAX_PICKED = 50
const MAX_DRAFTS = 20

/** An unsent message and what the names in it mean. */
type Draft = {
  /** The composer it was typed in. */
  composer: object
  text: string
  mentions: readonly DraftMention[]
}

/**
 * Unsent messages that mention something, latest first. A side pane keeps its
 * unsent text when it closes but not what was picked, so the pane that opens
 * with that text again can still tell what its names mean.
 */
let drafts: readonly Draft[] = []

/** Whether two messages mention exactly the same things. */
const sameMentions = (a: readonly DraftMention[], b: readonly DraftMention[]): boolean =>
  a.length === b.length && a.every((mention, index) => mentionKey(mention) === mentionKey(b[index]))

/**
 * Remembers a composer's unsent message, in place of its last one.
 *
 * @param composer - Any object that stands for the composer.
 * @param mentions - What the message mentions. With nothing, as once it is sent, it is forgotten.
 */
export function rememberDraft(composer: object, text: string, mentions: readonly DraftMention[]): void {
  const others = drafts.filter(
    (draft) =>
      draft.composer !== composer &&
      // This is the same message in the pane that was opened again.
      !(draft.text === text && sameMentions(draft.mentions, mentions))
  )
  drafts = mentions.length ? [{ composer, text, mentions }, ...others].slice(0, MAX_DRAFTS) : others
}

/**
 * Finds what an unsent message mentions. Two with the same words can mean
 * different things, such as "Week 1" of two projects; then it is nothing, since
 * a plain name is better than the wrong lesson.
 */
export function draftMentions(text: string): readonly DraftMention[] {
  const [found, ...others] = drafts.filter((draft) => draft.text === text)
  return found && others.every(({ mentions }) => sameMentions(mentions, found.mentions)) ? found.mentions : []
}

/** Puts a pick first, in place of anything else picked under the same name. */
export function withMention(
  picked: readonly DraftMention[],
  mention: DraftMention
): readonly DraftMention[] {
  return [mention, ...picked.filter(({ label }) => label !== mention.label)].slice(0, MAX_PICKED)
}

/** Wraps a mention to go with a message. */
export function mentionAttachment(mention: ChatMention): DraftAttachment {
  return { id: `mention:${mentionKey(mention)}`, kind: "file", label: mention.label, mention }
}

/** Lists what one of a chat's saved messages mentions, from what was saved beside it. */
export function mentionedBy(
  { role, clientMessageId }: Pick<SavedChatMessage, "role" | "clientMessageId">,
  { attachments }: Pick<SavedChat, "attachments">
): ChatMention[] {
  if (role !== "user" || !clientMessageId) return []
  return attachments.flatMap(({ mention, label, projectId, clientMessageId: sentWith }) =>
    mention && sentWith === clientMessageId
      ? [{ ...mention, label, ...(projectId ? { projectId } : {}) }]
      : []
  )
}
