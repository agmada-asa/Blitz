/** Defines task-specific provider, model, and reasoning settings shared by Blitz. */

/** Provider integrations Blitz can route local AI work through. */
export const AI_PROVIDER_IDS = [
  "codex",
  "claude-code",
  "opencode",
  "antigravity",
] as const

/** Stable identifier for one local provider integration. */
export type AiProviderId = (typeof AI_PROVIDER_IDS)[number]

/** Approval modes that the local adapters can enforce. `never` denies approval requests; it does not bypass checks. */
export type AiApprovalPolicy =
  | "untrusted"
  | "on-request"
  | "never"
  | "full-access"

/**
 * Per-provider native access choices, ordered from least to most dangerous for
 * the user from top to bottom. `full-access` is an adapter mode, not a Codex
 * approval policy, and is therefore only exposed where the provider supports
 * an explicit bypass mode.
 */
export const AI_PROVIDER_APPROVAL_POLICIES: Readonly<
  Record<AiProviderId, readonly AiApprovalPolicy[]>
> = {
  // The chat-facing Codex access menu combines its sandbox and approval
  // controls into the three choices users see in the host application.
  codex: ["on-request", "untrusted", "full-access"],
  "claude-code": ["never", "on-request", "full-access"],
  opencode: ["never", "on-request", "full-access"],
  antigravity: ["never", "on-request", "full-access"],
}

/** Validates persisted policies and fills legacy records with conservative defaults. */
export function validateProviderApprovalPolicies(
  policies: Partial<Record<AiProviderId, string>> = {}
): Record<AiProviderId, AiApprovalPolicy> {
  const result = {} as Record<AiProviderId, AiApprovalPolicy>
  for (const provider of AI_PROVIDER_IDS) {
    const policy =
      policies[provider] ?? AI_PROVIDER_APPROVAL_POLICIES[provider][0]
    if (
      !AI_PROVIDER_APPROVAL_POLICIES[provider].includes(
        policy as AiApprovalPolicy
      )
    )
      throw new Error(`Approval policy is not supported by ${provider}`)
    result[provider] = policy as AiApprovalPolicy
  }
  return result
}

/** Resolves the provider policy for interactive chat; background jobs always deny approvals. */
export function resolveProviderApprovalPolicy(
  settings: AiModelSettings | null | undefined,
  provider: AiProviderId
): AiApprovalPolicy {
  return validateProviderApprovalPolicies(settings?.providerApprovalPolicies)[
    provider
  ]
}

/** Labels and setup guidance shown when a provider is selected in settings. */
export type AiProviderOption = {
  readonly id: AiProviderId
  readonly label: string
  readonly description: string
}

/** Provider choices shown in the shared settings and chat pickers. */
export const AI_PROVIDER_OPTIONS: readonly AiProviderOption[] = [
  {
    id: "codex",
    label: "Codex",
    description: "Blitz's built-in local assistant runtime.",
  },
  {
    id: "claude-code",
    label: "Claude Code",
    description: "Use a local Claude Code installation.",
  },
  {
    id: "opencode",
    label: "OpenCode",
    description: "Use a local OpenCode ACP installation.",
  },
  {
    id: "antigravity",
    label: "Antigravity",
    description: "Use a local Antigravity CLI installation.",
  },
]

/** Names the task-specific provider field stored beside the legacy model fields. */
export const AI_PROVIDER_FIELDS = [
  "researchProvider",
  "replyProvider",
  "cardGenerationProvider",
  "labProvider",
] as const

/** A field that selects one provider for one kind of AI work. */
export type AiProviderField = (typeof AI_PROVIDER_FIELDS)[number]

/**
 * Stable task names used by server-side provider routing. `lab` follows
 * `reply` until the learner picks a model for it.
 */
export type AiTask = "research" | "reply" | "cardGeneration" | "lab"

/** Maps a task to its persisted provider field. */
export const AI_TASK_PROVIDER_FIELDS: Readonly<
  Record<AiTask, AiProviderField>
> = {
  research: "researchProvider",
  reply: "replyProvider",
  cardGeneration: "cardGenerationProvider",
  lab: "labProvider",
}

/**
 * Tasks each provider may be chosen for. Every provider can research: its
 * research turns expose only the runtime's own web search and page fetch
 * tools (see `isWebResearchTurn` in `provider-execution.ts`).
 */
export const AI_PROVIDER_TASKS: Readonly<
  Record<AiProviderId, readonly AiTask[]>
> = {
  codex: ["research", "reply", "cardGeneration", "lab"],
  "claude-code": ["research", "reply", "cardGeneration", "lab"],
  opencode: ["research", "reply", "cardGeneration", "lab"],
  antigravity: ["research", "reply", "cardGeneration", "lab"],
}

/** Names the persisted model field used for each kind of AI work. */
export const AI_MODEL_FIELDS = [
  "researchModel",
  "replyModel",
  "cardGenerationModel",
  "labModel",
] as const

/** Names the persisted reasoning field used for each kind of AI work. */
export const AI_REASONING_FIELDS = [
  "researchEffort",
  "replyEffort",
  "cardGenerationEffort",
  "labEffort",
] as const

/** A field name that selects one configured AI model. */
export type AiModelField = (typeof AI_MODEL_FIELDS)[number]

/** A field name that selects one configured AI reasoning level. */
export type AiReasoningField = (typeof AI_REASONING_FIELDS)[number]

/** Model fields every saved configuration has. Labs have none until a model is picked for them. */
type RequiredModelField = Exclude<AiModelField, "labModel">

/** Reasoning fields every saved configuration has. */
type RequiredReasoningField = Exclude<AiReasoningField, "labEffort">

/** The reasoning levels offered by the installed Codex model picker. */
export const AI_REASONING_EFFORTS = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
] as const

/** A supported reasoning level, or an explicit provider default when no control exists. */
export type AiReasoningEffort =
  | (typeof AI_REASONING_EFFORTS)[number]
  | "default"
  | (string & {})

/** One curated Codex model and the reasoning levels it supports in Blitz. */
export type CodexModelOption = {
  readonly id: string
  readonly label: string
  readonly reasoningEfforts: readonly AiReasoningEffort[]
  readonly inputModalities?: readonly ("text" | "image" | "audio")[]
}

/**
 * Fallback Codex model choices, used when no live catalog from
 * `/api/providers` or cached copy of one is available. Keep this list
 * identical to the runtime's `model/list` response, which
 * `npm run check:runtimes` verifies: a saved model missing here renders as
 * "(saved model)", and chat titles pick their model from this list when the
 * live catalog cannot be read. Last matched to Codex CLI 0.162.1.
 */
export const CODEX_MODEL_OPTIONS = [
  {
    id: "gpt-6.1-sol",
    label: "GPT-6.1 Sol",
    reasoningEfforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
  },
  {
    id: "gpt-6-astra",
    label: "GPT-6 Astra",
    reasoningEfforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
  },
  {
    id: "gpt-6-sol",
    label: "GPT-6 Sol",
    reasoningEfforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
  },
  {
    id: "gpt-6-luna",
    label: "GPT-6 Luna",
    reasoningEfforts: ["low", "medium", "high", "xhigh", "max"],
  },
  {
    id: "gpt-5.6-sol",
    label: "GPT-5.6 Sol",
    reasoningEfforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
  },
  {
    id: "gpt-5.6-terra",
    label: "GPT-5.6 Terra",
    reasoningEfforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
  },
  {
    id: "gpt-5.6-luna",
    label: "GPT-5.6 Luna",
    reasoningEfforts: ["low", "medium", "high", "xhigh", "max"],
  },
] as const satisfies readonly CodexModelOption[]

/** A model identifier included in Blitz's curated picker. */
export type CodexModelId = (typeof CODEX_MODEL_OPTIONS)[number]["id"]

/** One curated model choice for a non-Codex provider. */
export type AiProviderModelOption = {
  readonly id: string
  readonly label: string
  readonly reasoningEfforts: readonly AiReasoningEffort[]
  readonly inputModalities?: readonly ("text" | "image" | "audio")[]
}

/** Provider-reported model data used to validate selections against a live catalog. */
export type AiProviderModelCatalogOption = {
  readonly id: string
  readonly reasoningEffort?: AiReasoningEffort
  readonly reasoningEfforts?: readonly AiReasoningEffort[]
}

/** Current model catalogs keyed by provider, when a provider exposes them. */
export type AiProviderModelCatalogs = Partial<
  Record<AiProviderId, readonly AiProviderModelCatalogOption[]>
>

/** Reasoning levels Claude Code offers for its current models. */
const CLAUDE_REASONING_EFFORTS = [
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const satisfies readonly AiReasoningEffort[]

/**
 * Curated defaults used until a provider reports a runtime model catalog.
 * Claude Code and Codex report their own catalogs once Settings has checked
 * them, so these lists only show before that check or when it fails.
 */
export const AI_PROVIDER_MODEL_OPTIONS: Readonly<
  Record<Exclude<AiProviderId, "codex">, readonly AiProviderModelOption[]>
> = {
  // Claude Code's aliases follow the newest model of each family; the labels
  // name the version each alias served as of Claude Code 2.1.325.
  "claude-code": [
    {
      id: "sonnet",
      label: "Claude Sonnet 5.5",
      reasoningEfforts: CLAUDE_REASONING_EFFORTS,
    },
    {
      id: "opus",
      label: "Claude Opus 5.5",
      reasoningEfforts: CLAUDE_REASONING_EFFORTS,
    },
    {
      id: "fable",
      label: "Claude Fable 5.2",
      reasoningEfforts: CLAUDE_REASONING_EFFORTS,
    },
    {
      id: "haiku",
      label: "Claude Haiku 5.5",
      reasoningEfforts: CLAUDE_REASONING_EFFORTS,
    },
  ],
  opencode: [
    {
      id: "opencode/big-pickle",
      label: "OpenCode Big Pickle",
      reasoningEfforts: ["default"],
    },
  ],
  // The models `agy acp` offers as of CLI 1.5.9; the signed-in CLI's own list
  // replaces these once Settings has checked it.
  antigravity: [
    {
      id: "gemini-3.8-flash",
      label: "Gemini 3.8 Flash",
      reasoningEfforts: ["default"],
    },
    {
      id: "claude-sonnet-4-6",
      label: "Claude Sonnet 4.6 (Thinking)",
      reasoningEfforts: ["default"],
    },
    {
      id: "claude-opus-4-6-thinking",
      label: "Claude Opus 4.6 (Thinking)",
      reasoningEfforts: ["default"],
    },
    {
      id: "gpt-oss-120b-medium",
      label: "GPT-OSS 120B (Medium)",
      reasoningEfforts: ["default"],
    },
  ],
}

/** Untrusted model and reasoning strings accepted at the persistence boundary. */
export type AiModelSettingsInput = Record<RequiredModelField, string> &
  Record<RequiredReasoningField, string> &
  Partial<Record<AiProviderField, string>> & {
    labModel?: string
    labEffort?: string
    providerApprovalPolicies?: Partial<Record<AiProviderId, string>>
  }

/**
 * One validated model and reasoning selection for every AI task Blitz runs.
 * The three `lab` fields are all set or all missing; while they are missing,
 * labs use the `reply` choice, whatever it changes to.
 */
export type AiModelSettings = Record<RequiredModelField, string> &
  Record<RequiredReasoningField, AiReasoningEffort> &
  Partial<Record<AiProviderField, AiProviderId>> & {
    labModel?: string
    labEffort?: AiReasoningEffort
    providerApprovalPolicies?: Partial<Record<AiProviderId, AiApprovalPolicy>>
  }

/**
 * The stored model value meaning "no model picked": each turn takes the
 * provider's middle-tier model from the account's live catalogue, falling back
 * to a cheaper tier the plan has (see {@link AUTO_AI_MODEL_TIERS}). It is how
 * Blitz behaves by default, not a model, so the picker never lists it; it shows
 * the model this resolves to instead, and picking any model replaces it.
 */
export const AUTO_AI_MODEL = "auto"

/**
 * Model families the default tries for each provider, best first: the provider's
 * middle tier, then cheaper ones. Plans differ in which models they offer, so
 * each pattern is matched against the signed-in account's own catalogue, and
 * the newest version of the first family present wins. A new version is
 * picked up without a Blitz release, and a plan without the middle tier falls
 * back instead of failing.
 */
export const AUTO_AI_MODEL_TIERS: Readonly<
  Record<AiProviderId, readonly RegExp[]>
> = {
  // The alias follows the newest Sonnet; pinned IDs cover a catalogue without it.
  "claude-code": [
    /^sonnet$/,
    /^claude-sonnet-\d/,
    /^haiku$/,
    /^claude-haiku-\d/,
  ],
  codex: [/^gpt-\d+(?:\.\d+)?-terra$/, /^gpt-\d+(?:\.\d+)?-luna$/],
  // Gemini 4 Neon sits between Hydrogen (the light model) and Carbon (the
  // strongest); Flash is the light Gemini 3 line.
  opencode: [
    /^google\/gemini-\d+(?:\.\d+)?-neon$/,
    /^google\/gemini-\d+(?:\.\d+)?-hydrogen$/,
    /^google\/gemini-\d+(?:\.\d+)?-flash(?:-preview)?$/,
    /^google\/gemini-flash-latest$/,
    /^google\/gemini-\d+(?:\.\d+)?-flash-lite(?:-preview)?$/,
    /^google\/gemini-flash-lite-latest$/,
  ],
  antigravity: [
    /^gemini-\d+(?:\.\d+)?-neon(?:-medium)?$/,
    /^gemini-\d+(?:\.\d+)?-hydrogen(?:-medium)?$/,
    /^gemini-\d+(?:\.\d+)?-flash(?:-medium)?$/,
  ],
}

/** Codex's curated stand-in model when a provider's catalogue offers nothing better. */
const DEFAULT_CODEX_MODEL = "gpt-6-luna"

/**
 * Model used by each task before a setting or legacy environment fallback
 * exists. Every task starts on the default tiering ({@link AUTO_AI_MODEL}), so
 * it gets the provider's middle-tier model (Sonnet, Terra) whichever plan the
 * account is on, and a cheaper one (Haiku, Luna) when the plan lacks it.
 */
export const DEFAULT_AI_MODELS: Readonly<Record<RequiredModelField, string>> = {
  researchModel: AUTO_AI_MODEL,
  replyModel: AUTO_AI_MODEL,
  cardGenerationModel: AUTO_AI_MODEL,
}

/** Reasoning level used by each task before a setting or legacy fallback exists. */
export const DEFAULT_AI_REASONING_EFFORTS: Readonly<
  Record<RequiredReasoningField, AiReasoningEffort>
> = {
  researchEffort: "medium",
  replyEffort: "medium",
  cardGenerationEffort: "medium",
}

/** Complete default configuration used until the first settings record is saved. */
export const DEFAULT_AI_MODEL_SETTINGS: Readonly<AiModelSettings> = {
  providerApprovalPolicies: validateProviderApprovalPolicies(),
  ...DEFAULT_AI_MODELS,
  ...DEFAULT_AI_REASONING_EFFORTS,
  researchProvider: "codex",
  replyProvider: "codex",
  cardGenerationProvider: "codex",
}

/** Keeps persisted model IDs bounded before they reach the local Codex bridge. */
export const MAX_AI_MODEL_NAME_LENGTH = 120

/** Labels model settings in validation messages without leaking implementation field names. */
const AI_MODEL_FIELD_LABELS: Record<AiModelField, string> = {
  researchModel: "Research",
  replyModel: "Reply",
  cardGenerationModel: "Practice questions",
  labModel: "Labs",
}

/** Labels reasoning settings in validation messages without leaking implementation field names. */
const AI_REASONING_FIELD_LABELS: Record<AiReasoningField, string> = {
  researchEffort: "Research",
  replyEffort: "Reply",
  cardGenerationEffort: "Practice questions",
  labEffort: "Labs",
}

/** Labels provider fields in validation messages without exposing schema names. */
const AI_PROVIDER_FIELD_LABELS: Record<AiProviderField, string> = {
  researchProvider: "Research",
  replyProvider: "Reply",
  cardGenerationProvider: "Practice questions",
  labProvider: "Labs",
}

/** Looks up curated model capabilities without constraining previously saved custom model IDs. */
const MODEL_OPTION_BY_ID = new Map<string, CodexModelOption>(
  CODEX_MODEL_OPTIONS.map((option) => [option.id, option])
)

/** Accepts the punctuation used by Codex model IDs while rejecting whitespace and control text. */
const AI_MODEL_NAME_PATTERN = /^[A-Za-z0-9._:/@-]+$/

/** Accepts provider effort identifiers without allowing spaces or control text. */
const AI_REASONING_EFFORT_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/

/** Returns whether a model ID is included in the current picker. */
export function isKnownCodexModel(model: string): model is CodexModelId {
  return MODEL_OPTION_BY_ID.has(model)
}

/** Returns whether an identifier belongs to the supported provider set. */
export function isAiProviderId(
  value: string | undefined
): value is AiProviderId {
  return AI_PROVIDER_IDS.includes(value as AiProviderId)
}

/** Returns providers currently reviewed for one task's capability requirements. */
export function getAiProviderOptionsForTask(
  task: AiTask
): readonly AiProviderOption[] {
  return AI_PROVIDER_OPTIONS.filter((option) =>
    AI_PROVIDER_TASKS[option.id].includes(task)
  )
}

/**
 * Reasoning levels offered while a task is on the default tiering: the ones
 * every model it can settle on accepts. A level a fallback lacks is lowered at
 * dispatch by {@link resolveAutoAiModel}.
 */
function autoAiReasoningEfforts(
  provider: AiProviderId
): readonly AiReasoningEffort[] {
  return provider === "claude-code"
    ? CLAUDE_REASONING_EFFORTS
    : provider === "codex"
      ? ["low", "medium", "high", "xhigh", "max"]
      : ["default"]
}

/**
 * Returns the provider's model choices, preserving a saved custom ID. The
 * default tiering ({@link AUTO_AI_MODEL}) is not a choice and is never listed.
 */
export function getAiModelPickerOptions(
  provider: AiProviderId,
  model: string,
  runtimeOptions?: readonly AiProviderModelOption[]
): readonly AiProviderModelOption[] {
  const savedModel = model === AUTO_AI_MODEL ? "" : model
  return provider === "codex"
    ? getCodexModelPickerOptions(savedModel, runtimeOptions)
    : providerModelPickerOptions(provider, savedModel, runtimeOptions)
}

/** Returns a non-Codex provider's model choices while preserving saved custom IDs. */
function providerModelPickerOptions(
  provider: Exclude<AiProviderId, "codex">,
  model: string,
  runtimeOptions?: readonly AiProviderModelOption[]
): readonly AiProviderModelOption[] {
  const options = runtimeOptions?.length
    ? runtimeOptions
    : AI_PROVIDER_MODEL_OPTIONS[provider]
  if (!model || !model.trim() || options.some((option) => option.id === model))
    return options
  return [
    {
      id: model,
      label: `${model} (saved model)`,
      reasoningEfforts: ["default"],
    },
    ...options,
  ]
}

/** Returns whether a picker model belongs in its provider's legacy section. */
export function isLegacyAiModelOption(
  provider: AiProviderId,
  option: Pick<AiProviderModelOption, "id" | "label">
): boolean {
  if (provider === "codex")
    return (
      option.id.startsWith("gpt-5.6") ||
      option.id.startsWith("gpt-5.5") ||
      option.id.startsWith("gpt-5.4") ||
      option.id.startsWith("gpt-5.3") ||
      option.id.startsWith("gpt-4")
    )
  // Claude Code lists each family's newest model by alias (`opus`, `haiku`)
  // and older versions by their full pinned ID (`claude-haiku-4-5-20251001`).
  if (provider === "claude-code") return option.id.startsWith("claude-")
  return false
}

/** Folds text for model search: lower case, with `-`, `_`, `/` and `:` read as spaces. */
function foldModelSearchText(text: string): string {
  return text.toLowerCase().replace(/[-_/:]+/g, " ").replace(/\s+/g, " ")
}

/**
 * Returns whether a model matches a picker search.
 *
 * Every word of the query must appear somewhere in the given fields (label,
 * ID, provider name), in any order, so "gemini flash" finds
 * "google/Gemini 3.8 Flash" and "gpt 5.6 sol" finds "gpt-5.6-sol". An empty
 * query matches everything.
 *
 * @param query - What the learner typed.
 * @param fields - Text the model can be found by.
 */
export function matchesModelSearch(
  query: string,
  fields: readonly string[]
): boolean {
  const words = foldModelSearchText(query).trim().split(" ").filter(Boolean)
  if (!words.length) return true
  const haystack = foldModelSearchText(fields.join(" "))
  return words.every((word) => haystack.includes(word))
}

/** Returns the curated default model for a provider when a task changes providers. */
export function getDefaultAiModelOption(
  provider: AiProviderId
): AiProviderModelOption {
  const option =
    provider === "codex"
      ? CODEX_MODEL_OPTIONS.find(
          (candidate) => candidate.id === DEFAULT_CODEX_MODEL
        )
      : AI_PROVIDER_MODEL_OPTIONS[provider][0]
  if (!option) throw new Error(`Provider ${provider} has no model options`)
  return option
}

/** Returns curated model choices while preserving one previously saved legacy model as selectable. */
export function getCodexModelPickerOptions(
  model: string,
  runtimeOptions?: readonly AiProviderModelOption[]
): readonly CodexModelOption[] {
  if (runtimeOptions?.length) {
    if (!model || !model.trim() || runtimeOptions.some((option) => option.id === model))
      return runtimeOptions
    return [
      {
        id: model,
        label: `${model} (saved model)`,
        reasoningEfforts: ["default"],
      },
      ...runtimeOptions,
    ]
  }
  if (!model || !model.trim() || isKnownCodexModel(model))
    return CODEX_MODEL_OPTIONS
  return [
    {
      id: model,
      label: `${model} (saved model)`,
      reasoningEfforts: ["default"],
    },
    ...CODEX_MODEL_OPTIONS,
  ]
}

/** Returns the reasoning levels supported by a selected model or the generic picker set for legacy models. */
export function getSupportedAiReasoningEfforts(
  model: string
): readonly AiReasoningEffort[] {
  return MODEL_OPTION_BY_ID.get(model)?.reasoningEfforts ?? ["default"]
}

/** Returns reasoning levels supported by a selected provider and model. */
export function getSupportedAiReasoningEffortsForProvider(
  provider: AiProviderId,
  model: string,
  runtimeOptions?: readonly AiProviderModelOption[]
): readonly AiReasoningEffort[] {
  if (provider === "opencode" || provider === "antigravity") return ["default"]
  if (model === AUTO_AI_MODEL) return autoAiReasoningEfforts(provider)
  const normalizedModel =
    provider === "claude-code"
      ? model.replace(/^claude-(sonnet|opus|haiku|fable)$/, "$1")
      : model
  return (
    getAiModelPickerOptions(provider, normalizedModel, runtimeOptions).find(
      (option) => option.id === normalizedModel
    )?.reasoningEfforts ?? AI_REASONING_EFFORTS
  )
}

/**
 * Model IDs an earlier provider integration saved that no runtime serves now,
 * each mapped to the model that replaces it. Blitz's first Antigravity
 * integration ran a separate ACP package with one `antigravity/default` model;
 * the CLI's own `agy acp` names its models directly.
 */
const RETIRED_MODEL_REPLACEMENTS: Readonly<Record<string, string>> = {
  "antigravity/default": "gemini-3.8-flash",
}

/** Provider, model, and effort field names for each task, in settings order. */
const TASK_SETTING_FIELDS = [
  ["researchProvider", "researchModel", "researchEffort"],
  ["replyProvider", "replyModel", "replyEffort"],
  ["cardGenerationProvider", "cardGenerationModel", "cardGenerationEffort"],
  ["labProvider", "labModel", "labEffort"],
] as const

/**
 * Moves a task that saved a retired model onto its replacement, resetting the
 * effort, which belonged to the old model. Settings read from storage keep
 * loading and their next turn starts, instead of the runtime refusing a model
 * it no longer offers.
 */
function replaceRetiredModels(
  settings: AiModelSettingsInput
): AiModelSettingsInput {
  const next = { ...settings }
  for (const [, modelField, effortField] of TASK_SETTING_FIELDS) {
    const replacement = RETIRED_MODEL_REPLACEMENTS[next[modelField]?.trim() ?? ""]
    if (!replacement) continue
    next[modelField] = replacement
    next[effortField] = "default"
  }
  return next
}

/** Validates one persisted provider field and defaults older records to Codex. */
export function validateAiProviderId(
  value: string | undefined,
  field: AiProviderField
): AiProviderId {
  const provider = value?.trim() || "codex"
  if (!isAiProviderId(provider))
    throw new Error(
      `${AI_PROVIDER_FIELD_LABELS[field]} provider is not supported`
    )
  return provider
}

/** Validates and normalizes one user-supplied Codex model ID. */
export function validateAiModelName(
  value: string,
  field: AiModelField
): string {
  const model = value.trim()
  const label = AI_MODEL_FIELD_LABELS[field]
  if (!model) throw new Error(`${label} model is required`)
  if (model.length > MAX_AI_MODEL_NAME_LENGTH)
    throw new Error(
      `${label} model must be at most ${MAX_AI_MODEL_NAME_LENGTH} characters`
    )
  if (!AI_MODEL_NAME_PATTERN.test(model))
    throw new Error(`${label} model contains unsupported characters`)
  return model
}

/** Validates an effort value and checks model support when a provider catalog is supplied. */
export function validateAiReasoningEffort(
  value: string,
  model: string,
  field: AiReasoningField,
  provider?: AiProviderId,
  modelCatalogs?: AiProviderModelCatalogs
): AiReasoningEffort {
  const effort = value.trim()
  const label = AI_REASONING_FIELD_LABELS[field]
  if (effort.length > 64 || !AI_REASONING_EFFORT_PATTERN.test(effort))
    throw new Error(`${label} reasoning level is not supported`)
  // The default tiering names no catalogue model; it settles on one, and an effort it accepts, at dispatch.
  if (model === AUTO_AI_MODEL) return effort as AiReasoningEffort
  const providerCatalog = provider ? modelCatalogs?.[provider] : undefined
  const catalogOption = providerCatalog?.find((option) => option.id === model)
  if (providerCatalog?.length && !catalogOption) {
    const providerLabel =
      AI_PROVIDER_OPTIONS.find((option) => option.id === provider)?.label ??
      provider
    throw new Error(`${label} model is not available from ${providerLabel}`)
  }
  const catalogEfforts = catalogOption
    ? (catalogOption.reasoningEfforts ??
      (catalogOption.reasoningEffort
        ? [catalogOption.reasoningEffort]
        : ["default"]))
    : undefined
  // Without a provider catalog, the adapter validates compatibility at dispatch.
  if (catalogEfforts && !catalogEfforts.includes(effort)) {
    throw new Error(`${label} reasoning level is not available for ${model}`)
  }
  return effort as AiReasoningEffort
}

/** Validates setting shape and provider-reported model support when catalogs are available. */
export function validateAiModelSettings(
  rawSettings: AiModelSettingsInput,
  modelCatalogs?: AiProviderModelCatalogs
): AiModelSettings {
  const settings = replaceRetiredModels(rawSettings)
  const researchModel = validateAiModelName(
    settings.researchModel,
    "researchModel"
  )
  const replyModel = validateAiModelName(settings.replyModel, "replyModel")
  const cardGenerationModel = validateAiModelName(
    settings.cardGenerationModel,
    "cardGenerationModel"
  )
  const researchProvider = validateAiProviderId(
    settings.researchProvider,
    "researchProvider"
  )
  const replyProvider = validateAiProviderId(
    settings.replyProvider,
    "replyProvider"
  )
  const cardGenerationProvider = validateAiProviderId(
    settings.cardGenerationProvider,
    "cardGenerationProvider"
  )
  if (!AI_PROVIDER_TASKS[researchProvider].includes("research"))
    throw new Error(
      "Research requires a provider with an approved web-search capability"
    )
  return {
    providerApprovalPolicies: validateProviderApprovalPolicies(
      settings.providerApprovalPolicies
    ),
    researchModel,
    replyModel,
    cardGenerationModel,
    researchProvider,
    replyProvider,
    cardGenerationProvider,
    researchEffort: validateAiReasoningEffort(
      settings.researchEffort,
      researchModel,
      "researchEffort",
      researchProvider,
      modelCatalogs
    ),
    replyEffort: validateAiReasoningEffort(
      settings.replyEffort,
      replyModel,
      "replyEffort",
      replyProvider,
      modelCatalogs
    ),
    cardGenerationEffort: validateAiReasoningEffort(
      settings.cardGenerationEffort,
      cardGenerationModel,
      "cardGenerationEffort",
      cardGenerationProvider,
      modelCatalogs
    ),
    ...validateLabSettings(settings, modelCatalogs),
  }
}

/** Validates the model picked for labs. Returns no fields when none is, which leaves labs on the `reply` choice. */
function validateLabSettings(
  settings: AiModelSettingsInput,
  modelCatalogs?: AiProviderModelCatalogs
): Pick<AiModelSettings, "labProvider" | "labModel" | "labEffort"> {
  if (settings.labModel === undefined) return {}
  const labModel = validateAiModelName(settings.labModel, "labModel")
  const labProvider = validateAiProviderId(settings.labProvider, "labProvider")
  return {
    labProvider,
    labModel,
    labEffort: validateAiReasoningEffort(
      settings.labEffort ?? "default",
      labModel,
      "labEffort",
      labProvider,
      modelCatalogs
    ),
  }
}

/** Resolves a saved model first, then the legacy worker fallback, then Blitz's default. */
export function resolveAiModel(
  settings: AiModelSettings | null | undefined,
  field: RequiredModelField,
  environmentFallback?: string
): string {
  if (settings) return settings[field]
  const fallback = environmentFallback?.trim()
  return fallback || DEFAULT_AI_MODELS[field]
}

/** Resolves saved reasoning first, then the legacy worker fallback, then Blitz's default. */
export function resolveAiReasoningEffort(
  settings: AiModelSettings | null | undefined,
  field: RequiredReasoningField,
  environmentFallback?: string
): string {
  if (settings) return settings[field]
  const fallback = environmentFallback?.trim()
  return fallback || DEFAULT_AI_REASONING_EFFORTS[field]
}

/** Resolves a saved provider first, then the Codex compatibility default. */
export function resolveAiProvider(
  settings: AiModelSettings | null | undefined,
  field: AiProviderField,
  environmentFallback?: string
): AiProviderId {
  const saved = settings?.[field]
  if (saved && isAiProviderId(saved)) return saved
  const fallback = environmentFallback?.trim()
  return fallback && isAiProviderId(fallback) ? fallback : "codex"
}

/**
 * Returns the complete provider/model/reasoning selection for one task. Labs
 * use the `reply` selection until a model is picked for them.
 */
export function resolveAiTaskSelection(
  settings: AiModelSettings | null | undefined,
  task: AiTask,
  options: {
    modelEnvironmentFallback?: string
    effortEnvironmentFallback?: string
    providerEnvironmentFallback?: string
  } = {}
): {
  providerId: AiProviderId
  model: string
  effort: AiReasoningEffort
} {
  if (task === "lab") {
    if (!settings?.labModel) return resolveAiTaskSelection(settings, "reply", options)
    return {
      providerId: resolveAiProvider(settings, "labProvider"),
      model: settings.labModel,
      effort: settings.labEffort ?? "default",
    }
  }
  const modelField =
    task === "research"
      ? "researchModel"
      : task === "reply"
        ? "replyModel"
        : "cardGenerationModel"
  const effortField =
    task === "research"
      ? "researchEffort"
      : task === "reply"
        ? "replyEffort"
        : "cardGenerationEffort"
  return {
    providerId: resolveAiProvider(
      settings,
      AI_TASK_PROVIDER_FIELDS[task],
      options.providerEnvironmentFallback
    ),
    model: resolveAiModel(
      settings,
      modelField,
      options.modelEnvironmentFallback
    ),
    effort: resolveAiReasoningEffort(
      settings,
      effortField,
      options.effortEnvironmentFallback
    ) as AiReasoningEffort,
  }
}

/** Rejects newly saved task assignments that require unavailable source isolation. Legacy records remain readable. */
export function validateAiTaskProviders(settings: AiModelSettings): void {
  if (
    !AI_PROVIDER_TASKS[settings.cardGenerationProvider ?? "codex"].includes(
      "cardGeneration"
    )
  )
    throw new Error(
      "The selected provider cannot write practice questions. Choose another provider."
    )
}

/**
 * Reads the version numbers in a model ID, so `gpt-6.1-terra` sorts above
 * `gpt-6-terra` and `gemini-4-neon` above `gemini-3.8-flash`.
 */
function modelVersion(id: string): readonly number[] {
  return (id.match(/\d+/g) ?? []).map(Number)
}

/** Orders two version lists newest first, reading a missing part as 0. */
function compareVersionsDescending(
  a: readonly number[],
  b: readonly number[]
): number {
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const difference = (b[index] ?? 0) - (a[index] ?? 0)
    if (difference) return difference
  }
  return 0
}

/**
 * Settles the default tiering ({@link AUTO_AI_MODEL}) on one model and effort
 * for a turn.
 *
 * Walks {@link AUTO_AI_MODEL_TIERS} for the provider and takes the newest
 * model of the first family the catalogue offers. The catalogue should be the
 * signed-in account's own, since plans differ in which models they include;
 * without one, Blitz's curated list stands in. When no family matches, the
 * catalogue's default model is used, then the first known Codex model or
 * the runtime default for other providers.
 *
 * The saved effort is kept when the chosen model accepts it. Otherwise it
 * becomes `medium`, then `low`, then the model's first level; ACP providers
 * take no level, so they always get `default`.
 *
 * @param providerId - The provider the turn runs on.
 * @param effort - The saved reasoning level, if any.
 * @param catalog - The account's live model catalogue, when it could be read.
 * @returns A concrete model ID (or `default`) and the effort to send.
 */
export function resolveAutoAiModel(
  providerId: AiProviderId,
  effort: string | undefined,
  catalog?: readonly (AiProviderModelCatalogOption & {
    readonly isDefault?: boolean
  })[]
): { model: string; effort?: AiReasoningEffort } {
  const candidates: readonly (AiProviderModelCatalogOption & {
    readonly isDefault?: boolean
  })[] = catalog?.length
    ? catalog
    : providerId === "codex"
      ? CODEX_MODEL_OPTIONS
      : AI_PROVIDER_MODEL_OPTIONS[providerId]
  let chosen: (typeof candidates)[number] | undefined
  for (const pattern of AUTO_AI_MODEL_TIERS[providerId]) {
    chosen = candidates
      .filter((option) => pattern.test(option.id))
      .sort((a, b) =>
        compareVersionsDescending(modelVersion(a.id), modelVersion(b.id))
      )[0]
    if (chosen) break
  }
  chosen ??=
    candidates.find((option) => option.isDefault) ??
    (providerId === "codex" ? candidates[0] : undefined)
  const model = chosen?.id ?? "default"
  if (providerId === "opencode" || providerId === "antigravity")
    return { model, effort: "default" }
  const supported = chosen
    ? (chosen.reasoningEfforts ??
      (chosen.reasoningEffort ? [chosen.reasoningEffort] : undefined))
    : undefined
  if (!supported?.length || (effort && supported.includes(effort)))
    return effort ? { model, effort: effort as AiReasoningEffort } : { model }
  const fallback = (["medium", "low"] as const).find((level) =>
    supported.includes(level)
  )
  return { model, effort: fallback ?? supported[0] }
}

/**
 * Relative cost rank assigned to known models (lower number is cheaper).
 * Used when selecting the most cost-effective model for lightweight tasks such as chat title generation.
 */
export const AI_MODEL_COST_RANKS: Readonly<Record<string, number>> = {
  // Codex / OpenAI models: Luna is the lightweight tier, then Terra, then Sol and Astra
  "gpt-6-luna": 3,
  "gpt-5.6-luna": 5,
  "gpt-5.6-terra": 6,
  "gpt-5.6-sol": 7,
  "gpt-6-astra": 8,
  // Claude Code models: Haiku is fastest and lowest cost, then Sonnet, then Opus
  haiku: 1,
  sonnet: 2,
  opus: 3,
  // OpenCode
  "opencode/big-pickle": 1,
  // Antigravity: Flash is its light model
  "gemini-3.8-flash": 1,
}

/**
 * Resolves the cheapest model and lowest reasoning effort for a given provider.
 *
 * Chooses from the provider's live catalog when one is supplied, so the
 * result is always a model the installed runtime serves, and from Blitz's
 * fallback list otherwise. Models are ordered by {@link AI_MODEL_COST_RANKS};
 * when no candidate has a rank, the catalog's default model is used.
 *
 * @param providerId - The provider to pick the cheapest model for.
 * @param options - Optional environment overrides for model and reasoning
 *   effort, and the provider's live model catalog.
 * @returns The provider, resolved cheapest model name, and lowest reasoning effort.
 */
export function resolveCheapestAiModelSelection(
  providerId: AiProviderId,
  options: {
    modelEnvironmentFallback?: string
    effortEnvironmentFallback?: string
    catalog?: readonly (AiProviderModelCatalogOption & {
      readonly isDefault?: boolean
    })[]
  } = {}
): {
  providerId: AiProviderId
  model: string
  effort: AiReasoningEffort
} {
  const modelFallback = options.modelEnvironmentFallback?.trim()
  const catalog = options.catalog?.length ? options.catalog : undefined
  let model: string
  if (modelFallback) {
    model = modelFallback
  } else {
    const candidates: readonly (AiProviderModelCatalogOption & {
      readonly isDefault?: boolean
    })[] =
      catalog ??
      (providerId === "codex"
        ? CODEX_MODEL_OPTIONS
        : AI_PROVIDER_MODEL_OPTIONS[providerId])
    const cheapest = candidates
      .filter((option) => AI_MODEL_COST_RANKS[option.id] !== undefined)
      .sort(
        (a, b) => AI_MODEL_COST_RANKS[a.id]! - AI_MODEL_COST_RANKS[b.id]!
      )[0]
    model =
      cheapest?.id ??
      candidates.find((option) => option.isDefault)?.id ??
      candidates[0]?.id ??
      getDefaultAiModelOption(providerId).id
  }

  const effortFallback = options.effortEnvironmentFallback?.trim()
  let effort: AiReasoningEffort
  if (effortFallback) {
    effort = effortFallback as AiReasoningEffort
  } else {
    const catalogOption = catalog?.find((option) => option.id === model)
    const supportedEfforts =
      catalogOption?.reasoningEfforts ??
      (catalogOption?.reasoningEffort
        ? [catalogOption.reasoningEffort]
        : getSupportedAiReasoningEffortsForProvider(providerId, model))
    // Lowest / no reasoning: prefer "default" (no reasoning), then "low", then first available
    if (supportedEfforts.includes("default")) {
      effort = "default"
    } else if (supportedEfforts.includes("low")) {
      effort = "low"
    } else {
      effort = supportedEfforts[0] ?? "default"
    }
  }

  return {
    providerId,
    model,
    effort,
  }
}
