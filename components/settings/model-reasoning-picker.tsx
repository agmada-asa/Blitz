"use client"

/**
 * Picks an agent's model, reasoning effort and access level, for Settings and
 * a chat's options. Each choice is its own button:
 * - The model, with its provider's icon, opens a two-pane popover: favourites
 *   and providers on the left; search, models and older models on the right.
 * - The reasoning effort opens a menu of the levels the model supports.
 * - The access level, where the task has one, opens a menu of approval policies.
 */

import { providerAccessChoice } from "@/lib/provider-capabilities"
import { useCallback, useEffect, useMemo, useState } from "react"

import {
  ChevronDownIcon,
  ChevronRightIcon,
  LockIcon,
  ProviderIcon,
  SearchIcon,
  StarFilledIcon,
  StarOutlineIcon,
} from "@/components/ai/provider-icons"
import { useCachedProviderModels } from "@/components/ai/use-cached-provider-models"
import { useFavoriteModels } from "@/components/ai/use-favorite-models"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { CheckIcon } from "@/components/ui/icon"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  AI_PROVIDER_APPROVAL_POLICIES,
  AI_PROVIDER_OPTIONS,
  AUTO_AI_MODEL,
  getAiModelPickerOptions,
  getAiProviderOptionsForTask,
  getSupportedAiReasoningEffortsForProvider,
  isLegacyAiModelOption,
  matchesModelSearch,
  resolveAutoAiModel,
  type AiApprovalPolicy,
  type AiProviderModelOption,
  type AiProviderId,
  type AiReasoningEffort,
  type AiTask,
} from "@/lib/ai-model-settings"
import { saveProviderModels } from "@/lib/client/provider-model-cache"
import type { ProviderAvailability } from "@/lib/server/providers/types"
import { cn } from "@/lib/utils"

/** Props for the controlled model, reasoning, and access level picker. */
export type ModelReasoningPickerProps = {
  /** Provider integration currently selected for the task. */
  provider?: AiProviderId
  /** Task capability used to omit providers that cannot safely run this work. */
  task?: AiTask
  /** The model ID currently selected by the owning form. */
  model: string
  /** The reasoning level currently selected by the owning form. */
  reasoning: AiReasoningEffort
  /** Optional interactive chat access/approval policy currently selected. */
  accessPolicy?: AiApprovalPolicy
  /** Prevents opening or changing the picker while the owner is busy. */
  disabled?: boolean
  /** Receives the provider, model, and reasoning choice as one update. */
  onChange: (
    model: string,
    reasoning: AiReasoningEffort,
    provider: AiProviderId
  ) => void
  /** Receives an approval/access policy change when access level is shown. */
  onAccessPolicyChange?: (policy: AiApprovalPolicy) => void
  /** Whether to show the access policy selector (defaults to true when accessPolicy is provided). */
  showAccessPolicy?: boolean
  /** Names the task in the generated accessible label. */
  labelPrefix?: string
  /** Additional classes for the visible trigger bar container. */
  className?: string
  /**
   * Stretches the bar to its container's width and lets the model name use the
   * spare room, instead of capping the name at a fixed width.
   */
  fill?: boolean
  /** Accessible name for the combined control. */
  "aria-label"?: string
  /** Optional description reference for the combined control. */
  "aria-describedby"?: string
}

/** The buttons that open each choice. */
const TRIGGER =
  "flex h-10.5 min-w-0 cursor-pointer items-center gap-2 rounded-full bg-muted px-4 text-[15px] font-medium transition-colors outline-none hover:bg-[color-mix(in_oklch,var(--muted),var(--foreground)_6%)] focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none"

/** Formats a machine-readable effort value for the visible picker label. */
export function reasoningLabel(effort: AiReasoningEffort): string {
  if (effort === "default") return "Default"
  return effort === "xhigh"
    ? "Extra high"
    : `${effort.slice(0, 1).toUpperCase()}${effort.slice(1)}`
}

/** Returns the label for the adapter's actual access policy. */
export function accessPolicyLabel(policy: AiApprovalPolicy, provider: AiProviderId = "codex"): string {
  return providerAccessChoice(provider, policy).label
}

/** Describes enforced access without implying unsupported sandboxing or automatic review. */
export function accessPolicyDescription(policy: AiApprovalPolicy, provider: AiProviderId = "codex"): string {
  return providerAccessChoice(provider, policy).description
}

/** One model choice in the picker list, labelled with its provider. */
type EnrichedModel = {
  id: string
  label: string
  provider: AiProviderId
  providerLabel: string
  isLegacy: boolean
}

/**
 * Renders one model choice with its favorite toggle. The row and the star are
 * separate keyboard targets: Enter or Space on the row selects the model, and
 * on the star only toggles the favorite.
 */
function ModelRow({
  item,
  selected,
  favorite,
  onSelect,
  onToggleFavorite,
}: {
  item: EnrichedModel
  selected: boolean
  favorite: boolean
  onSelect: () => void
  onToggleFavorite: () => void
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") onSelect()
      }}
      className={cn(
        "group flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-[15px] transition-colors select-none",
        selected
          ? "bg-accent/80 font-medium text-accent-foreground"
          : "text-foreground hover:bg-muted/70"
      )}
    >
      <div className="min-w-0 flex-1 pr-2">
        <p className="truncate font-medium">{item.label}</p>
        <div className="mt-0.5 flex items-center gap-1.5 text-[13px] text-muted-foreground">
          <ProviderIcon provider={item.provider} className="size-3 shrink-0" />
          <span className="truncate">{item.providerLabel}</span>
        </div>
      </div>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          onToggleFavorite()
        }}
        // Keep Enter and Space on the star from also choosing the row's model.
        onKeyDown={(e) => e.stopPropagation()}
        className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-background/80 hover:text-foreground"
        title={favorite ? "Remove from favorites" : "Add to favorites"}
        aria-label={
          favorite ? `Unfavorite ${item.label}` : `Favorite ${item.label}`
        }
      >
        {favorite ? (
          <StarFilledIcon className="size-3.5 fill-amber-400 text-amber-400" />
        ) : (
          <StarOutlineIcon className="size-3.5 opacity-60 group-hover:opacity-100" />
        )}
      </button>
    </div>
  )
}

/**
 * Renders the choices as a row of buttons that wraps when there is no room.
 *
 * @param props - Controlled picker properties and event handlers.
 */
export function ModelReasoningPicker({
  provider = "codex",
  task,
  model,
  reasoning,
  accessPolicy,
  disabled = false,
  onChange,
  onAccessPolicyChange,
  showAccessPolicy = Boolean(accessPolicy && onAccessPolicyChange),
  labelPrefix = "Model",
  className,
  fill = false,
  "aria-label": ariaLabel,
  "aria-describedby": ariaDescribedBy,
}: ModelReasoningPickerProps) {
  const [modelPickerOpen, setModelPickerOpen] = useState(false)
  const [selectedRailTab, setSelectedRailTab] = useState<string>(provider)
  const [searchQuery, setSearchQuery] = useState("")
  const [legacyExpanded, setLegacyExpanded] = useState(false)
  const [availability, setAvailability] = useState<ProviderAvailability[]>([])
  const [availabilityError, setAvailabilityError] = useState(false)
  const [probe, setProbe] = useState(0)

  const { favorites, isFavorite, toggleFavorite } = useFavoriteModels()
  const cachedModels = useCachedProviderModels()

  /** Synchronizes rail selection and refreshes provider availability when opening the popover. */
  const handleOpenChange = (open: boolean): void => {
    setModelPickerOpen(open)
    if (open) {
      setSelectedRailTab(provider)
      setProbe((v) => v + 1)
      setSearchQuery("")
      setLegacyExpanded(false)
    }
  }

  // Probe provider health for setup guidance
  useEffect(() => {
    const controller = new AbortController()
    fetch("/api/providers", { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Provider check failed")
        return response.json() as Promise<ProviderAvailability[]>
      })
      .then((providers) => {
        setAvailability(providers)
        setAvailabilityError(false)
        saveProviderModels(providers)
      })
      .catch(() => {
        if (!controller.signal.aborted) setAvailabilityError(true)
      })
    return () => controller.abort()
  }, [probe])

  const providerOptions = task
    ? getAiProviderOptionsForTask(task)
    : AI_PROVIDER_OPTIONS

  /**
   * Returns a provider's live model catalogue from the latest probe. Until the
   * first probe returns, the last cached catalogue stands in so the picker does
   * not fall back to Blitz's built-in list.
   */
  const providerCatalog = useCallback(
    (providerId: AiProviderId) =>
      availability.length
        ? availability.find((item) => item.providerId === providerId)?.models
        : cachedModels[providerId],
    [availability, cachedModels]
  )

  /** Converts a provider's catalogue into the shared picker option shape. */
  const runtimeModelOptions = useCallback(
    (
      providerId: AiProviderId
    ): readonly AiProviderModelOption[] | undefined => {
      const models = providerCatalog(providerId)
      return models?.map((option) => ({
        id: option.id,
        label: option.label,
        reasoningEfforts:
          option.reasoningEfforts ??
          (option.reasoningEffort ? [option.reasoningEffort] : ["default"]),
        ...(option.inputModalities
          ? { inputModalities: option.inputModalities }
          : {}),
      }))
    },
    [providerCatalog]
  )

  const modelOptions = useMemo(
    () =>
      getAiModelPickerOptions(provider, model, runtimeModelOptions(provider)),
    [provider, model, runtimeModelOptions]
  )

  /**
   * The model shown as chosen. A task nobody has picked a model for runs on
   * Blitz's default tiering (Sonnet or Terra, else Haiku or Luna), so it shows
   * the model that tiering settles on for this account's catalogue right now.
   */
  const shownModel = useMemo(
    () =>
      model === AUTO_AI_MODEL
        ? resolveAutoAiModel(provider, reasoning, providerCatalog(provider))
            .model
        : model,
    [provider, model, reasoning, providerCatalog]
  )

  const selectedModel = modelOptions.find((option) => option.id === shownModel)
  const selectedModelLabel =
    selectedModel?.label ??
    (shownModel === "default" ? "Provider default" : shownModel)
  const selectedProviderLabel =
    AI_PROVIDER_OPTIONS.find((option) => option.id === provider)?.label ??
    provider

  const supportedReasoningEfforts = useMemo(
    () =>
      getSupportedAiReasoningEffortsForProvider(
        provider,
        model,
        runtimeModelOptions(provider)
      ),
    [provider, model, runtimeModelOptions]
  )

  const selectedReasoningLabel = reasoningLabel(reasoning)

  const supportedAccessPolicies = useMemo(() => {
    return AI_PROVIDER_APPROVAL_POLICIES[provider] ?? ["never"]
  }, [provider])

  /** Commits a model, its provider, and a compatible reasoning level as one selection. */
  const handleSelectModel = (
    chosenProvider: AiProviderId,
    chosenModelId: string
  ): void => {
    if (disabled) return
    // Choosing the model the default tiering already shows changes nothing, so
    // the task keeps its fallback to a cheaper tier instead of pinning it.
    if (chosenProvider === provider && chosenModelId === shownModel) {
      setModelPickerOpen(false)
      return
    }
    const nextEfforts = getSupportedAiReasoningEffortsForProvider(
      chosenProvider,
      chosenModelId,
      runtimeModelOptions(chosenProvider)
    )
    const nextReasoning = nextEfforts.includes(reasoning)
      ? reasoning
      : (nextEfforts[0] ?? "medium")

    onChange(chosenModelId, nextReasoning, chosenProvider)
    setModelPickerOpen(false)
  }

  // Aggregate models for the right panel based on selected rail tab
  const displayedModels: EnrichedModel[] = useMemo(() => {
    if (selectedRailTab === "favorites") {
      // Gather favorited models from all available task providers
      const all: EnrichedModel[] = []
      for (const p of providerOptions) {
        // Only pass the active model to its owning provider so foreign providers do not inherit it as a saved model
        const activeModelForProvider = p.id === provider ? model : ""
        const opts = getAiModelPickerOptions(
          p.id,
          activeModelForProvider,
          runtimeModelOptions(p.id)
        )
        for (const opt of opts) {
          if (
            favorites.includes(opt.id) &&
            !all.some(
              (existing) => existing.id === opt.id && existing.provider === p.id
            )
          ) {
            all.push({
              id: opt.id,
              label: opt.label,
              provider: p.id,
              providerLabel: p.label,
              isLegacy: isLegacyAiModelOption(p.id, opt),
            })
          }
        }
      }
      return all.filter((m) =>
        matchesModelSearch(searchQuery, [m.label, m.id, m.providerLabel])
      )
    }

    // Provider-specific view
    const pId = selectedRailTab as AiProviderId
    const pOpt = AI_PROVIDER_OPTIONS.find((o) => o.id === pId)
    const opts = getAiModelPickerOptions(
      pId,
      pId === provider ? model : "",
      runtimeModelOptions(pId)
    )
    const enriched = opts.map((opt) => ({
      id: opt.id,
      label: opt.label,
      provider: pId,
      providerLabel: pOpt?.label ?? pId,
      isLegacy: isLegacyAiModelOption(pId, opt),
    }))

    return enriched.filter((m) =>
      matchesModelSearch(searchQuery, [m.label, m.id])
    )
  }, [
    selectedRailTab,
    providerOptions,
    provider,
    model,
    favorites,
    searchQuery,
    runtimeModelOptions,
  ])

  const modernModels = useMemo(
    () => displayedModels.filter((m) => !m.isLegacy),
    [displayedModels]
  )

  const legacyModels = useMemo(
    () => displayedModels.filter((m) => m.isLegacy),
    [displayedModels]
  )

  const selectedModelIsLegacy = legacyModels.some(
    (item) => item.id === shownModel && item.provider === provider
  )
  const showLegacyModels = legacyExpanded || selectedModelIsLegacy

  /** Renders one list row bound to this picker's selection and favorites. */
  const renderModelRow = (item: EnrichedModel) => (
    <ModelRow
      key={`${item.provider}:${item.id}`}
      item={item}
      selected={item.id === shownModel && item.provider === provider}
      favorite={isFavorite(item.id)}
      onSelect={() => handleSelectModel(item.provider, item.id)}
      onToggleFavorite={() => toggleFavorite(item.id)}
    />
  )

  const accessibleLabel = `${labelPrefix} ${selectedProviderLabel}, ${selectedModelLabel}, ${selectedReasoningLabel} reasoning${
    accessPolicy
      ? `, ${accessPolicyLabel(accessPolicy, provider)} access`
      : ""
  }`

  return (
    <div
      aria-label={ariaLabel ?? accessibleLabel}
      aria-describedby={ariaDescribedBy}
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-2 text-foreground select-none",
        fill && "w-full",
        disabled && "pointer-events-none opacity-60",
        className
      )}
    >
      {/* 1. Model trigger and popover */}
      <Popover open={modelPickerOpen} onOpenChange={handleOpenChange}>
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={disabled}
            className={TRIGGER}
            title={`${selectedProviderLabel}: ${selectedModelLabel}`}
          >
            <ProviderIcon provider={provider} className="size-4 shrink-0" />
            <span className={cn("truncate", !fill && "max-w-44")}>
              {selectedModelLabel}
            </span>
            <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          sideOffset={6}
          className="w-[min(360px,calc(100vw-1.5rem))] overflow-hidden rounded-2xl p-0"
        >
          <div className="flex h-[380px]">
            {/* Left Rail */}
            <div className="flex w-12 shrink-0 flex-col items-center gap-1 border-r border-border/50 bg-muted/20 py-2.5">
              {/* Favorites Tab */}
              <button
                type="button"
                onClick={() => setSelectedRailTab("favorites")}
                title="Favorites"
                aria-label="Favorites tab"
                className={cn(
                  "relative flex h-9 w-9 items-center justify-center rounded-md transition-colors",
                  selectedRailTab === "favorites"
                    ? "bg-accent/50 text-amber-400"
                    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                )}
              >
                <StarFilledIcon className="size-4" />
                {selectedRailTab === "favorites" ? (
                  <span className="absolute top-1/2 right-0 h-4.5 w-0.5 -translate-y-1/2 rounded-l-full bg-brand" />
                ) : null}
              </button>

              <div className="my-1 h-px w-6 bg-border/40" />

              {/* Provider Tabs */}
              {providerOptions.map((opt) => {
                const isSelected = selectedRailTab === opt.id
                const providerState = availability.find(
                  (item) => item.providerId === opt.id
                )
                const isAvailable =
                  availabilityError ||
                  (providerState?.available !== false &&
                    providerState?.authenticated !== false)
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setSelectedRailTab(opt.id)
                    }}
                    title={opt.label}
                    aria-label={`${opt.label} models`}
                    disabled={!isAvailable}
                    className={cn(
                      "relative flex h-9 w-9 items-center justify-center rounded-md transition-colors",
                      !isAvailable && "cursor-not-allowed opacity-40",
                      isSelected
                        ? "bg-accent/50 text-foreground"
                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                    )}
                  >
                    <ProviderIcon provider={opt.id} className="size-4" />
                    {isSelected ? (
                      <span className="absolute top-1/2 right-0 h-4.5 w-0.5 -translate-y-1/2 rounded-l-full bg-brand" />
                    ) : null}
                  </button>
                )
              })}
            </div>

            {/* Right Main Content */}
            <div className="flex min-w-0 flex-1 flex-col">
              {/* Search Bar */}
              <div className="flex items-center gap-2 border-b border-border/50 px-3 py-2.5">
                <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <input
                  type="text"
                  placeholder="Search models"
                  aria-label="Search models"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full bg-transparent text-base outline-none md:text-[15px] placeholder:text-muted-foreground/70"
                  autoFocus
                />
                {searchQuery ? (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="p-0.5 text-xs text-muted-foreground hover:text-foreground"
                    title="Clear search"
                  >
                    ✕
                  </button>
                ) : null}
              </div>

              {/* Models List */}
              <div className="flex-1 space-y-1 overflow-y-auto p-1.5">
                {displayedModels.length === 0 ? (
                  <div className="px-4 py-12 text-center">
                    {selectedRailTab === "favorites" ? (
                      <>
                        <StarOutlineIcon className="mx-auto mb-2 size-7 text-muted-foreground/40" />
                        <p className="text-[15px] font-medium text-foreground">
                          No favorite models
                        </p>
                        <p className="mt-1 text-sm text-muted-foreground">
                          Star any model to quickly access it from this tab.
                        </p>
                      </>
                    ) : (
                      <>
                        <SearchIcon className="mx-auto mb-2 size-7 text-muted-foreground/40" />
                        <p className="text-[15px] font-medium text-foreground">
                          No models match &ldquo;{searchQuery}&rdquo;
                        </p>
                      </>
                    )}
                  </div>
                ) : (
                  <>
                    {/* Modern / Curated Models */}
                    {modernModels.map(renderModelRow)}

                    {/* Collapsible Legacy Models Section */}
                    {legacyModels.length > 0 ? (
                      <div className="pt-1">
                        {searchQuery ? (
                          legacyModels.map(renderModelRow)
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => setLegacyExpanded((v) => !v)}
                              className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[15px] transition-colors hover:bg-muted/50"
                            >
                              <span className="font-medium">
                                Older models ({legacyModels.length})
                              </span>
                              <ChevronRightIcon
                                className={cn(
                                  "size-3.5 text-muted-foreground transition-transform",
                                  showLegacyModels && "rotate-90"
                                )}
                              />
                            </button>
                            {showLegacyModels ? (
                              <div className="mt-1 ml-2 space-y-0.5 border-l border-border/40 pl-1.5">
                                {legacyModels.map(renderModelRow)}
                              </div>
                            ) : null}
                          </>
                        )}
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            </div>
          </div>
        </PopoverContent>
      </Popover>

      {/* 2. Reasoning Effort Trigger & Dropdown */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            disabled={disabled || supportedReasoningEfforts.length <= 1}
            className={TRIGGER}
            title={`Reasoning: ${selectedReasoningLabel}`}
          >
            <span className="truncate">
              {selectedReasoningLabel}
            </span>
            {supportedReasoningEfforts.length > 1 ? (
              <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
            ) : null}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="center" className="w-44">
          <DropdownMenuLabel>Reasoning effort</DropdownMenuLabel>
          {supportedReasoningEfforts.map((effort) => (
            <DropdownMenuItem
              key={effort}
              onSelect={() => onChange(model, effort, provider)}
              className="justify-between"
            >
              <span>{reasoningLabel(effort)}</span>
              {effort === reasoning ? (
                <CheckIcon aria-hidden="true" className="text-brand" />
              ) : null}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      {/* 3. Access Level Trigger & Dropdown (When shown) */}
      {showAccessPolicy && accessPolicy && onAccessPolicyChange ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              disabled={disabled || supportedAccessPolicies.length <= 1}
              className={TRIGGER}
              title={`Access level: ${accessPolicyLabel(accessPolicy, provider)}`}
            >
              <LockIcon className="size-4 shrink-0 text-muted-foreground" />
              <span className="truncate">
                {accessPolicyLabel(accessPolicy, provider)}
              </span>
              {supportedAccessPolicies.length > 1 ? (
                <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
              ) : null}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-72">
            <DropdownMenuLabel>Access level</DropdownMenuLabel>
            {supportedAccessPolicies.map((policy) => (
              <DropdownMenuItem
                key={policy}
                onSelect={() => onAccessPolicyChange(policy)}
                className="justify-between py-2"
              >
                <div className="min-w-0 pr-2">
                  <p className="font-medium">
                    {accessPolicyLabel(policy, provider)}
                  </p>
                  <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground">
                    {accessPolicyDescription(policy, provider)}
                  </p>
                </div>
                {policy === accessPolicy ? (
                  <CheckIcon
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-brand"
                  />
                ) : null}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  )
}
