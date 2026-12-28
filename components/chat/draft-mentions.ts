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

/** Most picks remembered. */
const MAX_REMEMBERED = 50

/**
 * What was picked lately, in any composer. A side pane keeps its unsent text
 * when it closes but not this, so the pane that opens next can still tell what
 * the names in that text mean.
 */
let remembered: readonly DraftMention[] = []

/** Lists what was picked lately, latest first. */
export const rememberedMentions = (): readonly DraftMention[] => remembered

/** Puts a pick first, in place of anything else picked under the same name. */
export function withMention(
  picked: readonly DraftMention[],
  mention: DraftMention
): readonly DraftMention[] {
  return [mention, ...picked.filter(({ label }) => label !== mention.label)].slice(0, MAX_REMEMBERED)
}

/** Remembers a pick for composers opened later. */
export function rememberMention(mention: DraftMention): void {
  remembered = withMention(remembered, mention)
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
