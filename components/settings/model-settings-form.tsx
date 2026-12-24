"use client"

/** Owns the saved model, reasoning and access choices for each AI task in Blitz. */

import { useState } from "react"
import { useMutation, useQuery } from "convex/react"

import { SectionHeading } from "@/components/page-container"
import { ModelReasoningPicker } from "@/components/settings/model-reasoning-picker"
import { SETTING_SELECT, SettingList, SettingRow } from "@/components/settings/setting-row"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { api } from "@/convex/_generated/api"
import {
  AI_PROVIDER_APPROVAL_POLICIES,
  AI_PROVIDER_OPTIONS,
  DEFAULT_AI_MODEL_SETTINGS,
  resolveAiTaskSelection,
  resolveProviderApprovalPolicy,
  validateAiModelSettings,
  validateAiTaskProviders,
  type AiApprovalPolicy,
  type AiModelField,
  type AiModelSettings,
  type AiProviderField,
  type AiProviderModelCatalogs,
  type AiReasoningField,
  type AiTask,
} from "@/lib/ai-model-settings"
import { fetchProviders } from "@/lib/client/read-providers"
import { providerAccessChoice } from "@/lib/provider-capabilities"
import { cn } from "@/lib/utils"

/** One user-facing AI setting and the task it controls. */
const MODEL_FIELDS: Array<{
  task: AiTask
  providerField: AiProviderField
  modelField: AiModelField
  effortField: AiReasoningField
  label: string
  description: string
}> = [
  {
    task: "reply",
    providerField: "replyProvider",
    modelField: "replyModel",
    effortField: "replyEffort",
    label: "Lessons and chat",
    description: "Teaches your units and answers questions.",
  },
  {
    task: "cardGeneration",
    providerField: "cardGenerationProvider",
    modelField: "cardGenerationModel",
    effortField: "cardGenerationEffort",
    label: "Practice questions",
    description: "Writes questions, cards and exams.",
  },
  {
    task: "lab",
    providerField: "labProvider",
    modelField: "labModel",
    effortField: "labEffort",
    label: "Labs",
    description: "Builds the labs you ask for on a project's Labs tab.",
  },
  {
    task: "research",
    providerField: "researchProvider",
    modelField: "researchModel",
    effortField: "researchEffort",
    label: "Finding sources",
    description: "Searches the web, and writes audiobooks and podcasts.",
  },
]

/** Added to the Labs description until a model is picked for them. */
const LABS_FOLLOW_CHAT = "Same as Lessons and chat until you choose."

/** The two sections of the form; a failed save is shown in the one that was changed. */
type FormSection = "models" | "access"

/** Renders the Models and Access in chat sections once the saved choices have loaded. */
export function ModelSettingsForm() {
  const savedSettings = useQuery(api.settings.get)
  if (savedSettings === undefined) return <ModelSettingsLoading />

  return (
    <ModelSettingsEditor
      key={JSON.stringify(savedSettings ?? DEFAULT_AI_MODEL_SETTINGS)}
      initialSettings={{ ...(savedSettings ?? DEFAULT_AI_MODEL_SETTINGS) }}
    />
  )
}

/**
 * Checks every task's agent and model against the providers' setup.
 *
 * @param settings - The configuration about to be saved.
 * @param mode - `fresh` to check the providers again first.
 * @returns The configuration, validated against their model catalogues.
 * @throws With a learner-facing message when an agent or model isn't available.
 */
async function checkAgents(settings: AiModelSettings, mode: "" | "fresh" = ""): Promise<AiModelSettings> {
  const availability = await fetchProviders(mode).then(
    (read) => read.providers,
    () => {
      throw new Error("Your agents couldn't be checked. Try again.")
    }
  )
  for (const { task } of MODEL_FIELDS) {
    const { providerId } = resolveAiTaskSelection(settings, task)
    const provider = availability.find((item) => item.providerId === providerId)
    if (!provider?.available || provider.authenticated === false) {
      // Every task's agent is checked, so name the one that isn't ready.
      const name = AI_PROVIDER_OPTIONS.find((option) => option.id === providerId)?.label ?? providerId
      throw new Error(`${name}: ${provider?.message ?? "Couldn't be checked. Try again."}`)
    }
  }
  const modelCatalogs: AiProviderModelCatalogs = {}
  for (const provider of availability) {
    if (provider.models?.length) modelCatalogs[provider.providerId] = provider.models
  }
  return validateAiModelSettings(settings, modelCatalogs)
}

/**
 * Edits one stable settings snapshot and saves each change as it is made, as
 * one complete configuration. Controls are disabled while a save runs, so
 * changes never overlap. A failed save keeps the learner's choice on screen
 * with the reason and a retry.
 */
function ModelSettingsEditor({ initialSettings }: { initialSettings: AiModelSettings }) {
  const saveSettings = useMutation(api.settings.save)
  const [draft, setDraft] = useState<AiModelSettings>(initialSettings)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState("")
  const [changed, setChanged] = useState<FormSection>("models")

  /** Shows a change at once and saves it. */
  const change = (section: FormSection, next: AiModelSettings): void => {
    setChanged(section)
    setDraft(next)
    void save(next)
  }

  /** Validates the complete configuration, then persists it in one Convex mutation. */
  const save = async (next: AiModelSettings): Promise<void> => {
    if (isSaving) return
    setIsSaving(true)
    setError("")
    try {
      const settings = validateAiModelSettings(next)
      validateAiTaskProviders(settings)
      // The server's last answer is enough to accept, as each turn checks its
      // agent and model again. It could refuse one just signed in, so only a
      // new check may refuse.
      const checked = await checkAgents(settings).catch(() => checkAgents(settings, "fresh"))
      setDraft(await saveSettings(checked))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "This couldn't be saved. Try again.")
    } finally {
      setIsSaving(false)
    }
  }

  /** Shows a running or failed save in the section that was changed. */
  const saveState = (section: FormSection) => (
    <div aria-live="polite">
      {changed !== section ? null : isSaving ? (
        <p className="pt-3 text-[15px] text-muted-foreground">Saving</p>
      ) : error ? (
        <div className="flex flex-wrap items-center gap-3 pt-3">
          <p className="min-w-0 flex-1 text-[15px] text-destructive">{error}</p>
          <Button type="button" variant="secondary" size="pill-sm" onClick={() => void save(draft)}>
            Try again
          </Button>
        </div>
      ) : null}
    </div>
  )

  return (
    <>
      <section aria-labelledby="models-heading">
        <SectionHeading id="models-heading">Models</SectionHeading>
        <SettingList>
          {MODEL_FIELDS.map(({ task, providerField, modelField, effortField, label, description }) => {
            const descriptionId = `ai-model-${modelField}-description`
            const selection = resolveAiTaskSelection(draft, task)
            const detail = draft[modelField] ? description : `${description} ${LABS_FOLLOW_CHAT}`
            return (
              <SettingRow key={modelField} title={label} detail={detail} detailId={descriptionId} stack>
                <ModelReasoningPicker
                  task={task}
                  provider={selection.providerId}
                  model={selection.model}
                  reasoning={selection.effort}
                  disabled={isSaving}
                  labelPrefix={label}
                  aria-describedby={descriptionId}
                  className="shrink-0"
                  onChange={(model, reasoning, provider) =>
                    change("models", {
                      ...draft,
                      [providerField]: provider,
                      [modelField]: model,
                      [effortField]: reasoning,
                    })
                  }
                />
              </SettingRow>
            )
          })}
        </SettingList>
        {saveState("models")}
      </section>
      <section aria-labelledby="access-heading">
        <SectionHeading id="access-heading" className="mb-0">
          Access in chat
        </SectionHeading>
        <p className="mb-1.5 text-base text-pretty text-muted-foreground">
          What each agent may do in a chat. Its other work always has restricted access.
        </p>
        <SettingList>
          {AI_PROVIDER_OPTIONS.map((provider) => {
            const policy = resolveProviderApprovalPolicy(draft, provider.id)
            const policies = AI_PROVIDER_APPROVAL_POLICIES[provider.id]
            return (
              <SettingRow
                key={provider.id}
                title={provider.label}
                // The choice says enough on its own, except the one that removes every check.
                detail={policy === "full-access" ? providerAccessChoice(provider.id, policy).description : null}
                detailId={`access-${provider.id}-detail`}
                stack
              >
                <Select
                  value={policy}
                  disabled={isSaving || policies.length === 1}
                  onValueChange={(value) =>
                    change("access", {
                      ...draft,
                      providerApprovalPolicies: {
                        ...draft.providerApprovalPolicies,
                        [provider.id]: value as AiApprovalPolicy,
                      },
                    })
                  }
                >
                  <SelectTrigger
                    aria-label={`Access for ${provider.label}`}
                    aria-describedby={`access-${provider.id}-detail`}
                    className={cn(SETTING_SELECT, "shrink-0 sm:w-56")}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {policies.map((option) => (
                      <SelectItem key={option} value={option}>
                        {providerAccessChoice(provider.id, option).label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </SettingRow>
            )
          })}
        </SettingList>
        {saveState("access")}
      </section>
    </>
  )
}

/** Holds the Models section's place while the saved choices load. */
function ModelSettingsLoading() {
  return (
    <section aria-busy="true" aria-label="Models">
      <SectionHeading>Models</SectionHeading>
      <SettingList>
        {MODEL_FIELDS.map(({ modelField, label, description }) => (
          <SettingRow key={modelField} title={label} detail={description} stack>
            <Skeleton className="h-10.5 w-56 rounded-full" />
          </SettingRow>
        ))}
      </SettingList>
    </section>
  )
}
