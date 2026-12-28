/** Describes adapter support for both the chat UI and server routing, independently of account access. */
import {
  AI_PROVIDER_APPROVAL_POLICIES,
  type AiApprovalPolicy,
  type AiProviderId,
} from "./ai-model-settings.ts"

/** Support that must be negotiated with a running provider must never be treated as an unconditional grant. */
export type CapabilitySupport = "supported" | "negotiated" | "unsupported"

/** Adapter features, distinct from the permissions of an individual turn or installed model. */
export interface ChatProviderCapabilities {
  readonly streaming: boolean
  readonly resumableSessions: boolean
  /** Whether the adapter requests native schema-constrained output. JSON validation alone is insufficient. */
  readonly structuredOutput: boolean
  readonly approvals: boolean
  readonly webSearch: boolean
  readonly workspaceWrites: boolean
  readonly sessionModelSwitch: boolean
  readonly promptlessTurnContinuation: boolean
  readonly conversationRollback: boolean
  /** Files currently enter the model as extracted text; originals remain in the project source folder. */
  readonly files: "extracted-text"
  readonly images: CapabilitySupport
  readonly tools: boolean
  /** OS sandbox modes the adapter actually configures, excluding tool-denial policies. */
  readonly sandboxModes: readonly (
    "read-only" | "workspace-write" | "danger-full-access"
  )[]
  readonly approvalPolicies: readonly AiApprovalPolicy[]
  /** Native options are interpreted at request time, never synthesized from this capability. */
  readonly approvalChoices:
    "codex-decisions" | "allow-deny" | "provider-options"
  readonly structuredInput: CapabilitySupport
  readonly interactiveTypes: readonly (
    "question" | "form" | "url" | "approval"
  )[]
}

/** Features shared by the current process adapters; individual providers refine native protocol support below. */
const common = {
  streaming: true,
  resumableSessions: true,
  structuredOutput: false,
  approvals: true,
  workspaceWrites: true,
  sessionModelSwitch: false,
  promptlessTurnContinuation: false,
  conversationRollback: false,
  files: "extracted-text",
  tools: true,
} as const

/** Audited transport support. ACP image/input support is conditional on the live peer and extension. */
export const CHAT_PROVIDER_CAPABILITIES: Readonly<
  Record<AiProviderId, ChatProviderCapabilities>
> = {
  codex: {
    ...common,
    webSearch: true,
    images: "supported",
    sandboxModes: ["read-only", "workspace-write", "danger-full-access"],
    approvalPolicies: AI_PROVIDER_APPROVAL_POLICIES.codex,
    approvalChoices: "codex-decisions",
    structuredInput: "supported",
    interactiveTypes: ["question", "form", "url", "approval"],
  },
  // Every provider has its own web search and page fetch tools, which research
  // turns keep while every other tool is off.
  "claude-code": {
    ...common,
    webSearch: true,
    images: "supported",
    sandboxModes: [],
    approvalPolicies: AI_PROVIDER_APPROVAL_POLICIES["claude-code"],
    approvalChoices: "allow-deny",
    structuredInput: "supported",
    interactiveTypes: ["question", "approval"],
  },
  opencode: {
    ...common,
    webSearch: true,
    images: "negotiated",
    sandboxModes: [],
    approvalPolicies: AI_PROVIDER_APPROVAL_POLICIES.opencode,
    approvalChoices: "provider-options",
    structuredInput: "unsupported",
    interactiveTypes: ["approval"],
  },
  // Runs on the same ACP engine as OpenCode, so it has the same support.
  antigravity: {
    ...common,
    webSearch: true,
    images: "negotiated",
    sandboxModes: [],
    approvalPolicies: AI_PROVIDER_APPROVAL_POLICIES.antigravity,
    approvalChoices: "provider-options",
    structuredInput: "unsupported",
    interactiveTypes: ["approval"],
  },
}
