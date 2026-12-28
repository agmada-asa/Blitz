"use client"

/**
 * Lets learners choose the saved model and reasoning level for replies, and the chat's access level,
 * without leaving chat.
 *
 * The model and reasoning level are one choice for every chat, saved here. The access level belongs
 * to the chat, which owns and saves it. The boxes that ask for a lab or a mock exam use this too, for
 * the model that makes each, which has no access level to choose.
 */

import { useEffect, useState } from "react"
import { useMutation, useQuery } from "convex/react"

import { useCachedProviderModels } from "@/components/ai/use-cached-provider-models"
import { ChatAccessMenu } from "@/components/chat/chat-access-menu"
import { ModelReasoningPicker, TRIGGER } from "@/components/settings/model-reasoning-picker"
import { api } from "@/convex/_generated/api"
import {
  AUTO_AI_MODEL,
  DEFAULT_AI_MODEL_SETTINGS,
  getAiModelPickerOptions,
  resolveAiTaskSelection,
  resolveAutoAiModel,
  validateAiModelSettings,
  type AiModelSettings,
  type AiProviderId,
  type AiReasoningEffort,
} from "@/lib/ai-model-settings"
import type { ChatAccess } from "@/lib/chat-access"

/** What the chosen model does: answers in chats and lessons, makes labs, or writes practice questions and exams. */
export type PickerTask = "reply" | "lab" | "cardGeneration"

/** What each task's picker is called. */
const PICKER_LABELS: Record<PickerTask, string> = {
  reply: "Reply model",
  lab: "Lab model",
  cardGeneration: "Question model",
}

/** The settings one task's choice is saved in. */
function choiceFor(
  task: PickerTask,
  provider: AiProviderId,
  model: string,
  effort: AiReasoningEffort
): Partial<AiModelSettings> {
  if (task === "lab") return { labProvider: provider, labModel: model, labEffort: effort }
  if (task === "cardGeneration")
    return { cardGenerationProvider: provider, cardGenerationModel: model, cardGenerationEffort: effort }
  return { replyProvider: provider, replyModel: model, replyEffort: effort }
}

/** Options that let a parent lock the picker and track in-flight saves. */
type ReplyModelPickerProps = {
  /** Which saved choice to show and change. */
  task?: PickerTask
  /** Provider the chat stays on, which decides the levels it has; a new chat uses the one chosen here. */
  chatProvider?: AiProviderId
  /** The chat's access level; without one, as while the chat loads, it isn't shown. */
  access?: ChatAccess
  /** Changes the chat's access level. */
  onAccessChange?: (access: ChatAccess) => void
  /** Prevents changing settings; replies already running keep the settings they started with. */
  disabled?: boolean
  /** Notifies the parent composer when an asynchronous save operation is running. */
  onSaveStateChange?: (saving: boolean) => void
}

/**
 * Loads the saved reply configuration before rendering its compact controls.
 *
 * @param props - Disabled state and save state callbacks.
 * @returns The reply model picker editor or a loading indicator.
 */
export function ReplyModelPicker({
  task = "reply",
  chatProvider,
  access,
  onAccessChange,
  disabled = false,
  onSaveStateChange,
}: ReplyModelPickerProps) {
  const savedSettings = useQuery(api.settings.get)
  if (savedSettings === undefined)
    return (
      <p role="status" className="px-3 py-1 text-xs text-muted-foreground">
        Loading model…
      </p>
    )

  return (
    <ReplyModelPickerEditor
      key={JSON.stringify(savedSettings ?? DEFAULT_AI_MODEL_SETTINGS)}
      initialSettings={{ ...(savedSettings ?? DEFAULT_AI_MODEL_SETTINGS) }}
      task={task}
      chatProvider={chatProvider}
      access={access}
      onAccessChange={onAccessChange}
      disabled={disabled}
      onSaveStateChange={onSaveStateChange}
    />
  )
}

/** Names the model a task uses next, such as "Sonnet 5", for the button that opens its options. */
export function ReplyModelName({ task = "reply" }: { task?: PickerTask }) {
  const savedSettings = useQuery(api.settings.get)
  const cachedModels = useCachedProviderModels()
  if (savedSettings === undefined) return <span>Model</span>
  const settings = savedSettings ?? DEFAULT_AI_MODEL_SETTINGS
  const { providerId: provider, model: chosen, effort } = resolveAiTaskSelection(settings, task)
  const catalog = cachedModels[provider]
  const automatic = chosen === AUTO_AI_MODEL
  // Until one is picked, the reply runs on whichever model Blitz's default
  // settles on. That depends on the account, so it has no name before its models are known.
  if (automatic && !catalog?.length) return <span className="truncate">Default model</span>
  const model = automatic
    ? resolveAutoAiModel(provider, effort, catalog ?? []).model
    : chosen
  const label =
    catalog?.find((option) => option.id === model)?.label ??
    getAiModelPickerOptions(provider, model).find((option) => option.id === model)?.label ??
    model
  return (
    <span className="truncate">
      {label === "default" ? "Default model" : label.replace(/^Claude /, "").replace(/ \(saved model\)$/, "")}
    </span>
  )
}

/** Saves an optimistic selection for one task while preserving settings for the others. */
function ReplyModelPickerEditor({
  initialSettings,
  task,
  chatProvider,
  access,
  onAccessChange,
  disabled,
  onSaveStateChange,
}: Omit<ReplyModelPickerProps, "task" | "disabled"> & {
  initialSettings: AiModelSettings
  task: PickerTask
  disabled: boolean
}) {
  const saveSettings = useMutation(api.settings.save)
  const [draft, setDraft] = useState<AiModelSettings>(initialSettings)
  const [isSaving, setIsSaving] = useState(false)
  const [feedback, setFeedback] = useState("")

  useEffect(() => () => onSaveStateChange?.(false), [onSaveStateChange])

  /** Updates local and parent saving state together so a reply cannot start on stale settings. */
  const setSaving = (saving: boolean): void => {
    setIsSaving(saving)
    onSaveStateChange?.(saving)
  }

  /** Validates and saves an updated reply selection while retaining all other task settings. */
  const persist = async (next: AiModelSettings): Promise<void> => {
    if (disabled || isSaving) return
    setDraft(next)
    setFeedback("")
    setSaving(true)
    try {
      const saved = await saveSettings(validateAiModelSettings(next))
      setDraft(saved)
    } catch {
      setDraft(initialSettings)
      setFeedback("Could not save the model. Try again.")
    } finally {
      setSaving(false)
    }
  }

  /** Saves a provider, model, and reasoning choice as the task's configuration. */
  const selectModelAndReasoning = (
    model: string,
    effort: AiReasoningEffort,
    provider: AiProviderId
  ): void => {
    void persist({ ...draft, ...choiceFor(task, provider, model, effort) })
  }

  const current = resolveAiTaskSelection(draft, task)
  const currentProvider = current.providerId

  const isDisabled = disabled || isSaving

  return (
    <div className="flex min-w-0 items-center">
      <ModelReasoningPicker
        task={task}
        provider={currentProvider}
        model={current.model}
        reasoning={current.effort}
        disabled={isDisabled}
        labelPrefix={PICKER_LABELS[task]}
        fill
        onChange={selectModelAndReasoning}
      >
        {access && onAccessChange ? (
          <ChatAccessMenu
            provider={chatProvider ?? currentProvider}
            access={access}
            disabled={isDisabled}
            className={TRIGGER}
            onChange={onAccessChange}
          />
        ) : null}
      </ModelReasoningPicker>
      <span aria-live="polite" className="sr-only">
        {isSaving ? "Saving model" : feedback}
      </span>
    </div>
  )
}
