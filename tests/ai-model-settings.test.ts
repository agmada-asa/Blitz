/** Tests provider-aware validation and fallback behavior for task-specific model selections. */

import assert from "node:assert/strict"
import test from "node:test"

import {
  AUTO_AI_MODEL,
  getAiModelPickerOptions,
  resolveAutoAiModel,
  validateAiReasoningEffort,
  resolveProviderApprovalPolicy,
  validateProviderApprovalPolicies,
  getSupportedAiReasoningEffortsForProvider,
  CODEX_MODEL_OPTIONS,
  DEFAULT_AI_MODEL_SETTINGS,
  DEFAULT_AI_MODELS,
  getDefaultAiModelOption,
  getAiProviderOptionsForTask,
  getSupportedAiReasoningEfforts,
  groupCodexModelOptions,
  isLegacyAiModelOption,
  matchesModelSearch,
  resolveAiTaskSelection,
  resolveAiModel,
  resolveAiReasoningEffort,
  validateAiModelSettings,
  validateAiTaskProviders,
  type AiModelSettings,
} from "../lib/ai-model-settings.ts"

/** Confirms the saved choice takes precedence over the existing worker-wide fallback. */
test("uses a saved model for its matching AI task", () => {
  const settings: AiModelSettings = {
    researchModel: "gpt-research",
    replyModel: "gpt-replies",
    cardGenerationModel: "gpt-cards",
    researchEffort: "high",
    replyEffort: "medium",
    cardGenerationEffort: "low",
  }

  assert.equal(
    resolveAiModel(settings, "researchModel", "gpt-legacy"),
    "gpt-research"
  )
  assert.equal(
    resolveAiModel(settings, "replyModel", "gpt-legacy"),
    "gpt-replies"
  )
  assert.equal(
    resolveAiModel(settings, "cardGenerationModel", "gpt-legacy"),
    "gpt-cards"
  )
})

/** Confirms legacy workers retain their configured model before a setting is saved. */
test("falls back to the legacy model and then Blitz defaults", () => {
  assert.equal(resolveAiModel(null, "replyModel", "gpt-legacy"), "gpt-legacy")
  assert.equal(resolveAiModel(null, "replyModel"), DEFAULT_AI_MODELS.replyModel)
})

/** Confirms complete selections normalize model IDs and retain their chosen reasoning levels. */
test("validates complete model and reasoning settings", () => {
  assert.deepEqual(
    validateAiModelSettings({
      researchModel: " gpt-6-luna ",
      replyModel: "auto",
      cardGenerationModel: "gpt-6-luna",
      researchEffort: "medium",
      replyEffort: "medium",
      cardGenerationEffort: "medium",
    }),
    {
      ...DEFAULT_AI_MODEL_SETTINGS,
      researchModel: "gpt-6-luna",
      cardGenerationModel: "gpt-6-luna",
    }
  )
  assert.throws(
    () =>
      validateAiModelSettings({
        researchModel: "gpt research",
        replyModel: "gpt-5.6-luna",
        cardGenerationModel: "gpt-5.6-luna",
        researchEffort: "medium",
        replyEffort: "medium",
        cardGenerationEffort: "medium",
      }),
    /unsupported characters/
  )
})

/** Confirms provider fields default legacy records to Codex and retain alternate choices. */
test("validates provider-aware task selections", () => {
  const settings = validateAiModelSettings({
    researchModel: "gpt-5.6-luna",
    replyModel: "claude-sonnet",
    cardGenerationModel: "opencode/big-pickle",
    researchEffort: "medium",
    replyEffort: "high",
    cardGenerationEffort: "default",
    replyProvider: "claude-code",
    cardGenerationProvider: "opencode",
  })
  assert.equal(settings.researchProvider, "codex")
  assert.equal(settings.replyProvider, "claude-code")
  assert.equal(settings.cardGenerationProvider, "opencode")
})

/** Confirms switching providers starts with a model owned by the new provider. */
test("selects a provider-owned default model", () => {
  assert.equal(getDefaultAiModelOption("codex").id, "gpt-6-luna")
  assert.equal(getDefaultAiModelOption("claude-code").id, "sonnet")
  assert.equal(getDefaultAiModelOption("opencode").id, "opencode/big-pickle")
  assert.equal(getDefaultAiModelOption("antigravity").id, "gemini-3.8-flash")
})

/** Confirms every provider can research, since each keeps its own web search tools. */
test("filters providers by task capability", () => {
  assert.deepEqual(
    getAiProviderOptionsForTask("research").map((option) => option.id),
    ["codex", "claude-code", "opencode", "antigravity"]
  )
  assert.deepEqual(
    getAiProviderOptionsForTask("reply").map((option) => option.id),
    ["codex", "claude-code", "opencode", "antigravity"]
  )
})

/** Confirms task routing keeps each provider paired with its own saved model and controls. */
test("resolves a provider selection for each task", () => {
  const settings = validateAiModelSettings({
    researchModel: "gpt-5.6-luna",
    replyModel: "claude-sonnet",
    cardGenerationModel: "opencode/big-pickle",
    researchEffort: "medium",
    replyEffort: "high",
    cardGenerationEffort: "default",
    researchProvider: "codex",
    replyProvider: "claude-code",
    cardGenerationProvider: "opencode",
  })
  assert.deepEqual(resolveAiTaskSelection(settings, "reply"), {
    providerId: "claude-code",
    model: "claude-sonnet",
    effort: "high",
  })
  assert.deepEqual(resolveAiTaskSelection(settings, "cardGeneration"), {
    providerId: "opencode",
    model: "opencode/big-pickle",
    effort: "default",
  })
})

/** Confirms a selected model cannot be saved with a reasoning level it does not support. */
test("rejects an unsupported model and reasoning combination", () => {
  assert.throws(
    () =>
      validateAiModelSettings({
        researchModel: "gpt-5.6-luna",
        replyModel: "gpt-5.6-luna",
        cardGenerationModel: "gpt-5.6-luna",
        researchEffort: "ultra",
        replyEffort: "medium",
        cardGenerationEffort: "medium",
      }, {
        codex: [
          {
            id: "gpt-5.6-luna",
            reasoningEfforts: ["low", "medium", "high", "xhigh", "max"],
          },
        ],
      }),
    /not available/
  )
})

/** Confirms settings reject malformed reasoning effort tokens. */
test("rejects malformed reasoning effort values", () => {
  assert.throws(
    () =>
      validateAiModelSettings({
        researchModel: "gpt-5.6-luna",
        replyModel: "claude-sonnet",
        cardGenerationModel: "opencode/big-pickle",
        researchEffort: "medium",
        replyEffort: "high effort",
        cardGenerationEffort: "medium",
        replyProvider: "claude-code",
        cardGenerationProvider: "opencode",
      }),
    /not supported/
  )
})

/** Confirms the picker narrows reasoning levels when a selected model has fewer valid choices. */
test("returns compatible reasoning levels for each picker model", () => {
  assert.deepEqual(getSupportedAiReasoningEfforts("gpt-5.6-luna"), [
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
  ])
  assert.deepEqual(getSupportedAiReasoningEfforts("gpt-6-luna"), [
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
  ])
})

/** Confirms saved reasoning takes precedence over legacy environment configuration. */
test("uses saved reasoning and retains the legacy fallback before settings exist", () => {
  const settings = {
    ...DEFAULT_AI_MODEL_SETTINGS,
    replyEffort: "high" as const,
  }
  assert.equal(resolveAiReasoningEffort(settings, "replyEffort", "low"), "high")
  assert.equal(resolveAiReasoningEffort(null, "replyEffort", "low"), "low")
  assert.equal(
    resolveAiReasoningEffort(null, "replyEffort"),
    DEFAULT_AI_MODEL_SETTINGS.replyEffort
  )
})

/** Confirms model picker choices partition into distinct major and minor generations. */
test("groups models by major and minor generation with dividers", () => {
  const groups = groupCodexModelOptions(CODEX_MODEL_OPTIONS)

  assert.deepEqual(
    groups.map((group) => group.generation),
    ["GPT-6.1", "GPT-6", "GPT-5.6"]
  )

  const gpt61Group = groups.find((g) => g.generation === "GPT-6.1")
  assert.deepEqual(
    gpt61Group?.options.map((opt) => opt.id),
    ["gpt-6.1-sol"]
  )

  const gpt6Group = groups.find((g) => g.generation === "GPT-6")
  assert.deepEqual(
    gpt6Group?.options.map((opt) => opt.id),
    ["gpt-6-astra", "gpt-6-sol", "gpt-6-luna"]
  )

  const gpt56Group = groups.find((g) => g.generation === "GPT-5.6")
  assert.deepEqual(
    gpt56Group?.options.map((opt) => opt.id),
    ["gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna"]
  )

  // Unrecognized labels fall into an "OTHER" group.
  const customGroups = groupCodexModelOptions([
    { id: "custom-worker", label: "Custom Worker", reasoningEfforts: ["low"] },
  ])
  assert.equal(customGroups[0]?.generation, "OTHER")
  assert.equal(customGroups[0]?.options[0]?.id, "custom-worker")
})

/** Confirms ACP reasoning stays a provider default while current Claude models offer real levels. */
test("does not advertise ignored ACP reasoning controls", () => {
  assert.deepEqual(
    getSupportedAiReasoningEffortsForProvider("opencode", "default"),
    ["default"]
  )
  assert.deepEqual(
    getSupportedAiReasoningEffortsForProvider("claude-code", "haiku"),
    ["low", "medium", "high", "xhigh", "max"]
  )
})

/** Confirms a live Claude catalogue decides an older pinned model's reasoning levels. */
test("reads Claude reasoning levels from the runtime catalogue", () => {
  const catalog = [
    { id: "haiku", label: "Claude Haiku 5.5", reasoningEfforts: ["low", "max"] },
    {
      id: "claude-haiku-4-5-20251001",
      label: "Claude Haiku 4.5",
      reasoningEfforts: ["default"],
    },
  ] as const
  assert.deepEqual(
    getSupportedAiReasoningEffortsForProvider("claude-code", "haiku", catalog),
    ["low", "max"]
  )
  assert.deepEqual(
    getSupportedAiReasoningEffortsForProvider(
      "claude-code",
      "claude-haiku-4-5-20251001",
      catalog
    ),
    ["default"]
  )
  assert.equal(
    isLegacyAiModelOption("claude-code", catalog[1]),
    true
  )
  assert.equal(isLegacyAiModelOption("claude-code", catalog[0]), false)
})

/** Confirms model search matches every typed word, ignoring order and punctuation. */
test("matches model searches word by word", () => {
  const fields = ["google/Gemini 3.8 Flash", "google/gemini-3.8-flash"]
  assert.equal(matchesModelSearch("gemini flash", fields), true)
  assert.equal(matchesModelSearch("flash 3.8", fields), true)
  assert.equal(matchesModelSearch("google gemini", fields), true)
  assert.equal(matchesModelSearch("gemini pro", fields), false)
  assert.equal(matchesModelSearch("  ", fields), true)
  assert.equal(matchesModelSearch("gpt 5.6 sol", ["GPT-5.6 Sol", "gpt-5.6-sol"]), true)
})

/** Confirms per-provider approval choices survive validation and unsupported grants fail closed. */
test("validates and resolves provider approval policies", () => {
  for (const policy of ["on-request", "untrusted", "full-access"] as const) {
    const settings = validateAiModelSettings({
      ...DEFAULT_AI_MODEL_SETTINGS,
      providerApprovalPolicies: { codex: policy },
    })
    assert.equal(resolveProviderApprovalPolicy(settings, "codex"), policy)
    assert.equal(
      resolveProviderApprovalPolicy(settings, "claude-code"),
      "never"
    )
  }
  assert.throws(
    () => validateProviderApprovalPolicies({ "claude-code": "untrusted" }),
    /not supported/
  )
  assert.throws(
    () => validateProviderApprovalPolicies({ opencode: "bypassPermissions" }),
    /not supported/
  )
})

/** All providers expose native access choices while unsupported background assignments remain unsavable. */
test("validates native provider access choices and task restrictions", () => {
  for (const provider of ["claude-code", "opencode", "antigravity"] as const) {
    for (const policy of ["never", "on-request", "full-access"] as const) {
      assert.equal(
        validateProviderApprovalPolicies({ [provider]: policy })[provider],
        policy
      )
    }
  }
  assert.deepEqual(
    getAiProviderOptionsForTask("cardGeneration").map((option) => option.id),
    ["codex", "claude-code", "opencode", "antigravity"]
  )
})

/** A model the first Antigravity integration saved moves to the CLI's own model, instead of a turn the CLI refuses. */
test("moves a saved retired Antigravity model to its replacement", () => {
  const legacy = validateAiModelSettings({
    ...DEFAULT_AI_MODEL_SETTINGS,
    cardGenerationProvider: "antigravity",
    cardGenerationModel: "antigravity/default",
    cardGenerationEffort: "high",
  })
  assert.equal(legacy.cardGenerationProvider, "antigravity")
  assert.equal(legacy.cardGenerationModel, "gemini-3.8-flash")
  assert.equal(legacy.cardGenerationEffort, "default")
  assert.doesNotThrow(() => validateAiTaskProviders(legacy))
})

/** Keeps access-level menus ordered from least to most dangerous top-to-bottom. */
test("matches each provider's native access-level options", async () => {
  const { AI_PROVIDER_APPROVAL_POLICIES } = await import(
    "../lib/ai-model-settings.ts"
  )

  assert.deepEqual(AI_PROVIDER_APPROVAL_POLICIES.codex, [
    "on-request",
    "untrusted",
    "full-access",
  ])
  for (const provider of ["claude-code", "opencode"] as const) {
    assert.deepEqual(AI_PROVIDER_APPROVAL_POLICIES[provider], [
      "never",
      "on-request",
      "full-access",
    ])
  }
})

/** A catalogue row with the given reasoning levels. */
function row(id: string, reasoningEfforts: string[] = ["low", "medium", "high"], isDefault = false) {
  return { id, reasoningEfforts, ...(isDefault ? { isDefault: true } : {}) }
}

/** Confirms Auto picks the middle tier a plan has, newest first, and falls back to cheaper tiers. */
test("Auto picks the plan's middle-tier model and falls back to cheaper ones", () => {
  // Claude: Sonnet when the plan has it, Haiku when it does not.
  assert.deepEqual(
    resolveAutoAiModel("claude-code", "medium", [row("opus"), row("sonnet"), row("haiku")]),
    { model: "sonnet", effort: "medium" }
  )
  assert.deepEqual(
    resolveAutoAiModel("claude-code", "medium", [row("haiku"), row("claude-haiku-4-5-20251001", ["default"])]),
    { model: "haiku", effort: "medium" }
  )
  // Codex: the newest Terra, else the newest Luna, else the catalogue default.
  const codex = [
    row("gpt-6.2-sol", ["low", "medium", "high"], true),
    row("gpt-6.1-terra"),
    row("gpt-5.6-terra"),
    row("gpt-6-luna"),
    row("gpt-5.6-luna"),
  ]
  assert.equal(resolveAutoAiModel("codex", "medium", codex).model, "gpt-6.1-terra")
  assert.equal(
    resolveAutoAiModel("codex", "medium", codex.filter((option) => !option.id.endsWith("terra"))).model,
    "gpt-6-luna"
  )
  assert.equal(resolveAutoAiModel("codex", "medium", [codex[0]!]).model, "gpt-6.2-sol")
  // Gemini: Neon, else Hydrogen, else Flash; ACP providers take no reasoning level.
  assert.deepEqual(
    resolveAutoAiModel("opencode", "medium", [
      row("opencode/big-pickle", ["default"], true),
      row("google/gemini-4-hydrogen", ["default"]),
      row("google/gemini-4-neon", ["default"]),
      row("google/gemini-3.8-flash", ["default"]),
    ]),
    { model: "google/gemini-4-neon", effort: "default" }
  )
  assert.deepEqual(
    resolveAutoAiModel("antigravity", "medium", [
      row("gemini-3.8-flash", ["default"], true),
      row("claude-sonnet-4-6", ["default"]),
    ]),
    { model: "gemini-3.8-flash", effort: "default" }
  )
  assert.equal(
    resolveAutoAiModel("opencode", undefined, [row("opencode/big-pickle", ["default"], true)]).model,
    "opencode/big-pickle"
  )
})

/** Confirms Auto lowers an effort the chosen model lacks and keeps one it has. */
test("Auto keeps the saved effort when the chosen model accepts it", () => {
  assert.deepEqual(
    resolveAutoAiModel("codex", "xhigh", [row("gpt-6-luna", ["low", "medium"])]),
    { model: "gpt-6-luna", effort: "medium" }
  )
  assert.deepEqual(
    resolveAutoAiModel("codex", "high", [row("gpt-6-luna", ["low", "high"])]),
    { model: "gpt-6-luna", effort: "high" }
  )
  assert.deepEqual(
    resolveAutoAiModel("claude-code", "medium", [row("claude-haiku-4-5-20251001", ["default"])]),
    { model: "claude-haiku-4-5-20251001", effort: "default" }
  )
  assert.deepEqual(
    resolveAutoAiModel("claude-code", "high", [
      row("opus"),
      row("default", ["low"], true),
    ]),
    { model: "default", effort: "low" }
  )
  // Without a live catalogue, Blitz's own list stands in.
  assert.equal(resolveAutoAiModel("claude-code", "medium").model, "sonnet")
})

test("OpenCode Auto uses available Flash previews, aliases, and Lite models before the default", () => {
  for (const id of [
    "google/gemini-3-flash-preview",
    "google/gemini-flash-latest",
    "google/gemini-3.5-flash-lite",
    "google/gemini-flash-lite-latest",
  ]) {
    const catalog = [
      row("google/gemini-3.1-pro-preview", ["default"], true),
      row(id),
    ]
    assert.equal(resolveAutoAiModel("opencode", "default", catalog).model, id)
  }
})

/**
 * Confirms the default tiering is app behaviour, not a model: the picker never
 * lists it (nor as a "saved model"), every task starts on it, and it still
 * passes validation.
 */
test("The default tiering is never listed as a model, and every task starts on it", () => {
  for (const provider of ["codex", "claude-code", "opencode", "antigravity"] as const) {
    const options = getAiModelPickerOptions(provider, AUTO_AI_MODEL, [
      { ...row("only-model"), label: "Only model" },
    ])
    assert.deepEqual(
      options.map((option) => option.id),
      ["only-model"]
    )
  }
  assert.deepEqual(Object.values(DEFAULT_AI_MODELS), [
    AUTO_AI_MODEL,
    AUTO_AI_MODEL,
    AUTO_AI_MODEL,
  ])
  assert.equal(
    validateAiReasoningEffort("medium", AUTO_AI_MODEL, "replyEffort", "codex", {
      codex: [row("gpt-6-luna")],
    }),
    "medium"
  )
})
