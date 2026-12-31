/**
 * The five access levels of a chat: what its agent may do before it asks.
 *
 * One set of names covers every provider, so a level means the same thing
 * whichever agent answers. The server turns a level into each provider's own
 * permission settings (`lib/server/chat-turn/settings.ts` and
 * `lib/server/providers/thread-settings.ts`); the chat's model options, Settings
 * and Convex use this module for the names, the defaults, and what chats saved
 * before there were levels are given. Lessons and background work don't use
 * levels: they never change files.
 */

import type { AiModelSettings, AiProviderId } from "./ai-model-settings.ts"

/** Every level, from the least freedom to the most. */
export const CHAT_ACCESS_LEVELS = ["plan", "ask", "edits", "auto", "full"] as const

/** How much a chat's agent may do before it asks. */
export type ChatAccess = (typeof CHAT_ACCESS_LEVELS)[number]

/** The level new chats start with, as the coding apps do. */
export const DEFAULT_CHAT_ACCESS: ChatAccess = "auto"

/** Each level's name, wherever it is shown. */
export const CHAT_ACCESS_LABELS: Readonly<Record<ChatAccess, string>> = {
  plan: "Plan",
  ask: "Ask first",
  edits: "Accept edits",
  auto: "Auto",
  full: "Full access",
}

/** What each level lets the agent do, for providers that have no wording of their own. */
const DESCRIPTIONS: Readonly<Record<ChatAccess, string>> = {
  plan: "Reads, then writes a plan. Nothing changes until you approve it.",
  ask: "Reads and searches freely. Asks before anything else, like changing files or running commands.",
  edits: "Changes files in the project without asking. Asks before running commands.",
  auto: "Keeps going on its own. A second AI check stops risky actions.",
  full: "Can do anything on your computer without asking, including installing software.",
}

/** Providers whose runtime can plan first, and review its own actions in Auto. */
const PLANNING_PROVIDERS: ReadonlySet<string> = new Set(["codex", "claude-code"])

/** Returns whether a value is one of the levels, for data from outside. */
export function isChatAccess(value: unknown): value is ChatAccess {
  return CHAT_ACCESS_LEVELS.includes(value as ChatAccess)
}

/**
 * Returns whether a provider has a level of its own. OpenCode and Antigravity
 * have no plan mode, and nothing that reviews an agent's actions for Auto.
 */
export function chatAccessSupported(
  provider: AiProviderId | string,
  access: ChatAccess
): boolean {
  return (access !== "plan" && access !== "auto") || PLANNING_PROVIDERS.has(provider)
}

/**
 * The level a provider really runs with. One it doesn't have becomes Ask
 * first, never something freer; the chat keeps its own choice, so the level
 * applies again when the chat moves back to a provider that has it.
 */
export function effectiveChatAccess(
  provider: AiProviderId | string,
  access: ChatAccess
): ChatAccess {
  return chatAccessSupported(provider, access) ? access : "ask"
}

/** Says what a level lets a provider's agent do, or why it can't be chosen. */
export function chatAccessDescription(
  provider: AiProviderId | string,
  access: ChatAccess
): string {
  if (!chatAccessSupported(provider, access)) return "Only on Claude Code and Codex."
  // Codex keeps commands inside the project itself, so they don't need asking about.
  if (provider === "codex" && access === "edits")
    return "Changes files and runs commands inside the project. Asks before going online or outside it."
  return DESCRIPTIONS[access]
}

/** The provider that answers chats, which is Codex until another is chosen. */
function replyProvider(settings: AiModelSettings | null | undefined): AiProviderId {
  return settings?.replyProvider ?? "codex"
}

/**
 * The level a new chat starts with: the one chosen in Settings, else Auto.
 * Someone who had set their agent to ask, back when each provider had its own
 * access setting, keeps being asked.
 */
export function defaultChatAccess(
  settings: AiModelSettings | null | undefined
): ChatAccess {
  if (settings?.chatAccess) return settings.chatAccess
  const provider = replyProvider(settings)
  // Codex asked by default, so only its stricter choice was picked on purpose.
  const chosenToAsk = provider === "codex" ? "untrusted" : "on-request"
  return settings?.providerApprovalPolicies?.[provider] === chosenToAsk
    ? "ask"
    : DEFAULT_CHAT_ACCESS
}

/** What a chat's record says about its access, on any version of Blitz. */
export type SavedChatAccess = {
  agentAccess?: ChatAccess
  /** Set on its own before there were levels; now kept in step with `agentAccess`. */
  agentAutonomy?: "approval" | "project" | "full"
  /** Plan first, before it became a level. It only applied with a working project. */
  agentPlanFirst?: boolean
  workingProjectId?: string
  /** Provider the chat runs on, whose old access setting it had. */
  providerId?: string
}

/**
 * The level a saved chat has. A chat from before there were levels keeps what
 * it could already do, and is never given more than that: one that asked still
 * asks.
 */
export function savedChatAccess(
  chat: SavedChatAccess,
  settings: AiModelSettings | null | undefined
): ChatAccess {
  if (chat.agentAccess) return chat.agentAccess
  // Plan first came before anything else the chat could do, even with full access.
  if (chat.agentPlanFirst && chat.workingProjectId) return "plan"
  if (chat.agentAutonomy === "full") return "full"
  const provider = (chat.providerId as AiProviderId | undefined) ?? replyProvider(settings)
  return settings?.providerApprovalPolicies?.[provider] === "full-access" ? "full" : "ask"
}

/**
 * The older record of a chat's access that goes with a level. Labs read it to
 * tell whether a chat's agent may be building one, and an older Blitz opening
 * the same data reads it too.
 */
export function chatAutonomy(access: ChatAccess): "approval" | "full" {
  return access === "full" ? "full" : "approval"
}
