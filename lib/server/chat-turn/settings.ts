/**
 * How a workspace chat turn runs: the agent's access and instructions, the
 * provider's approval policy and sandbox, and the model and wording a spoken
 * turn uses. Teach sessions always run read-only with no approvals.
 */

import type { Id } from "../../../convex/_generated/dataModel.js"
import {
  resolveProviderApprovalPolicy,
  type AiApprovalPolicy,
  type AiModelSettings,
  type AiProviderId,
} from "../../ai-model-settings.ts"
import {
  projectAgentInstructions,
  type ProjectAgentAutonomy,
} from "../project-agent.ts"
import { getCodexModelCatalog } from "../providers/codex-models.ts"
import type { RunProviderTextTurnRequest } from "../providers/run-text-turn.ts"
import type { WorkspaceChatRequest } from "../workspace-chat.ts"

/** Agent settings saved on a chat. */
export type SavedAgentSettings = {
  autonomy: ProjectAgentAutonomy
  additionalInstructions: string
  workingProjectId?: Id<"projects">
  planFirst: boolean
}

/**
 * The agent settings one turn runs with: the composer's choices when it sent
 * any, else the chat's saved ones. Agent controls from ordinary chats never
 * apply to Teach sessions, and Plan first applies only to project agents.
 *
 * @param input - The turn's request.
 * @param saved - The chat's saved agent settings.
 * @param teach - Whether the chat is a Teach session.
 */
export function turnAgentSettings(
  input: Pick<
    WorkspaceChatRequest,
    "autonomy" | "additionalInstructions" | "workingProjectId" | "planFirst"
  >,
  saved: SavedAgentSettings,
  teach: boolean
): {
  autonomy: ProjectAgentAutonomy
  additionalInstructions: string
  workingProjectId: Id<"projects"> | undefined
  planFirst: boolean
} {
  const workingProjectId = teach
    ? undefined
    : input.autonomy === undefined
      ? saved.workingProjectId
      : input.workingProjectId
  return {
    autonomy: teach ? "approval" : (input.autonomy ?? saved.autonomy),
    additionalInstructions: teach
      ? ""
      : (input.additionalInstructions ?? saved.additionalInstructions),
    workingProjectId,
    planFirst:
      !teach &&
      Boolean(workingProjectId) &&
      (input.planFirst ?? saved.planFirst),
  }
}

/** Names Codex gives its fast models; the catalogue lists the newest first. */
const FAST_CODEX_MODEL = /luna|mini|spark/i

/**
 * Moves a spoken turn to the selected provider's fast option, so a voice
 * reply needs no other account. A chat already on one of Codex's fast models
 * keeps it and its effort. `BLITZ_VOICE_MODEL` overrides the choice.
 *
 * @param selection - The turn's provider selection; updated in place.
 */
export async function applySpokenModel(selection: {
  providerId: AiProviderId
  model: string
  effort?: string
}): Promise<void> {
  if (selection.providerId === "claude-code") {
    selection.model = process.env.BLITZ_VOICE_MODEL || "haiku"
    selection.effort = undefined
  } else if (selection.providerId === "codex") {
    const models = await getCodexModelCatalog()
    const chosen = models.find(
      (model) => model.id === process.env.BLITZ_VOICE_MODEL
    )
    if (!chosen && FAST_CODEX_MODEL.test(selection.model)) return
    const fast =
      chosen ?? models.find((model) => FAST_CODEX_MODEL.test(model.id))
    if (fast) {
      selection.model = fast.id
      selection.effort = fast.reasoningEfforts?.includes("low")
        ? "low"
        : undefined
    }
  } else if (process.env.BLITZ_VOICE_MODEL) {
    selection.model = process.env.BLITZ_VOICE_MODEL
    selection.effort = undefined
  }
}

/**
 * The approval policy a turn runs with. Teach reads untrusted course files,
 * so it never inherits the global access setting: it has no approvals to
 * wait on. Approval mode uses the provider's saved policy.
 */
export function turnApprovalPolicy(
  teach: boolean,
  autonomy: ProjectAgentAutonomy,
  settings: AiModelSettings | null,
  providerId: AiProviderId
): AiApprovalPolicy {
  if (teach) return "never"
  if (autonomy === "approval")
    return resolveProviderApprovalPolicy(settings, providerId)
  return autonomy === "full" ? "full-access" : "never"
}

/**
 * The sandbox a turn asks for. Teach is always read-only; other turns set one
 * only on Codex, matched to the agent's access.
 */
export function turnSandbox(
  teach: boolean,
  providerId: AiProviderId,
  approvalPolicy: AiApprovalPolicy,
  autonomy: ProjectAgentAutonomy
): RunProviderTextTurnRequest["sandbox"] {
  if (teach) return "read-only"
  if (providerId !== "codex") return undefined
  if (approvalPolicy === "full-access" || autonomy === "full")
    return "danger-full-access"
  return autonomy === "project" ? "workspace-write" : "read-only"
}

/** Whether a chat's agent can build labs: it needs full access to a project's folder. */
export function mayBuildLabs(
  autonomy: ProjectAgentAutonomy | undefined,
  workingProjectId: Id<"projects"> | undefined
): workingProjectId is Id<"projects"> {
  return autonomy === "full" && workingProjectId !== undefined
}

/**
 * The access and instructions an ordinary chat's thread runs with. The chat
 * route and opening a chat's thread early both use this, so a thread opened
 * early matches the turn that takes it.
 *
 * @param options.workspaceDirectory - Folder the chat's agent works in.
 * @param options.workingProjectId - The project that folder belongs to, if it is one's.
 */
export function chatThreadSettings(options: {
  providerId: AiProviderId
  workspaceDirectory: string
  approvalPolicy: AiApprovalPolicy
  autonomy: ProjectAgentAutonomy
  additionalInstructions: string
  workingProjectId: Id<"projects"> | undefined
}): Pick<
  RunProviderTextTurnRequest,
  "sandbox" | "approvalPolicy" | "developerInstructions"
> {
  const { providerId, approvalPolicy, autonomy } = options
  return {
    sandbox: turnSandbox(false, providerId, approvalPolicy, autonomy),
    approvalPolicy,
    developerInstructions: projectAgentInstructions(
      options.workspaceDirectory,
      options.additionalInstructions,
      providerId === "codex",
      mayBuildLabs(autonomy, options.workingProjectId) ? "build" : "offer"
    ),
  }
}

/**
 * Adds the spoken-conversation guidance to a prompt: short sentences and
 * maths in words, and for ordinary chats no Markdown and no interactive
 * blocks, even when typed replies earlier in the chat had them. Teach keeps
 * its lesson Markdown for the screen.
 *
 * @param prompt - The turn's prompt.
 * @param teach - Whether the chat is a Teach session.
 * @param voiceNote - What happened to the last spoken reply, when known.
 */
export function spokenPrompt(
  prompt: string,
  teach: boolean,
  voiceNote: string | undefined
): string {
  return (
    prompt +
    "\n\nThis is a spoken conversation. Recognition may contain small errors. Use short sentences and say maths in words. " +
    (teach
      ? "Keep lesson Markdown for the screen."
      : "Lead with the answer. Keep replies brief unless asked for detail. Write only what should be heard: no Markdown, tables, code, links, or fenced blocks such as quizzes, steps, diagrams, graphs, lab buttons or follow-up questions, whatever earlier replies in this chat used. If they ask for a lab, don't make one in the call: say they can ask for it on the Labs page or by typing in a chat. Don't end by testing the learner or offering more. Only if they ask to be quizzed, ask one question aloud and wait for their answer.") +
    (voiceNote ? `\n\n${voiceNote}` : "")
  )
}
