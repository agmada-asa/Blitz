/** Persists chat-scoped agent settings and approval state for assistant turns. */
import { mutation, query, type QueryCtx } from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import { v } from "convex/values"
import {
  APPROVAL_CHOICES,
  approvalChoice,
  COMMAND_REQUEST_METHOD,
  extractApprovalCommand,
  FILE_CHANGE_REQUEST_METHOD,
  MAX_ALLOWED_COMMAND_CHARS,
  PLAN_REQUEST_METHOD,
} from "../lib/agent-request"
import { chatAutonomy, type ChatAccess } from "../lib/chat-access"
import { chatAccessField } from "./accessFields"
import { chatAccessFor } from "./ai_provider_settings"

/** Most commands one chat keeps allowed; the oldest is forgotten first. */
const MAX_ALLOWED_COMMANDS = 50
/** Current app-owned provider tool set; changing it refreshes legacy sessions once. */
const AGENT_REQUEST_TOOLS_VERSION = 1
const approvalInput = v.object({
  id: v.string(),
  providerRequestId: v.optional(v.string()),
  method: v.string(),
  kind: v.optional(
    v.union(
      v.literal("approval"),
      v.literal("question"),
      v.literal("form"),
      v.literal("url")
    )
  ),
  title: v.optional(v.string()),
  prompt: v.optional(v.string()),
  input: v.optional(v.string()),
  details: v.string(),
  expiresAt: v.number(),
})

/** Copies one interaction into the bounded per-message request history. */
function historyEntry(
  approval: {
    id: string
    providerRequestId?: string
    method: string
    kind?: "approval" | "question" | "form" | "url"
    title?: string
    prompt?: string
    input?: string
    details: string
    expiresAt: number
    createdAt?: number
  },
  status: "pending" | "approved" | "denied" | "expired" | "cancelled",
  response?: string,
  completedAt?: number,
  createdAt?: number
) {
  return {
    ...approval,
    ...(approval.providerRequestId
      ? { providerRequestId: approval.providerRequestId }
      : {}),
    kind: approval.kind ?? "approval",
    status,
    ...(response === undefined ? {} : { response }),
    ...(completedAt === undefined ? {} : { completedAt }),
    ...(createdAt !== undefined
      ? { createdAt }
      : approval.createdAt !== undefined
        ? { createdAt: approval.createdAt }
        : {}),
  }
}

/** Removes secret question and form values before retaining completed history. */
function safeHistoryResponse(input: string | undefined, response: string | undefined): string | undefined {
  if (!response) return response
  if (!input) return response
  try {
    const controls = JSON.parse(input) as {
      questions?: Array<{ id?: string; isSecret?: boolean }>
      fields?: Array<{ id?: string; secret?: boolean }>
    }
    const value = JSON.parse(response) as Record<string, unknown>
    const secretQuestions = new Set(
      (controls.questions ?? []).filter((q) => q.isSecret && q.id).map((q) => q.id!)
    )
    const secretFields = new Set(
      (controls.fields ?? []).filter((f) => f.secret && f.id).map((f) => f.id!)
    )
    const answers = value.answers as Record<string, unknown> | undefined
    if (answers) for (const id of secretQuestions) delete answers[id]
    const content = value.content as Record<string, unknown> | undefined
    if (content) for (const id of secretFields) delete content[id]
    return JSON.stringify(value)
  } catch {
    return undefined
  }
}

/** Validates the bounded request payload and its short-lived expiry. */
function validateApproval(
  approval: {
    id: string
    method: string
    kind?: "approval" | "question" | "form" | "url"
    title?: string
    prompt?: string
    input?: string
    details: string
    expiresAt: number
  },
  now: number
): void {
  if (
    !approval.id ||
    approval.id.length > 200 ||
    !approval.method ||
    approval.method.length > 200 ||
    (approval.title !== undefined && approval.title.length > 200) ||
    (approval.prompt !== undefined && approval.prompt.length > 4_000) ||
    (approval.input !== undefined && approval.input.length > 20_000) ||
    approval.details.length > 20_000 ||
    !Number.isFinite(approval.expiresAt) ||
    approval.expiresAt <= now ||
    approval.expiresAt > now + 5 * 60 * 1000
  )
    throw new Error("Approval request is invalid")
}

/** Loads a chat and rejects unknown chat IDs. */
async function chatFor(
  ctx: Pick<QueryCtx, "db">,
  chatId: Id<"workspaceChats">
) {
  const chat = await ctx.db.get(chatId)
  if (!chat) throw new Error("Chat not found")
  return chat
}

/** Loads a message and verifies that it belongs to the requested chat. */
async function messageFor(
  ctx: Pick<QueryCtx, "db">,
  chatId: Id<"workspaceChats">,
  messageId: Id<"workspaceChatMessages">
) {
  const message = await ctx.db.get(messageId)
  if (!message || message.chatId !== chatId)
    throw new Error("Chat message not found")
  return message
}

/** Returns whether an assistant message is the currently running chat turn. */
function isActiveMessage(
  chat: { status: string; activeMessageId?: Id<"workspaceChatMessages"> },
  message: { _id: Id<"workspaceChatMessages">; role: string; status: string }
): boolean {
  return (
    chat.status === "running" &&
    chat.activeMessageId === message._id &&
    message.role === "assistant" &&
    message.status === "running"
  )
}

/** The fields that save an access level, dropping the ones it replaces. */
function accessFields(access: ChatAccess) {
  return {
    agentAccess: access,
    agentAutonomy: chatAutonomy(access),
    agentPlanFirst: undefined,
  }
}

/**
 * What an answer changes for the rest of the chat: accepting all edits, or
 * approving a plan, moves it to Accept edits, and a command can be allowed
 * from now on. Saved with the answer, so neither can be kept without the other.
 *
 * @param approval - The request as it was shown.
 * @param response - The learner's serialized reply.
 */
function lastingGrant(
  chat: Doc<"workspaceChats">,
  approval: { method: string; input?: string; details: string },
  response: string | undefined
): Partial<Doc<"workspaceChats">> {
  // A level chosen for the next message while this one waited is left alone.
  if (approval.method === PLAN_REQUEST_METHOD)
    return chat.agentAccess === "plan" ? accessFields("edits") : {}
  const choice = approvalChoice(approval.input, response)
  if (
    choice === APPROVAL_CHOICES.allEdits &&
    approval.method === FILE_CHANGE_REQUEST_METHOD
  )
    return chat.agentAccess === "full" ? {} : accessFields("edits")
  const command =
    choice === APPROVAL_CHOICES.command &&
    approval.method === COMMAND_REQUEST_METHOD
      ? extractApprovalCommand(approval.details)
      : undefined
  if (!command || command.length > MAX_ALLOWED_COMMAND_CHARS) return {}
  return {
    agentAllowedCommands: [
      ...(chat.agentAllowedCommands ?? []).filter((allowed) => allowed !== command),
      command,
    ].slice(-MAX_ALLOWED_COMMANDS),
  }
}

/** Reads chat agent settings; a chat from before levels gets the one that matches what it could do. */
export const getSettings = query({
  args: { chatId: v.id("workspaceChats") },
  handler: async (ctx, { chatId }) => {
    const chat = await chatFor(ctx, chatId)
    return {
      chatId,
      access: await chatAccessFor(ctx, chat),
      additionalInstructions: chat.agentInstructions ?? "",
      workingProjectId: chat.workingProjectId,
    }
  },
})

/** Returns whether a chat's saved session was told that it has full access. */
function sessionIsFull(chat: Doc<"workspaceChats">): boolean {
  return chat.agentSessionFull ?? chat.agentAutonomy === "full"
}

/**
 * Changes a chat's access level, from its next message on. Commands allowed
 * for the rest of the chat are forgotten, so choosing a stricter level always
 * goes back to asking.
 */
export const setAccess = mutation({
  args: { chatId: v.id("workspaceChats"), access: chatAccessField },
  handler: async (ctx, { chatId, access }) => {
    const chat = await chatFor(ctx, chatId)
    if (chat.purpose === "teach")
      throw new Error("A lesson never changes files, so it has no access level")
    await ctx.db.patch(chatId, {
      ...accessFields(access),
      agentAllowedCommands: undefined,
      // The session doesn't change until the next message, which compares them.
      agentSessionFull: sessionIsFull(chat),
    })
  },
})

/**
 * Saves the agent settings a turn runs with. Its access level becomes the
 * chat's only when the chat still has the level it had as the message was sent:
 * one the learner has chosen since is for the next message, and stays.
 *
 * @returns Whether the saved session can't be used, whether it may have been
 *   given other rules, and the commands the turn may run without asking.
 */
export const configure = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    /** Level the turn runs with. */
    access: chatAccessField,
    /** The chat's saved level as the message was sent. Without it, the turn's own isn't saved. */
    savedAccess: v.optional(chatAccessField),
    additionalInstructions: v.string(),
    workingProjectId: v.optional(v.id("projects")),
    /** Which of Blitz's rules the turn runs with; absent for a lesson. */
    rulesVersion: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const chat = await chatFor(ctx, args.chatId)
    const instructions = args.additionalInstructions.trim()
    if (instructions.length > 4_000)
      throw new Error("Agent instructions are too long")
    if (
      args.workingProjectId !== undefined &&
      !(await ctx.db.get(args.workingProjectId))
    )
      throw new Error("Project not found")
    const previous = {
      access: await chatAccessFor(ctx, chat),
      instructions: chat.agentInstructions ?? "",
      projectId: chat.workingProjectId,
    }
    const access =
      chat.purpose === "teach" || args.savedAccess === previous.access
        ? args.access
        : previous.access
    // A command was allowed at one level, in one project's folder, and not for
    // whichever level or folder comes next.
    const keepsCommands =
      access === previous.access && previous.projectId === args.workingProjectId
    // Only full access changes what the agent is told, which is how it builds
    // labs. The other levels are settings of each turn, so the session goes on.
    const resetContext =
      sessionIsFull(chat) !== (args.access === "full") ||
      previous.instructions !== instructions ||
      previous.projectId !== args.workingProjectId ||
      chat.agentRequestToolsVersion !== AGENT_REQUEST_TOOLS_VERSION
    const rulesChanged =
      args.rulesVersion !== undefined && chat.agentRulesVersion !== args.rulesVersion
    await ctx.db.patch(args.chatId, {
      // Unknown until the reply is saved, so a turn that fails is told them again.
      ...(rulesChanged ? { agentRulesVersion: undefined } : {}),
      ...accessFields(access),
      agentSessionFull: args.access === "full",
      agentInstructions: instructions,
      workingProjectId: args.workingProjectId,
      ...(keepsCommands ? {} : { agentAllowedCommands: undefined }),
      agentRequestToolsVersion: AGENT_REQUEST_TOOLS_VERSION,
      // A general chat joins the project it works in so history groups it there, unless the
      // learner took it out. A project newly chosen to work in also replaces one Blitz picked.
      ...(args.workingProjectId &&
      (chat.projectId
        ? chat.isAutoFiled && args.workingProjectId !== previous.projectId
        : !chat.isTakenOut)
        ? { projectId: args.workingProjectId, isAutoFiled: undefined }
        : {}),
    })
    return {
      resetContext,
      rulesChanged,
      allowedCommands:
        keepsCommands && args.access === access ? (chat.agentAllowedCommands ?? []) : [],
    }
  },
})

/** Stores one pending provider request on the active assistant turn. */
export const requestApproval = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    messageId: v.id("workspaceChatMessages"),
    approval: approvalInput,
  },
  handler: async (ctx, args) => {
    const chat = await chatFor(ctx, args.chatId)
    const message = await messageFor(ctx, args.chatId, args.messageId)
    const now = Date.now()
    if (!isActiveMessage(chat, message))
      throw new Error("Chat cannot request an agent interaction")
    validateApproval(args.approval, now)
    if (message.agentApproval?.status === "pending")
      throw new Error("An agent request is already pending")
    const approval = {
      ...args.approval,
      kind: args.approval.kind ?? "approval",
      status: "pending" as const,
      createdAt: now,
    }
    const history = [
      ...(message.agentRequests ?? []),
      historyEntry(args.approval, "pending", undefined, undefined, now),
    ].slice(-20)
    await ctx.db.patch(args.messageId, {
      agentApproval: approval,
      agentRequests: history,
      updatedAt: now,
    })
    return approval
  },
})

/** Resolves a pending provider request while the associated assistant turn remains active. */
export const decideApproval = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    messageId: v.id("workspaceChatMessages"),
    approvalId: v.string(),
    decision: v.union(v.literal("approved"), v.literal("denied")),
    response: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const chat = await chatFor(ctx, args.chatId)
    const message = await messageFor(ctx, args.chatId, args.messageId)
    const approval = message.agentApproval
    if (!isActiveMessage(chat, message) || !approval)
      throw new Error("Agent request is no longer available")
    // The chat's level isn't checked: the turn asks by the one it started with,
    // and the learner may have changed it for their next message meanwhile.
    if (
      approval.id !== args.approvalId ||
      approval.status !== "pending" ||
      approval.expiresAt <= Date.now() ||
      (args.response !== undefined && args.response.length > 20_000)
    )
      throw new Error("Agent request is no longer available")
    const updated = {
      ...approval,
      status: args.decision,
      ...(args.response === undefined ? {} : { response: args.response }),
    }
    const history = (message.agentRequests ?? []).map((entry) =>
      entry.id === approval.id
        ? {
            ...entry,
            status: args.decision,
            ...(args.response === undefined
              ? {}
              : { response: safeHistoryResponse(approval.input, args.response) }),
            completedAt: Date.now(),
          }
        : entry
    )
    await ctx.db.patch(args.messageId, {
      agentApproval: updated,
      agentRequests: history,
      updatedAt: Date.now(),
    })
    if (args.decision === "approved")
      await ctx.db.patch(args.chatId, lastingGrant(chat, approval, args.response))
    return { success: true, approval: updated }
  },
})

/** Returns approval state and whether it is still attached to the active assistant turn. */
export const getApproval = query({
  args: {
    chatId: v.id("workspaceChats"),
    messageId: v.id("workspaceChatMessages"),
  },
  handler: async (ctx, args) => {
    const chat = await chatFor(ctx, args.chatId)
    const message = await messageFor(ctx, args.chatId, args.messageId)
    const approval = message.agentApproval
    return {
      approval,
      active: Boolean(
        approval &&
        isActiveMessage(chat, message) &&
        approval.expiresAt > Date.now()
      ),
    }
  },
})

/** Clears approval state after a turn finishes or is cancelled. */
export const clearApproval = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    messageId: v.id("workspaceChatMessages"),
    approvalId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await chatFor(ctx, args.chatId)
    await messageFor(ctx, args.chatId, args.messageId)
    const message = await ctx.db.get(args.messageId)
    if (!message) return
    if (
      args.approvalId !== undefined &&
      message.agentApproval?.id !== args.approvalId
    )
      return
    const now = Date.now()
    const current = message.agentApproval
    const history = (message.agentRequests ?? []).map((entry) =>
      current && entry.id === current.id && entry.status === "pending"
        ? {
            ...entry,
            status: current.expiresAt <= now ? ("expired" as const) : ("cancelled" as const),
            completedAt: now,
          }
        : entry
    )
    await ctx.db.patch(args.messageId, {
      agentApproval: current
        ? {
            ...current,
            ...(current.response === undefined
              ? {}
              : { response: safeHistoryResponse(current.input, current.response) }),
            ...(current.status === "pending"
              ? {
                  status:
                    current.expiresAt <= now
                      ? ("expired" as const)
                      : ("cancelled" as const),
                }
              : {}),
          }
        : undefined,
      agentRequests: history,
      updatedAt: now,
    })
  },
})
