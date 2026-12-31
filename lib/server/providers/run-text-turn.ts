/**
 * Routes one text turn through the selected provider and normalizes its events.
 *
 * Every provider runs through agent-engines: this module turns Blitz's access
 * settings into each runtime's thread options and hands the turn to
 * `engine-turn.ts`. Codex and Claude Code have their own engines; OpenCode
 * and Antigravity run on the library's ACP engine (`acp-providers.ts`).
 *
 * The same thread settings also prewarm an engine before a Teach session's
 * first turn (`prewarmProviderTextTurn`, claimed from `engine-pool.ts`) and
 * compact a saved thread on request (`compactProviderThread`), so neither can
 * drift from what a real turn sends. A chat's thread can also stay open between
 * its turns, or be opened before one (`openProviderThread`, held in
 * `open-threads.ts`). None of these apply to the ACP providers, whose engine
 * cannot prewarm or compact.
 */
import type {
  AgentRequest,
  ClaudeThreadOptions,
  CodexEngineOptions,
  CodexThreadOptions,
  Engine,
  PortableTranscript,
  Thread,
  ThreadOptions,
  TurnInput,
  TurnLimits,
} from "agent-engines"

import {
  CardChatError,
  type CardChatEvent,
  type CardChatResult,
} from "../card-chat.ts"
import { claudeBackgroundLimits } from "../spending-limits.ts"
import { providerThreadFeatures } from "../../provider-thread-features.ts"
import {
  AUTO_AI_MODEL,
  resolveAutoAiModel,
  type AiProviderId,
  type AiReasoningEffort,
} from "../../ai-model-settings.ts"
import type { ChatAccess } from "../../chat-access.ts"
import {
  isWebResearchTurn,
  providerExecutionInstructions,
  resolveProviderExecution,
} from "../../provider-execution.ts"
import { LABS_DIRECTORY } from "../../labs/app.ts"
import { PROJECT_SOURCES_DIRECTORY, PROJECT_STATE_DIRECTORY } from "../project-agent.ts"
import {
  checkAntigravityInstalled,
  checkProviderAvailability,
} from "./registry.ts"
import { validateCodexModelSelection } from "./codex-models.ts"
import { resolveAutoSelection } from "./model-catalogs.ts"
import { codexRuntimeInstructionsIfInstalled } from "./codex-runtime.ts"
import {
  createClaudeEngine,
  createCodexEngine,
  providerModelOptions,
  type EngineProviderId,
} from "./engines.ts"
import {
  compactThreadIfFull,
  runEngineCompaction,
  runEngineTurn,
  type EngineCompactionResult,
  type EngineTurnRequest,
  type TurnProviderId,
} from "./engine-turn.ts"
import {
  claimPrewarmedEngine,
  offerPrewarmedEngine,
  prewarmedEngineKey,
  withdrawPrewarmedEngine,
  type ToolCallHandler,
} from "./engine-pool.ts"
import {
  hasOpenThread,
  holdOpenThread,
  isOpenThreadBusy,
  openThreadSettings,
  openThreadWork,
  takeOpenThread,
  workOnOpenThread,
  type OpenThread,
} from "./open-threads.ts"
import {
  ACP_PROVIDER_NAMES,
  acpAccess,
  acpPrompt,
  createAcpProviderEngine,
  isAcpProvider,
  type AcpProviderId,
  type AcpSpawn,
} from "./acp-providers.ts"
import { withTurnImages, type TurnImages } from "./turn-images.ts"
import type {
  ProviderImageAttachment,
  ProviderModelOption,
  ProviderSelection,
} from "./types.ts"

/** Upper bound for reading the Codex catalogue before a turn. */
const CATALOG_TIMEOUT_MS = 5_000

/**
 * Codex settings for workspace-write turns: writes stay inside the workspace
 * and the temporary folders, with no network. Shells and most tools need
 * somewhere temporary: without one, even writing a file with a heredoc fails.
 */
const WORKSPACE_WRITE_CONFIG = {
  "sandbox_workspace_write.network_access": false,
  "sandbox_workspace_write.exclude_slash_tmp": false,
  "sandbox_workspace_write.exclude_tmpdir_env_var": false,
} as const

/**
 * Claude Code settings Blitz applies to every turn: user hooks are not tools,
 * so they never act on Blitz's turns.
 */
const BLITZ_CLAUDE_SETTINGS = { disableAllHooks: true } as const

/**
 * Claude Agent SDK options Blitz applies to every turn. Hooks are off, and so
 * are the SDK's hook lifecycle events, which agent-engines turns on by default
 * from 0.4.0: Blitz shows no hook activity, so the stream stays as it was.
 */
const BLITZ_CLAUDE_SDK_OPTIONS = {
  settings: BLITZ_CLAUDE_SETTINGS,
  includeHookEvents: false,
} as const

/**
 * A project's folders that are asked about below Full access: the learner's
 * originals, Blitz's own records, and labs, whose code Blitz runs.
 */
const CLAUDE_ASKED_FOLDERS = [
  PROJECT_SOURCES_DIRECTORY,
  PROJECT_STATE_DIRECTORY,
  LABS_DIRECTORY,
] as const

/** Shell commands Claude Code counts as edits, so Accept edits would run them unasked. */
const CLAUDE_FILE_COMMANDS = ["rm", "rmdir", "mv", "cp", "mkdir", "touch", "sed"] as const

/**
 * Claude Code settings for a chat below Full access. A rule to ask wins over
 * both Accept edits and Auto. A rule about editing a folder doesn't cover
 * deleting it from a shell, so commands have rules of their own: every one that
 * changes files, or in Auto, which should keep going, those that would remove
 * one of the folders asked about.
 */
function claudeChatSettings(access: Exclude<ChatAccess, "full">) {
  const commands =
    access === "auto"
      ? CLAUDE_ASKED_FOLDERS.flatMap((folder) => [`rm *${folder}*`, `mv *${folder}*`])
      : CLAUDE_FILE_COMMANDS.map((command) => `${command} *`)
  return {
    ...BLITZ_CLAUDE_SETTINGS,
    permissions: {
      ask: [
        ...CLAUDE_ASKED_FOLDERS.map((folder) => `Edit(${folder}/**)`),
        ...commands.map((command) => `Bash(${command})`),
      ],
    },
  }
}

/** Claude Code's access for each chat level. Plan is a mode, which hands over to Accept edits once approved. */
const CLAUDE_CHAT_ACCESS = {
  plan: "accept-edits",
  ask: "ask",
  edits: "accept-edits",
  auto: "auto",
  full: "full",
} as const satisfies Record<ChatAccess, ThreadOptions["access"]>

/** Claude Code's built-in tool that carries a schema-checked reply. */
const STRUCTURED_OUTPUT_TOOL = "StructuredOutput"

/** The only Claude Code tools a research turn gets: web search and page fetch. */
const CLAUDE_RESEARCH_TOOLS = ["WebSearch", "WebFetch"] as const

/** Provider-aware text request accepted by chat and generation callers. */
export interface RunProviderTextTurnRequest {
  /** Provider integration selected for this turn. */
  readonly providerId: AiProviderId
  /** Optional local account or profile key. */
  readonly providerInstanceId?: string
  /** Provider model identifier. */
  readonly model?: string
  /** Provider-neutral reasoning level. */
  readonly effort?: string
  /** Absolute workspace used by the provider. */
  readonly workspaceDirectory: string
  /** Bounded prompt text. */
  readonly prompt: string
  /** Optional bounded native image attachments for multimodal providers. */
  readonly attachments?: readonly ProviderImageAttachment[]
  /**
   * Files the model reads as documents, by absolute path. Claude Code sends
   * PDFs and text files as document content; Codex is told their paths.
   * OpenCode turns ignore them, so callers only pass files to a provider that
   * reads them and keep the extracted text for the others.
   */
  readonly files?: readonly { path: string; name?: string; mediaType?: string }[]
  /** Application-owned instructions sent through a provider instruction channel. */
  readonly developerInstructions?: string
  /** Existing provider session to resume. */
  readonly threadId?: string
  /**
   * Saved Codex or Claude Code session to copy into a new one instead of
   * resuming `threadId`, through `throughTurnId` when given. `onCopied` is told
   * the new session's ID once it exists. OpenCode ignores it.
   */
  readonly fork?: EngineTurnRequest["fork"]
  /** Compacts the Codex or Claude Code thread before the turn. OpenCode ignores it. */
  readonly compactFirst?: boolean
  /** Prompt sent instead of `prompt` when `compactFirst` compacted the thread. */
  readonly compactedPrompt?: string
  /**
   * Drops this Codex or Claude Code turn and the ones after it before the new
   * turn runs, so a reply is redone in place. OpenCode ignores it.
   */
  readonly rewindBeforeTurnId?: string
  /** Reports Codex or Claude Code context usage on the result. OpenCode ignores it. */
  readonly readContextUsage?: boolean
  /** Keeps the agent's notes between tools out of the reply, in its thought instead. */
  readonly separateNotes?: boolean
  /**
   * Conversation from another provider's session, carried into a new session.
   * Ignored when resuming or forking, since the session already holds its history.
   */
  readonly seed?: PortableTranscript
  /** Whether this turn should use a disposable session. */
  readonly ephemeral?: boolean
  /**
   * Tells a new Codex thread the names of the learner's own MCP tools, which
   * waits for every one of their servers to start. Defaults to on for chats and
   * off for `ephemeral` turns. Without it the model can still search for them.
   */
  readonly listMcpTools?: boolean
  /** Hosted search mode for providers that support it. */
  readonly webSearchMode?: "cached" | "indexed" | "live" | "disabled"
  /** Sandbox policy for the selected provider. */
  readonly sandbox?: "read-only" | "workspace-write" | "danger-full-access"
  /** Provider approval policy. */
  readonly approvalPolicy?: "untrusted" | "on-request" | "never" | "full-access"
  /**
   * A chat's access level, already one the provider has. It picks Claude
   * Code's permission mode; Codex takes its policy from the caller's thread
   * settings, and the ACP providers ask about everything short of Full access.
   */
  readonly access?: ChatAccess
  /**
   * `plan` proposes a plan for approval before changing anything (Codex and
   * Claude Code). Once it is approved the agent carries it out, with edits in
   * its folder allowed. The other providers' turns ignore it.
   */
  readonly mode?: "plan"
  /** Caller cancellation signal. */
  readonly signal?: AbortSignal
  /** Wall-clock turn deadline. */
  readonly timeoutMs?: number
  /**
   * JSON Schema the reply must match, for background generation. Codex and
   * Claude Code enforce it and return the parsed reply as `output`; OpenCode
   * cannot, so its turns run without it and the caller parses the text as
   * before. Write it with `lib/json-schema.ts` so Codex's strict mode accepts it.
   */
  readonly outputSchema?: Record<string, unknown>
}

/** Codex settings a caller owns outright, such as the chat agent's policy and tools. */
export interface CodexTurnOverrides {
  /** Thread settings applied over Blitz's defaults; `config` entries are merged. */
  readonly thread?: CodexThreadOptions
  /** Answers the thread's `dynamicTools` calls. */
  readonly onToolCall?: CodexEngineOptions["onToolCall"]
}

/** Callbacks and test seams for one provider turn. */
export type ProviderTextTurnOptions = {
  /** Receives normalized product events. */
  readonly onEvent?: (event: CardChatEvent) => void
  /** Answers one approval, question, or elicitation from any provider. Omission refuses it. */
  readonly onRequest?: (
    request: AgentRequest,
    providerId: TurnProviderId
  ) => Promise<void>
  /** Codex thread settings and host tools owned by the caller. */
  readonly codex?: CodexTurnOverrides
  /**
   * Spending caps for a background Claude Code turn; undefined runs it
   * uncapped. Defaults to `claudeBackgroundLimits`, which caps only an
   * API-key sign-in. Tests pass a fixed answer.
   */
  readonly backgroundLimits?: () => Promise<TurnLimits | undefined>
  /** Runtime Codex catalog already read by the caller, so the turn need not read it again. */
  readonly codexModelCatalog?: readonly ProviderModelOption[]
  /** Starts the OpenCode or Antigravity process for a turn; tests pass a fake ACP peer. */
  readonly spawnOpenCode?: AcpSpawn
  /**
   * Keeps the thread open after the turn under this key, and uses the one left
   * there when its settings match (Codex and Claude Code; see
   * `open-threads.ts`). Every turn of a chat must pass the chat's key, so that
   * one which can't reuse the thread closes it.
   */
  readonly openThreadKey?: string
  /** Creates the Codex or Claude Code engine for a turn; tests pass a fake. */
  readonly createEngine?: (
    providerId: EngineProviderId,
    options: {
      onToolCall?: CodexEngineOptions["onToolCall"]
      effortSelected: boolean
    }
  ) => Engine
}

/** Resolves after `ms`, or rejects with a transport error, for bounded catalogue reads. */
function withTimeout<T>(operation: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    operation,
    new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("The catalogue read timed out")),
        ms
      )
    }),
  ]).finally(() => clearTimeout(timer))
}

/**
 * Codex thread settings for a turn: Blitz's approval policy and sandbox,
 * hosted search, the workspace-only write rules, and MCP tool names listed for
 * the model where the turn may want them, then the caller's overrides on top.
 * Blitz sets no MCP servers of its own, so the names come from the user's Codex
 * config, which the app-server loads for every thread; with none configured the
 * listing is skipped.
 */
export function codexThreadOptions(
  request: RunProviderTextTurnRequest,
  overrides: CodexThreadOptions = {}
): CodexThreadOptions {
  const sandbox = request.sandbox ?? "read-only"
  const approvalPolicy =
    request.approvalPolicy === "full-access"
      ? "never"
      : (request.approvalPolicy ?? "on-request")
  const effectiveSandbox = overrides.sandbox ?? sandbox
  return {
    approvalPolicy,
    sandbox,
    listMcpTools: request.listMcpTools ?? !request.ephemeral,
    ...(request.ephemeral === undefined
      ? {}
      : { ephemeral: request.ephemeral }),
    ...overrides,
    config: {
      ...(request.webSearchMode === undefined
        ? {}
        : { web_search: request.webSearchMode }),
      ...(effectiveSandbox === "workspace-write" ? WORKSPACE_WRITE_CONFIG : {}),
      ...overrides.config,
    },
  }
}

/**
 * Claude Code thread settings for a turn.
 *
 * Background generation runs fully isolated: no settings, skills, plugins,
 * hooks, MCP servers, or tools. A turn with an `outputSchema` keeps exactly
 * one tool, Claude Code's own StructuredOutput, which is how the SDK returns a
 * schema-checked reply; every other tool is still refused. Chat turns load the user's own Claude Code
 * setup (user-level settings only; project and local settings would come from
 * workspaces the agent can write to) and run in the permission mode of the
 * chat's access level. Without a level, full access bypasses prompts,
 * on-request routes prompts to Blitz, and never or read-only deny anything
 * that would need approval, which is how lessons run.
 */
export function claudeThreadSettings(
  request: RunProviderTextTurnRequest
): Pick<ThreadOptions, "access" | "claude"> {
  const persist = request.ephemeral ? { persistSession: false } : {}
  // Research is background work too, but keeps Claude Code's own web search
  // and page fetch: nothing that reads files, runs commands or edits.
  if (isWebResearchTurn(request))
    return {
      access: "read-only",
      claude: {
        settingSources: [],
        strictMcpConfig: true,
        skills: [],
        tools: [...CLAUDE_RESEARCH_TOOLS],
        allowedTools: [...CLAUDE_RESEARCH_TOOLS],
        permissionMode: "dontAsk",
        extra: {
          ...BLITZ_CLAUDE_SDK_OPTIONS,
          extraArgs: { "safe-mode": null, restricted: null },
          ...persist,
        },
      },
    }
  const background =
    request.ephemeral ||
    !request.approvalPolicy ||
    request.webSearchMode === "disabled"
  if (background)
    return {
      claude: {
        settingSources: [],
        strictMcpConfig: true,
        skills: [],
        tools: [],
        // A blanket deny would also refuse StructuredOutput; with no built-in
        // tools and no MCP servers it is the only tool left, and "dontAsk"
        // refuses anything that is not explicitly allowed.
        ...(request.outputSchema
          ? { allowedTools: [STRUCTURED_OUTPUT_TOOL] }
          : { disallowedTools: ["*"] }),
        permissionMode: "dontAsk",
        extra: {
          ...BLITZ_CLAUDE_SDK_OPTIONS,
          extraArgs: { "safe-mode": null, restricted: null },
          ...persist,
        },
      },
    }
  const claude: ClaudeThreadOptions = {
    settingSources: ["user"],
    extra: { ...BLITZ_CLAUDE_SDK_OPTIONS, ...persist },
  }
  if (request.approvalPolicy === "full-access")
    return { access: "full", claude }
  if (request.access)
    return {
      access: CLAUDE_CHAT_ACCESS[request.access],
      claude: {
        ...claude,
        // Searching the web changes nothing, so no level asks about it.
        allowedTools: ["WebSearch"],
        extra: {
          ...claude.extra,
          ...(request.access === "full"
            ? {}
            : { settings: claudeChatSettings(request.access) }),
        },
      },
    }
  // Claude Code has no OS sandbox, so read-only also removes the write tools.
  if (request.sandbox === "read-only") return { access: "read-only", claude }
  if (request.approvalPolicy === "never")
    return { claude: { ...claude, permissionMode: "dontAsk" } }
  return { access: "ask", claude }
}

/** Creates the real engine for one turn. */
function defaultEngine(
  providerId: EngineProviderId,
  options: {
    onToolCall?: CodexEngineOptions["onToolCall"]
    effortSelected: boolean
  }
): Engine {
  return providerId === "codex"
    ? createCodexEngine(
        options.onToolCall ? { onToolCall: options.onToolCall } : {}
      )
    : createClaudeEngine({ effortSelected: options.effortSelected })
}

/** Resolves Auto and checks the resulting selection against the same Codex catalogue. */
async function checkCodexSelection(
  engine: Engine,
  selection: ProviderSelection,
  hasImages: boolean,
  catalog: readonly ProviderModelOption[] | undefined
): Promise<ProviderSelection> {
  let models = catalog
  if (!models) {
    try {
      models = providerModelOptions(
        await withTimeout(engine.models(), CATALOG_TIMEOUT_MS)
      )
    } catch (error) {
      throw new CardChatError(
        "transport",
        "Codex model capabilities could not be checked before this turn",
        error
      )
    }
  }
  if (selection.model === AUTO_AI_MODEL) {
    const imageModels = hasImages
      ? models.filter((model) => model.inputModalities?.includes("image"))
      : models
    // When no model supports images, let the normal validation report why.
    const { model, effort } = resolveAutoAiModel(
      "codex",
      selection.effort,
      imageModels.length ? imageModels : models
    )
    selection = { ...selection, model, effort }
  }
  const selectedModel =
    selection.model === "default"
      ? models.find((model) => model.isDefault)
      : models.find((model) => model.id === selection.model)
  if (selection.model !== "default" && !selectedModel)
    throw new CardChatError(
      "model-unavailable",
      `${selection.model} isn't available on your Codex account.`
    )
  if (!selectedModel) {
    if (selection.effort || hasImages)
      throw new CardChatError(
        "invalid-input",
        "Codex default model capabilities are unavailable"
      )
    return selection
  }
  try {
    validateCodexModelSelection(
      models,
      {
        model: selectedModel.id,
        ...(selection.effort === undefined ? {} : { effort: selection.effort }),
      },
      hasImages
    )
  } catch (error) {
    throw new CardChatError(
      "invalid-input",
      error instanceof Error
        ? error.message
        : "Codex model selection is invalid",
      error
    )
  }
  return selection
}

/** Thread settings for one turn, before an engine exists. */
type EngineThreadSetup = {
  /** Thread options the turn starts or resumes with. */
  readonly thread: ThreadOptions
  /** Whether an effort is set, which changes the Claude Code launch environment. */
  readonly effortSelected: boolean
}

/**
 * Checks that the installed ACP provider is a supported, signed-in release
 * before its turn starts, since its ACP engine only finds out once a session
 * opens.
 *
 * OpenCode's check reads local files and takes well under a second.
 * Antigravity's sign-in check asks its service for the account's models,
 * which would add about two seconds to every turn, so its turns check only
 * that a supported CLI is installed, and a signed-out CLI asks for sign-in
 * when the session opens.
 */
async function checkAcpProviderReady(
  providerId: AcpProviderId,
  request: RunProviderTextTurnRequest
): Promise<void> {
  if (providerId === "antigravity") {
    const version = await checkAntigravityInstalled()
    if (version) throw new CardChatError("transport", version)
    return
  }
  const availability = await checkProviderAvailability("opencode", {
    workspaceDirectory: request.workspaceDirectory,
    providerInstanceId: request.providerInstanceId,
    signal: request.signal,
  })
  if (!availability.available || availability.authenticated === false)
    throw new CardChatError("transport", availability.message)
}

/**
 * Builds the thread options for a turn from Blitz's selection and access
 * settings.
 *
 * @throws CardChatError for a policy or effort the provider cannot honour.
 */
async function engineThreadSetup(
  providerId: TurnProviderId,
  request: RunProviderTextTurnRequest,
  selection: ProviderSelection,
  instructions: string,
  options: Pick<ProviderTextTurnOptions, "backgroundLimits" | "codex">
): Promise<EngineThreadSetup> {
  let model: string | undefined
  let effort: string | undefined
  let settings: Pick<
    ThreadOptions,
    "access" | "claude" | "codex" | "limits" | "mode"
  >
  if (isAcpProvider(providerId)) {
    if (request.sandbox === "workspace-write")
      throw new CardChatError(
        "invalid-input",
        "This provider cannot enforce a workspace-only OS sandbox. Choose approval mode or full access."
      )
    if (selection.model.trim() && selection.model !== "default")
      model = selection.model
    if (selection.effort && selection.effort !== "default")
      throw new CardChatError(
        "invalid-input",
        `${ACP_PROVIDER_NAMES[providerId]} reasoning level is unsupported for this model`
      )
    // `default` reasserts the mode the session opened in: on OpenCode, the
    // Blitz agent this turn defines; on Antigravity, the CLI's configured
    // default, which out of the box asks before edits and commands.
    settings = { access: acpAccess(request), mode: "default" }
  } else if (providerId === "claude-code") {
    if (request.approvalPolicy === "untrusted")
      throw new CardChatError(
        "invalid-input",
        "Claude Code supports on-request approvals, not Codex untrusted mode"
      )
    if (request.sandbox === "workspace-write")
      throw new CardChatError(
        "invalid-input",
        "Claude Code cannot enforce Blitz's workspace-only OS sandbox. Choose approval mode or full access."
      )
    if (selection.model.trim() && selection.model !== "default")
      model = selection.model.replace(
        /^claude-(sonnet|opus|haiku|fable)$/,
        "$1"
      )
    // The Claude engine checks the model and effort against the installed
    // runtime's own catalogue before the turn starts, and Blitz reports a
    // mismatch as invalid input, so no stale local list can reject a valid
    // choice here.
    if (selection.effort && selection.effort !== "default")
      effort = selection.effort
    settings = claudeThreadSettings(request)
    // Background work on a per-token sign-in gets Claude Code's own caps.
    // Chats and Teach are never capped, and Codex and OpenCode cannot be.
    if (request.ephemeral && providerThreadFeatures(providerId).spendingCaps) {
      const limits = await (options.backgroundLimits ?? claudeBackgroundLimits)()
      if (limits) settings = { ...settings, limits }
    }
  } else {
    if (selection.model !== "default") model = selection.model
    effort = selection.effort
    settings = {
      codex: codexThreadOptions(request, options.codex?.thread),
    }
  }
  return {
    thread: {
      cwd: request.workspaceDirectory,
      ...(model ? { model } : {}),
      ...(effort ? { effort } : {}),
      // ACP has no instruction channel; the prompt carries them instead.
      ...(instructions && !isAcpProvider(providerId) ? { instructions } : {}),
      ...(request.outputSchema ? { outputSchema: request.outputSchema } : {}),
      ...settings,
      // A resumed or copied session already holds its own history.
      ...(request.seed && !request.threadId && !request.fork
        ? { seed: request.seed }
        : {}),
    },
    effortSelected: effort !== undefined,
  }
}

/**
 * Creates a Codex engine whose host tool handler can be pointed at a turn
 * later, so a prewarmed engine serves whichever turn claims it.
 */
function rebindableCodexEngine(): {
  engine: Engine
  bindToolCalls: (handler: ToolCallHandler | undefined) => void
} {
  let current: ToolCallHandler | undefined
  const engine = createCodexEngine({
    onToolCall: (call) =>
      current
        ? current(call)
        : Promise.resolve({ text: "This tool is not available.", success: false }),
  })
  return { engine, bindToolCalls: (handler) => void (current = handler) }
}

/**
 * Creates an engine whose thread can stay open between turns, so on Codex its
 * host tools must follow whichever turn is running.
 */
function holdableEngine(
  providerId: EngineProviderId,
  effortSelected: boolean,
  options: Pick<ProviderTextTurnOptions, "createEngine">
): Pick<OpenThread, "engine" | "bindToolCalls"> {
  if (options.createEngine)
    return { engine: options.createEngine(providerId, { effortSelected }) }
  return providerId === "codex"
    ? rebindableCodexEngine()
    : { engine: createClaudeEngine({ effortSelected }) }
}

/**
 * Takes a prewarmed engine for this turn when one is waiting. Claude Code's
 * prewarm opens a new thread's process, so only a new thread claims it;
 * Codex's starts the app-server, which any of its turns can use. Tests that
 * pass their own engine factory never use the pool.
 */
function claimEngine(
  providerId: EngineProviderId,
  request: RunProviderTextTurnRequest,
  effortSelected: boolean,
  options: ProviderTextTurnOptions
): Engine | undefined {
  if (options.createEngine) return undefined
  if (providerId === "claude-code" && (request.threadId || request.fork))
    return undefined
  const pooled = claimPrewarmedEngine(
    prewarmedEngineKey(providerId, request.workspaceDirectory, effortSelected)
  )
  pooled?.bindToolCalls?.(options.codex?.onToolCall)
  return pooled?.engine
}

/**
 * Builds a turn's input from its text, images and files. Plain text when there
 * is neither, so a text-only turn stays a string.
 */
function turnInput(
  text: string,
  images: TurnImages,
  files: RunProviderTextTurnRequest["files"]
): TurnInput {
  if (!images.length && !files?.length) return text
  return {
    text,
    ...(images.length ? { images } : {}),
    ...(files?.length
      ? {
          files: files.map((file) => ({
            type: "path" as const,
            ...file,
          })),
        }
      : {}),
  }
}

/**
 * Leaves out the options a provider's runtime does not support, as
 * `lib/provider-thread-features.ts` lists them, so a turn never sends one.
 * The engines throw `UnsupportedFeatureError` for an unsupported option rather
 * than dropping it, and callers such as background generation pass the same
 * request to every provider: OpenCode's ACP engine gets no reply schema, plan
 * mode, files, fork, compaction, rewind, or context usage read, and its text is
 * parsed as before.
 *
 * @param request - The turn as the caller asked for it.
 * @returns The same turn without the unsupported options.
 */
export function supportedTurnRequest<T extends Omit<RunProviderTextTurnRequest, "prompt">>(
  request: T
): T {
  const features = providerThreadFeatures(request.providerId)
  const {
    outputSchema,
    mode,
    files,
    fork,
    compactFirst,
    compactedPrompt,
    rewindBeforeTurnId,
    readContextUsage,
    ...rest
  } = request
  return {
    ...rest,
    ...(outputSchema && features.outputSchema ? { outputSchema } : {}),
    ...(mode && features.planMode ? { mode } : {}),
    ...(files?.length && features.documents ? { files } : {}),
    ...(fork && features.fork ? { fork } : {}),
    ...(compactFirst && features.compact
      ? { compactFirst, ...(compactedPrompt ? { compactedPrompt } : {}) }
      : {}),
    ...(rewindBeforeTurnId && features.rewind ? { rewindBeforeTurnId } : {}),
    ...(readContextUsage && features.contextUsage ? { readContextUsage } : {}),
  } as T
}

/** Runs one turn of any provider through agent-engines. */
async function runEngineProviderTurn(
  providerId: TurnProviderId,
  requested: RunProviderTextTurnRequest,
  images: TurnImages,
  selection: ProviderSelection,
  instructions: string,
  options: ProviderTextTurnOptions
): Promise<CardChatResult> {
  const request = supportedTurnRequest(requested)
  // Codex's engine can list models before it opens a thread, so Auto and
  // validation use one catalogue, including support for image attachments.
  const setup =
    providerId === "codex"
      ? undefined
      : await engineThreadSetup(
          providerId, request, selection, instructions, options
        )
  const effortSelected = setup?.effortSelected ?? false
  // A fake ACP peer in tests stands in for the installed CLI as well.
  if (isAcpProvider(providerId) && !options.spawnOpenCode)
    await checkAcpProviderReady(providerId, request)
  // A turn in plan mode changes how its thread behaves, so it never shares one.
  const holds =
    options.openThreadKey !== undefined &&
    providerThreadFeatures(providerId).prewarm &&
    !request.mode
  let bindToolCalls: OpenThread["bindToolCalls"]
  let engine: Engine
  if (isAcpProvider(providerId))
    engine = createAcpProviderEngine(
      providerId,
      request,
      request.workspaceDirectory,
      options.spawnOpenCode
    )
  else if (holds)
    ({ engine, bindToolCalls } = holdableEngine(providerId, effortSelected, options))
  else
    engine =
      claimEngine(providerId, request, effortSelected, options) ??
      (options.createEngine ?? defaultEngine)(providerId, {
        ...(options.codex?.onToolCall
          ? { onToolCall: options.codex.onToolCall }
          : {}),
        effortSelected,
      })
  let thread: ThreadOptions
  try {
    if (setup) {
      thread = setup.thread
    } else {
      const checked = await checkCodexSelection(
        engine,
        selection,
        Boolean(request.attachments?.length),
        options.codexModelCatalog
      )
      const codexSetup = await engineThreadSetup(
        providerId, request, checked, instructions, options
      )
      thread = codexSetup.thread
    }
  } catch (error) {
    await engine.close().catch(() => undefined)
    throw error
  }
  const key = options.openThreadKey
  const settings = openThreadSettings(providerId, thread)
  let openThread: Thread | undefined
  if (key !== undefined) {
    // A copy or a seeded conversation starts a thread of its own. Asking with
    // no settings still closes the one waiting, so only this turn has the chat.
    const reuses =
      holds && !request.fork && !(request.seed && !request.threadId)
    const open = await takeOpenThread(key, {
      settings: reuses ? settings : "",
      ...(request.threadId ? { threadId: request.threadId } : {}),
    })
    if (open) {
      await engine.close().catch(() => undefined)
      engine = open.engine
      bindToolCalls = open.bindToolCalls
      openThread = open.thread
    }
    bindToolCalls?.(options.codex?.onToolCall)
  }
  return runEngineTurn(
    {
      providerId,
      engine,
      thread,
      ...(openThread ? { openThread } : {}),
      ...(key !== undefined && holds
        ? {
            keepOpen: (kept) => {
              bindToolCalls?.(undefined)
              holdOpenThread(key, {
                settings,
                fresh: false,
                opening: Promise.resolve({
                  engine,
                  thread: kept,
                  ...(bindToolCalls ? { bindToolCalls } : {}),
                }),
              })
            },
          }
        : {}),
      ...(request.threadId ? { threadId: request.threadId } : {}),
      // An ACP agent reports a turn as started before it checks a reloaded session.
      ...(isAcpProvider(providerId) ? { confirmResume: true } : {}),
      ...(request.fork ? { fork: request.fork } : {}),
      ...(request.mode ? { turnOptions: { mode: request.mode } } : {}),
      ...(request.compactFirst ? { compactFirst: true } : {}),
      ...(request.compactFirst && request.compactedPrompt
        ? { compactedInput: turnInput(request.compactedPrompt, images, request.files) }
        : {}),
      ...(request.rewindBeforeTurnId
        ? { rewindBeforeTurnId: request.rewindBeforeTurnId }
        : {}),
      ...(request.readContextUsage ? { readContextUsage: true } : {}),
      ...(request.separateNotes ? { separateNotes: true } : {}),
      input: turnInput(
        // ACP has no instruction channel, so the prompt carries them.
        isAcpProvider(providerId)
          ? acpPrompt(request.prompt, instructions)
          : request.prompt,
        images,
        request.files
      ),
      ...(request.signal === undefined ? {} : { signal: request.signal }),
      ...(request.timeoutMs === undefined
        ? {}
        : { timeoutMs: request.timeoutMs }),
    },
    {
      ...(options.onEvent ? { onEvent: options.onEvent } : {}),
      ...(options.onRequest
        ? {
            onRequest: (agentRequest) =>
              options.onRequest!(agentRequest, providerId),
          }
        : {}),
    }
  )
}

/**
 * Resolves a turn's provider selection and the instructions it sends: the
 * caller's, the execution policy's, and Codex's runtime notes. Codex resolves
 * Auto separately because its preflight already reads the model catalogue.
 *
 * @throws CardChatError when the execution settings are invalid.
 */
async function turnBasics(
  request: RunProviderTextTurnRequest
): Promise<{ selection: ProviderSelection; instructions: string }> {
  const requested: ProviderSelection = {
    providerId: request.providerId,
    ...(request.providerInstanceId
      ? { providerInstanceId: request.providerInstanceId }
      : {}),
    model: request.model?.trim() || "default",
    ...(request.effort?.trim()
      ? { effort: request.effort.trim() as AiReasoningEffort }
      : {}),
  }
  let execution
  try {
    execution = resolveProviderExecution({
      providerId: request.providerId,
      workspaceDirectory: request.workspaceDirectory,
      sandbox: request.sandbox,
      approvalPolicy: request.approvalPolicy,
      ephemeral: request.ephemeral,
      webSearchMode: request.webSearchMode,
    })
  } catch (error) {
    throw new CardChatError(
      "invalid-input",
      error instanceof Error ? error.message : "Provider settings are invalid",
      error
    )
  }
  // Codex skills (such as PDF reading) expect the desktop app's bundled tools.
  const runtimeInstructions =
    request.providerId === "codex"
      ? await codexRuntimeInstructionsIfInstalled()
      : undefined
  const instructions = [
    request.developerInstructions?.trim(),
    providerExecutionInstructions(execution),
    runtimeInstructions,
  ]
    .filter(Boolean)
    .join("\n\n")
  const selection =
    request.providerId === "codex"
      ? requested
      : await resolveAutoSelection(requested)
  return { selection, instructions }
}

/**
 * Starts the runtime for a turn that has not been sent yet, and leaves the
 * engine in the pool for that turn to claim. On Claude Code it also opens the
 * new thread's process with the exact options the turn will use. Only new
 * Codex or Claude Code threads are worth prewarming; anything else is a no-op.
 *
 * @param request - The turn as it will be sent, minus its prompt.
 * @returns Whether an engine was offered. Never throws.
 */
export async function prewarmProviderTextTurn(
  request: Omit<RunProviderTextTurnRequest, "prompt">
): Promise<boolean> {
  if (
    (request.providerId !== "codex" && request.providerId !== "claude-code") ||
    !providerThreadFeatures(request.providerId).prewarm
  )
    return false
  if (request.threadId) return false
  const providerId = request.providerId
  let key: string | undefined
  let engine: Engine | undefined
  try {
    const turn = supportedTurnRequest({ ...request, prompt: "" })
    const { selection, instructions } = await turnBasics(turn)
    const setup = await engineThreadSetup(providerId, turn, selection, instructions, {})
    key = prewarmedEngineKey(
      providerId,
      request.workspaceDirectory,
      providerId === "claude-code" && setup.effortSelected
    )
    let bindToolCalls: ((handler: ToolCallHandler | undefined) => void) | undefined
    if (providerId === "codex") {
      const codex = rebindableCodexEngine()
      engine = codex.engine
      bindToolCalls = codex.bindToolCalls
    } else engine = createClaudeEngine({ effortSelected: setup.effortSelected })
    // Offered before it is ready, so a turn arriving meanwhile still claims it.
    offerPrewarmedEngine(key, engine, bindToolCalls)
    await engine.prewarm(providerId === "claude-code" ? setup.thread : undefined)
    return true
  } catch (error) {
    if (key && engine) withdrawPrewarmedEngine(key, engine)
    console.warn("Provider could not be prewarmed", {
      message: error instanceof Error ? error.message : "Unknown error",
    })
    return false
  }
}

/**
 * Opens a chat's thread before its next turn is sent, and leaves it for that
 * turn to take, so its reply does not wait for the runtime, the conversation,
 * and the learner's tools to load.
 *
 * @param key - The chat's open-thread key, which its turn passes as `openThreadKey`.
 * @param request - The turn as it will be sent, minus its prompt.
 * @param options.onUnused - Runs if the thread fails to open or no turn comes for it.
 * @returns Whether a thread is open or opening. Never throws.
 */
export async function openProviderThread(
  key: string,
  request: Omit<RunProviderTextTurnRequest, "prompt">,
  options: Pick<
    ProviderTextTurnOptions,
    "codex" | "codexModelCatalog" | "createEngine"
  > & { readonly onUnused?: () => void | Promise<void> } = {}
): Promise<boolean> {
  const { providerId, threadId } = request
  if (
    (providerId !== "codex" && providerId !== "claude-code") ||
    !providerThreadFeatures(providerId).prewarm
  )
    return false
  let engine: Engine | undefined
  try {
    const turn = supportedTurnRequest({ ...request, prompt: "" })
    const { selection, instructions } = await turnBasics(turn)
    const checked =
      providerId === "codex" ? await resolveAutoSelection(selection) : selection
    const { thread, effortSelected } = await engineThreadSetup(
      providerId, turn, checked, instructions, options
    )
    const settings = openThreadSettings(providerId, thread)
    // The last turn may have left this very thread open.
    if (hasOpenThread(key, { settings, ...(threadId ? { threadId } : {}) }))
      return true
    // A second runtime mustn't open a conversation that is being compacted.
    if (isOpenThreadBusy(key)) return false
    const held = holdableEngine(providerId, effortSelected, options)
    const opened = held.engine
    engine = opened
    const opening = (async (): Promise<OpenThread> => {
      try {
        // Claude Code starts a new thread's process here rather than on its first turn.
        if (providerId === "claude-code" && !threadId) await opened.prewarm(thread)
        return {
          ...held,
          thread: threadId
            ? await opened.resumeThread(threadId, thread)
            : await opened.startThread(thread),
        }
      } catch (error) {
        await opened.close().catch(() => undefined)
        throw error
      }
    })()
    // Offered before it is ready, so a turn arriving meanwhile still waits for it.
    holdOpenThread(key, {
      settings,
      fresh: !threadId,
      opening,
      ...(options.onUnused ? { onUnused: options.onUnused } : {}),
    })
    await opening
    return true
  } catch (error) {
    await engine?.close().catch(() => undefined)
    console.warn("Provider thread could not be opened ahead", {
      message: error instanceof Error ? error.message : "Unknown error",
    })
    return false
  }
}

/**
 * Compacts a saved Codex or Claude Code thread outside a turn, with the same
 * thread settings its turns use, and reads its context usage afterwards.
 *
 * @param request - The thread's turn settings; `threadId` names the thread.
 * @param options.createEngine - Test seam for the engine.
 * @returns Whether it compacted. Never throws.
 */
export async function compactProviderThread(
  request: Omit<RunProviderTextTurnRequest, "prompt"> & { threadId: string },
  options: Pick<ProviderTextTurnOptions, "createEngine"> = {}
): Promise<EngineCompactionResult> {
  if (
    (request.providerId !== "codex" && request.providerId !== "claude-code") ||
    !providerThreadFeatures(request.providerId).compact
  )
    return { compacted: false }
  const providerId = request.providerId
  try {
    const turn = supportedTurnRequest({ ...request, prompt: "" })
    const { selection, instructions } = await turnBasics(turn)
    const resolved = providerId === "codex" ? await resolveAutoSelection(selection) : selection
    const setup = await engineThreadSetup(providerId, turn, resolved, instructions, {})
    const engine = (options.createEngine ?? defaultEngine)(providerId, {
      effortSelected: setup.effortSelected,
    })
    return await runEngineCompaction({
      engine,
      thread: setup.thread,
      threadId: request.threadId,
      timeoutMs: request.timeoutMs ?? 5 * 60_000,
    })
  } catch (error) {
    console.warn("Provider thread could not be compacted", {
      message: error instanceof Error ? error.message : "Unknown error",
    })
    return { compacted: false }
  }
}

/**
 * Deletes a saved Codex or Claude Code thread that never became part of a
 * chat, such as a copy whose reply wasn't used.
 *
 * @param options.createEngine - Test seam for the engine.
 * @returns Once it is gone, or couldn't be deleted. Never throws.
 */
export async function deleteProviderThread(
  {
    providerId,
    workspaceDirectory,
    threadId,
  }: { providerId: AiProviderId; workspaceDirectory: string; threadId: string },
  options: Pick<ProviderTextTurnOptions, "createEngine"> = {}
): Promise<void> {
  if (providerId !== "codex" && providerId !== "claude-code") return
  let engine: Engine | undefined
  try {
    engine = (options.createEngine ?? defaultEngine)(providerId, { effortSelected: false })
    await engine.deleteThread(threadId, { cwd: workspaceDirectory })
  } catch (error) {
    console.warn("A provider thread nobody uses could not be deleted", {
      message: error instanceof Error ? error.message : "Unknown error",
    })
  } finally {
    await engine?.close().catch(() => undefined)
  }
}

/**
 * Compacts the thread a chat's last reply left open, if its next message might
 * not fit, so that message doesn't wait for it. Call it once the reply is
 * finished, without waiting for it. A chat whose thread isn't open is left to
 * the runtime, which compacts by itself during a turn.
 *
 * @param key - The chat's open-thread key, which its turns pass as `openThreadKey`.
 * @param onCompacted - Told which thread a compaction was tried on, before the
 *   chat's next turn can use it. A branch shares its source's key, so it may
 *   not be the thread of the reply that asked.
 * @returns Once the thread is free again. Never throws.
 */
export async function compactAfterReply(
  key: string,
  onCompacted?: (threadId: string) => void
): Promise<void> {
  await workOnOpenThread(key, async (thread, wanted) => {
    const outcome = await compactThreadIfFull(thread, wanted)
    if (outcome !== "skipped" && thread.id) onCompacted?.(thread.id)
    return outcome !== "stopped"
  })
}

/**
 * Waits for a compaction that began after the chat's last reply, reporting it
 * like one the runtime makes itself.
 *
 * @returns How long it waited, in milliseconds.
 * @throws CardChatError when the turn is stopped meanwhile. The compaction carries on.
 */
async function waitForCompaction(
  request: RunProviderTextTurnRequest,
  options: ProviderTextTurnOptions
): Promise<number> {
  const work =
    options.openThreadKey === undefined
      ? undefined
      : openThreadWork(options.openThreadKey)
  if (!work) return 0
  const startedAt = Date.now()
  const { signal } = request
  options.onEvent?.({ type: "compacting" })
  let stop: (() => void) | undefined
  try {
    await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        stop = () =>
          reject(new CardChatError("aborted", "Provider turn was interrupted"))
        if (signal?.aborted) stop()
        else signal?.addEventListener("abort", stop, { once: true })
      }),
    ])
  } finally {
    if (stop) signal?.removeEventListener("abort", stop)
  }
  options.onEvent?.({ type: "compacted", origin: "requested" })
  return Date.now() - startedAt
}

/** Runs the selected provider and returns the result shape expected by Blitz features. */
export async function runProviderTextTurn(
  request: RunProviderTextTurnRequest,
  options: ProviderTextTurnOptions = {}
): Promise<CardChatResult> {
  const waitedMs = await waitForCompaction(request, options)
  const { selection, instructions } = await turnBasics(request)
  const result = await withTurnImages(
    request.providerId,
    request.attachments ?? [],
    (images) =>
      runEngineProviderTurn(
        request.providerId,
        request,
        images,
        selection,
        instructions,
        options
      )
  )
  // The wait was part of how long the learner's reply took.
  return waitedMs && result.durationMs !== undefined
    ? { ...result, durationMs: result.durationMs + waitedMs }
    : result
}
