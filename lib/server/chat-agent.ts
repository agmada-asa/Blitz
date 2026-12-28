/**
 * Attaches folder instructions and bridges interactive runtime requests into a
 * persisted chat.
 *
 * Codex, Claude Code and OpenCode requests arrive as agent-engines request
 * events; this session shows each one in the chat composer, waits for the
 * learner, and answers it. What the chat's access level already covers is
 * accepted without showing it. Codex also gets Blitz's own question and
 * checkpoint tools, and the policy for the selected level.
 */
import { APPROVAL_CHOICES, approvalChoice } from "../agent-request.ts"
import type { ChatAccess } from "../chat-access.ts"
import { randomUUID } from "node:crypto"
import { setTimeout as delay } from "node:timers/promises"
import type { AgentRequest, CodexToolCall } from "agent-engines"
import type { ConvexHttpClient } from "convex/browser"
import { api } from "../../convex/_generated/api.js"
import type { Id } from "../../convex/_generated/dataModel"
import { editsStayInFolder } from "./agent-edits.ts"
import {
  answerAgentRequest,
  codexAgentRequestTools,
  dynamicToolResponse,
  normalizeAgentRequest,
  normalizeDynamicToolCall,
  refuseAgentRequest,
  reviewedCommand,
  type AgentRequestSpec,
} from "./agent-request.ts"
import { projectAgentRuntimePolicy } from "./project-agent.ts"
import type { CodexTurnOverrides } from "./providers/run-text-turn.ts"
import type { TurnProviderId } from "./providers/engine-turn.ts"

/**
 * The Codex thread settings for a chat's access level: its approval policy and
 * sandbox, Blitz's own question and checkpoint tools, and live web search.
 * Shared with opening a thread before its turn, which must match exactly.
 */
export function chatCodexThread(access: ChatAccess) {
  return {
    ...projectAgentRuntimePolicy(access),
    dynamicTools: codexAgentRequestTools(),
    config: { web_search: "live" },
  } satisfies CodexTurnOverrides["thread"]
}

/**
 * Builds a turn-scoped approval bridge and Codex policy; callers close it on every exit path.
 *
 * @param options.access - Level the turn runs with; `none` refuses every approval, as lessons do.
 * @param options.workspaceDirectory - Folder the agent works in, which accepted edits stay inside.
 * @param options.allowedCommands - Commands the learner allowed for the rest of this chat.
 */
export function createChatAgentSession(options: {
  client: ConvexHttpClient
  chatId: Id<"workspaceChats">
  messageId: Id<"workspaceChatMessages">
  access: ChatAccess | "none"
  workspaceDirectory: string
  allowedCommands?: readonly string[]
  signal: AbortSignal
  send: (event: unknown) => void
}) {
  const abort = new AbortController()
  const signal = AbortSignal.any([options.signal, abort.signal])
  const identity = { chatId: options.chatId, messageId: options.messageId }
  const allowedCommands = new Set(options.allowedCommands)
  /** The level now, which an answer can move to Accept edits while the turn runs. */
  let access = options.access
  let queue: Promise<unknown> = Promise.resolve()

  /** Runs one review after any earlier one, so requests are shown one at a time. */
  function serialize<T>(operation: () => Promise<T>): Promise<T> {
    const next = queue.then(operation)
    queue = next.catch(() => undefined)
    return next
  }

  /**
   * Shows one provider request and answers it. What the learner already
   * allowed is accepted unseen, and a lesson's approvals are refused unseen.
   */
  function handleRequest(
    request: AgentRequest,
    providerId: TurnProviderId
  ): Promise<void> {
    return serialize(async () => {
      signal.throwIfAborted()
      const approval = request.kind === "approval" ? request : undefined
      // Codex never asks with full access, so a request then is one to refuse.
      if (approval && (access === "none" || (providerId === "codex" && access === "full")))
        return refuseAgentRequest(request)
      const inFolder =
        approval?.action === "file-change" &&
        (await editsStayInFolder(approval, options.workspaceDirectory))
      const command = approval && reviewedCommand(approval, options.workspaceDirectory)
      if (
        approval &&
        ((access === "edits" && inFolder) ||
          (access !== "plan" && command !== undefined && allowedCommands.has(command)))
      )
        return approval.respond({ decision: "allow" })
      const spec = normalizeAgentRequest(
        request,
        providerId === "claude-code" ? "claude" : providerId,
        // While planning nothing is allowed beyond the request itself.
        access === "plan" ? {} : { edits: inFolder, command: command !== undefined }
      )
      if (!spec) return refuseAgentRequest(request)
      const result = await review({ ...spec, providerRequestId: request.id })
      if (result.accepted && approval) keepGrant(approval, spec, result.response, command)
      await answerAgentRequest(request, spec, result)
    })
  }

  /**
   * Applies what an answer allows from now on to the rest of this turn.
   * `chatAgents.decideApproval` has saved the same for the turns after it.
   */
  function keepGrant(
    approval: Extract<AgentRequest, { kind: "approval" }>,
    spec: AgentRequestSpec,
    response: string | undefined,
    command: string | undefined
  ): void {
    const choice = approvalChoice(spec.input && JSON.stringify(spec.input), response)
    // An agent can also offer a plan unasked, which says nothing about its edits.
    if (choice === APPROVAL_CHOICES.allEdits || (approval.action === "plan" && access === "plan"))
      access = "edits"
    if (choice === APPROVAL_CHOICES.command && command) allowedCommands.add(command)
  }

  /** Answers one of Blitz's own Codex tools after the learner replies. */
  function handleToolCall(
    call: CodexToolCall
  ): Promise<{ text: string; success: boolean }> {
    return serialize(async () => {
      signal.throwIfAborted()
      const spec = normalizeDynamicToolCall(call)
      const result = await review({ ...spec, providerRequestId: call.callId })
      return dynamicToolResponse(spec, result.accepted, result.response)
    })
  }

  /** Persists one request and clears it after the user responds or the turn ends. */
  async function review(
    spec: AgentRequestSpec,
    reviewSignal = signal
  ): Promise<{ accepted: boolean; response?: string }> {
    const request = {
      id: randomUUID(),
      ...(spec.providerRequestId
        ? { providerRequestId: spec.providerRequestId }
        : {}),
      method: spec.method,
      kind: spec.kind,
      title: spec.title,
      details: spec.details,
      ...(spec.prompt ? { prompt: spec.prompt } : {}),
      ...(spec.input ? { input: JSON.stringify(spec.input) } : {}),
      expiresAt: Date.now() + 300_000,
    }
    await options.client.mutation(api.chatAgents.requestApproval, {
      ...identity,
      approval: {
        id: request.id,
        ...(request.providerRequestId
          ? { providerRequestId: request.providerRequestId }
          : {}),
        method: request.method,
        details: request.details,
        expiresAt: request.expiresAt,
        kind: request.kind,
        title: request.title,
        ...(request.prompt ? { prompt: request.prompt } : {}),
        ...(request.input ? { input: request.input } : {}),
      },
    })
    options.send({
      type: "agent-request",
      ...identity,
      request: { ...request, status: "pending" },
    })
    try {
      while (!reviewSignal.aborted && Date.now() < request.expiresAt) {
        const state = await options.client.query(
          api.chatAgents.getApproval,
          identity
        )
        const approval = state.approval as
          | {
              id: string
              status: "pending" | "approved" | "denied"
              response?: string
            }
          | undefined
        if (!state.active || approval?.id !== request.id)
          return { accepted: false }
        if (approval.status !== "pending")
          return {
            accepted: approval.status === "approved",
            ...(approval.response ? { response: approval.response } : {}),
          }
        await delay(500, undefined, { signal: reviewSignal })
      }
      return { accepted: false }
    } finally {
      await options.client
        .mutation(api.chatAgents.clearApproval, {
          ...identity,
          approvalId: request.id,
        })
        .catch(() => undefined)
      options.send({ type: "agent-request-resolved", requestId: request.id })
    }
  }

  /** Cancels pending waits and removes stale approval controls after success, failure, or disconnection. */
  async function close(): Promise<void> {
    abort.abort()
    await queue
    await options.client
      .mutation(api.chatAgents.clearApproval, identity)
      .catch(() => undefined)
  }
  return {
    /** Codex thread policy for the level now, and Blitz's own tools. */
    get codex(): CodexTurnOverrides {
      return {
        thread: chatCodexThread(access === "none" ? "ask" : access),
        onToolCall: handleToolCall,
      }
    },
    /** The level now, which an answer can have changed; undefined for a lesson. */
    access: (): ChatAccess | undefined => (access === "none" ? undefined : access),
    handleRequest,
    close,
  }
}
