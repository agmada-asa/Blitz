"use client"

/**
 * The button in a chat's model options that shows and changes how much its
 * agent may do before it asks. Every provider has the same five levels; one a
 * provider doesn't have is shown, but can't be picked.
 */

import {
  Alert02Icon,
  ArrowDown01Icon,
  BubbleChatQuestionIcon,
  CheckListIcon,
  PencilEdit02Icon,
  SecurityCheckIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { AiProviderId } from "@/lib/ai-model-settings"
import {
  CHAT_ACCESS_LABELS,
  CHAT_ACCESS_LEVELS,
  chatAccessDescription,
  chatAccessSupported,
  effectiveChatAccess,
  type ChatAccess,
} from "@/lib/chat-access"
import { cn } from "@/lib/utils"

/** Each level's icon, on the button and in its menu. */
const ICONS: Readonly<Record<ChatAccess, IconSvgElement>> = {
  plan: CheckListIcon,
  ask: BubbleChatQuestionIcon,
  edits: PencilEdit02Icon,
  auto: SecurityCheckIcon,
  full: Alert02Icon,
}

/**
 * Renders the access button and its menu.
 *
 * @param props.access - The chat's saved level. The button shows the one the
 *   provider will really run with, which is Ask first where it lacks this one.
 * @param props.className - Look of the button, shared with the ones beside it.
 */
export function ChatAccessMenu({
  provider,
  access,
  disabled = false,
  className,
  onChange,
}: {
  provider: AiProviderId
  access: ChatAccess
  disabled?: boolean
  className?: string
  onChange: (access: ChatAccess) => void
}) {
  const current = effectiveChatAccess(provider, access)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          className={cn(className, current === "full" && "text-warning")}
          title={`Access: ${CHAT_ACCESS_LABELS[current]}`}
        >
          <HugeiconsIcon
            icon={ICONS[current]}
            aria-hidden="true"
            className={cn("size-4 shrink-0", current !== "full" && "text-muted-foreground")}
          />
          <span className="sr-only">Access: </span>
          <span className="truncate">{CHAT_ACCESS_LABELS[current]}</span>
          <HugeiconsIcon
            icon={ArrowDown01Icon}
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-foreground"
          />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        collisionPadding={12}
        className="max-h-(--radix-dropdown-menu-content-available-height) w-[min(22rem,calc(100vw-1.5rem))] overflow-y-auto"
      >
        <DropdownMenuLabel>What the agent can do in this chat</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={current}
          onValueChange={(value) => onChange(value as ChatAccess)}
        >
          {CHAT_ACCESS_LEVELS.map((level) => (
            <DropdownMenuRadioItem
              key={level}
              value={level}
              disabled={!chatAccessSupported(provider, level)}
              className="items-start py-2"
            >
              <HugeiconsIcon
                icon={ICONS[level]}
                aria-hidden="true"
                className={cn(
                  "mt-0.5 size-4.5 shrink-0",
                  level === "full" ? "text-warning" : "text-muted-foreground"
                )}
              />
              <span className="min-w-0">
                <span className={cn("block font-medium", level === "full" && "text-warning")}>
                  {CHAT_ACCESS_LABELS[level]}
                </span>
                <span className="mt-0.5 block text-[13px] leading-snug text-muted-foreground">
                  {chatAccessDescription(provider, level)}
                </span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <p className="px-2.5 pt-1.5 pb-2 text-[13px] leading-snug text-muted-foreground">
          Starts with your next message. New chats start on the level in Settings.
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
