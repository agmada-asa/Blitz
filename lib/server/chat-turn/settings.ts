/**
 * How a workspace chat turn runs: the agent's access and instructions, the
 * provider's approval policy and sandbox, and the model and wording a spoken
 * turn uses. Teach sessions always run read-only with no approvals.
 */

import { createHash } from "node:crypto"

import type { Id } from "../../../convex/_generated/dataModel.js"
import type { AiProviderId } from "../../ai-model-settings.ts"
import { effectiveChatAccess, type ChatAccess } from "../../chat-access.ts"
import {
  projectAgentInstructions,
  projectAgentRuntimePolicy,
} from "../project-agent.ts"
import { getCodexModelCatalog } from "../providers/codex-models.ts"
import type { RunProviderTextTurnRequest } from "../providers/run-text-turn.ts"
import { workspaceChatInstructions } from "../workspace-chat-prompt.ts"
import type { WorkspaceChatRequest } from "../workspace-chat.ts"

/** Agent settings saved on a chat. */
export type SavedAgentSettings = {
  access: ChatAccess
  additionalInstructions: string
  workingProjectId?: Id<"projects">
}

/**
 * The agent settings one turn runs with: the composer's choices when it sent
 * any, else the chat's saved ones. Agent controls from ordinary chats never
 * apply to Teach sessions.
 *
 * @param input - The turn's request.
 * @param saved - The chat's saved agent settings.
 * @param teach - Whether the chat is a Teach session.
 */
export function turnAgentSettings(
  input: Pick<
    WorkspaceChatRequest,
    "access" | "additionalInstructions" | "workingProjectId"
  >,
  saved: SavedAgentSettings,
  teach: boolean
): {
  access: ChatAccess
  additionalInstructions: string
  workingProjectId: Id<"projects"> | undefined
} {
  if (teach)
    return { access: "ask", additionalInstructions: "", workingProjectId: undefined }
  // The composer leaves the project out when there is none, so only a request
  // that says nothing about the agent goes by the saved one.
  const sent = input.access !== undefined || input.additionalInstructions !== undefined
  return {
    access: input.access ?? saved.access,
    additionalInstructions: input.additionalInstructions ?? saved.additionalInstructions,
    workingProjectId: sent ? input.workingProjectId : saved.workingProjectId,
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
 * Tells Codex that it can ask to go past its sandbox. It is told what the
 * sandbox allows, and without this it takes that as final: it says a file
 * can't be written, rather than asking the learner to allow it.
 */
const ASK_PAST_SANDBOX =
  "Your sandbox is where you start, not the limit of what the user can have you do. When their request needs a file change, command or network access that it blocks, ask for approval through the runtime: propose the change with your file editing tool, or run the command with escalated permissions and a short reason. Never say that something can't be done here until you have asked and been refused."

/** Whether a chat's agent can build labs: it needs full access to a project's folder. */
export function mayBuildLabs(
  access: ChatAccess | undefined,
  workingProjectId: Id<"projects"> | undefined
): workingProjectId is Id<"projects"> {
  return access === "full" && workingProjectId !== undefined
}

/**
 * The access and instructions an ordinary chat's thread runs with. The chat
 * route and opening a chat's thread early both use this, so a thread opened
 * early matches the turn that takes it. A level the provider doesn't have runs
 * as Ask first.
 *
 * @param options.workspaceDirectory - Folder the chat's agent works in.
 * @param options.workingProjectId - The project that folder belongs to, if it is one's.
 * @param options.spoken - Whether the thread is for a call.
 */
export function chatThreadSettings(options: {
  providerId: AiProviderId
  workspaceDirectory: string
  access: ChatAccess
  additionalInstructions: string
  workingProjectId: Id<"projects"> | undefined
  spoken: boolean
}): Pick<
  RunProviderTextTurnRequest,
  "access" | "sandbox" | "approvalPolicy" | "developerInstructions"
> {
  const { providerId } = options
  const access = effectiveChatAccess(providerId, options.access)
  return {
    access,
    // Only Codex has a sandbox of its own to set.
    sandbox:
      providerId === "codex" ? projectAgentRuntimePolicy(access).sandbox : undefined,
    // Every level but Full access can ask; what it asks about is up to the level.
    approvalPolicy: access === "full" ? "full-access" : "on-request",
    developerInstructions: [
      // First, so the user's own instructions for the project have the last word.
      workspaceChatInstructions(options.spoken),
      projectAgentInstructions(
        options.workspaceDirectory,
        options.additionalInstructions,
        providerId === "codex",
        mayBuildLabs(access, options.workingProjectId) ? "build" : "offer"
      ),
      ...(providerId === "codex" && access !== "plan" && access !== "full"
        ? [ASK_PAST_SANDBOX]
        : []),
    ].join("\n\n"),
  }
}

/**
 * Names the rules a chat's thread runs with, so the chat can record which it
 * was given. It changes with their wording, and between a call and typing.
 *
 * @param spoken - Whether the turn is part of a call.
 */
export function chatRulesVersion(spoken: boolean): string {
  return createHash("sha256")
    .update(workspaceChatInstructions(spoken))
    .digest("hex")
    .slice(0, 16)
}

/**
 * The rules, for the end of a message on a thread that may have been given
 * others. Codex keeps the instructions a thread began with when it is resumed,
 * until it compacts; the other providers are given them again on their own.
 *
 * @param spoken - Whether the turn is part of a call.
 */
export function restatedChatRules(spoken: boolean): string {
  return `These are Blitz's rules for this chat from now on. They replace any it gave earlier.\n${workspaceChatInstructions(spoken)}`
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
