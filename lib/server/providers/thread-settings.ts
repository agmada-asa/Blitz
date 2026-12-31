/**
 * Turns Blitz's access settings into the thread settings Codex and Claude Code
 * run a turn with: what each may do unasked, what is asked about, and which of
 * the user's own setup is loaded. The ACP providers' are in `acp-providers.ts`.
 */
import type { ClaudeThreadOptions, CodexThreadOptions, ThreadOptions } from "agent-engines"

import type { ChatAccess } from "../../chat-access.ts"
import { LABS_DIRECTORY } from "../../labs/app.ts"
import { isWebResearchTurn } from "../../provider-execution.ts"
import { PROJECT_SOURCES_DIRECTORY, PROJECT_STATE_DIRECTORY } from "../project-agent.ts"
import type { RunProviderTextTurnRequest } from "./run-text-turn.ts"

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
