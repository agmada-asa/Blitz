"use client"

/**
 * The walkthrough's choice of the access level new chats start with. It is the
 * same saved setting as **New chats start with** in Settings › AI, with every
 * level's meaning on show for someone seeing them for the first time.
 */

import { useState } from "react"
import { useMutation, useQuery } from "convex/react"

import { ChatAccessIcon, newChatAccessDetail } from "@/components/chat/chat-access-level"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { api } from "@/convex/_generated/api"
import { DEFAULT_AI_MODEL_SETTINGS, resolveAiProvider } from "@/lib/ai-model-settings"
import {
  CHAT_ACCESS_LABELS,
  CHAT_ACCESS_LEVELS,
  defaultChatAccess,
  type ChatAccess,
} from "@/lib/chat-access"
import { cn } from "@/lib/utils"

/**
 * Lists the levels with the current one picked, and saves another as soon as
 * it is pressed. Leaving it alone saves nothing.
 */
export function NewChatAccessChoice() {
  const settings = useQuery(api.settings.get)
  const saveAccess = useMutation(api.settings.setChatAccess).withOptimisticUpdate(
    (store, { access }) => {
      const saved = store.getQuery(api.settings.get, {})
      if (saved === undefined) return
      store.setQuery(api.settings.get, {}, { ...(saved ?? DEFAULT_AI_MODEL_SETTINGS), chatAccess: access })
    }
  )
  const [error, setError] = useState("")
  const loading = settings === undefined
  const current = loading ? null : defaultChatAccess(settings)
  const provider = resolveAiProvider(settings ?? DEFAULT_AI_MODEL_SETTINGS, "replyProvider")

  return (
    <div>
      <RadioGroup
        aria-label="New chats start with"
        // Always controlled: nothing is picked until the saved level loads.
        value={current ?? ""}
        disabled={loading}
        onValueChange={(value) => {
          setError("")
          saveAccess({ access: value as ChatAccess }).catch(() =>
            setError("This couldn't be saved. Try again.")
          )
        }}
        className="gap-2"
      >
        {CHAT_ACCESS_LEVELS.map((level) => (
          <label
            key={level}
            className={cn(
              "flex cursor-pointer items-start gap-3 rounded-2xl border border-border px-3.5 py-2 transition-colors sm:py-2.5 hover:bg-muted/60",
              current === level && "border-brand bg-brand/[0.09] hover:bg-brand/[0.09]"
            )}
          >
            <ChatAccessIcon
              access={level}
              className={cn(
                "mt-0.5 size-5 shrink-0",
                level === "full" ? "text-warning" : "text-muted-foreground"
              )}
            />
            <span className="min-w-0 flex-1">
              <span className={cn("block text-base font-medium", level === "full" && "text-warning")}>
                {CHAT_ACCESS_LABELS[level]}
              </span>
              <span className="block text-sm leading-snug text-muted-foreground">
                {newChatAccessDetail(provider, level)}
              </span>
            </span>
            <RadioGroupItem
              value={level}
              className="mt-0.5 size-5 data-[state=checked]:border-brand data-[state=checked]:bg-brand [&_[data-slot=radio-group-indicator]>span]:bg-background"
            />
          </label>
        ))}
      </RadioGroup>
      <p role="alert" className={cn("text-[15px] text-destructive", error && "pt-3")}>
        {error}
      </p>
    </div>
  )
}
