/**
 * How an access level is shown wherever one is chosen: a chat's model options,
 * Settings and the walkthrough.
 */

import {
  Alert02Icon,
  BubbleChatQuestionIcon,
  CheckListIcon,
  PencilEdit02Icon,
  SecurityCheckIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"

import { AI_PROVIDER_OPTIONS, type AiProviderId } from "@/lib/ai-model-settings"
import {
  CHAT_ACCESS_LABELS,
  chatAccessDescription,
  chatAccessSupported,
  effectiveChatAccess,
  type ChatAccess,
} from "@/lib/chat-access"

/** Each level's icon. */
const ICONS: Readonly<Record<ChatAccess, IconSvgElement>> = {
  plan: CheckListIcon,
  ask: BubbleChatQuestionIcon,
  edits: PencilEdit02Icon,
  auto: SecurityCheckIcon,
  full: Alert02Icon,
}

/** Draws a level's icon, beside its name. */
export function ChatAccessIcon({ access, className }: { access: ChatAccess; className?: string }) {
  return <HugeiconsIcon icon={ICONS[access]} aria-hidden="true" className={className} />
}

/**
 * Says what new chats may do with a level, or what they start with instead
 * when the agent that answers them doesn't have it.
 */
export function newChatAccessDetail(provider: AiProviderId, access: ChatAccess): string {
  if (chatAccessSupported(provider, access)) return chatAccessDescription(provider, access)
  const name = AI_PROVIDER_OPTIONS.find((option) => option.id === provider)?.label ?? provider
  const instead = CHAT_ACCESS_LABELS[effectiveChatAccess(provider, access)]
  return `${name} doesn't have ${CHAT_ACCESS_LABELS[access]}, so its chats use ${instead}.`
}
