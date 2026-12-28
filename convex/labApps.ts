/**
 * Makes, changes and finds labs, the apps in a project's `Labs/` folder.
 *
 * A lab has no title until its `lab.json` has been written, which is when it is
 * ready to open. The work on it is a chat's turn, so its progress is read from
 * that chat rather than kept here. `lib/server/labs/app-folders.ts` keeps these
 * rows in step with the folder, and `labs.ts` has what the pages read.
 */
import { v, type Infer } from "convex/values"

import { mutation, query, type QueryCtx } from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import { labAttachedFields, labCoverFields } from "./labFields"
import { sourcesInUnit } from "./sourceUnits"
import { LAB_NOT_OPENING, MAX_LAB_REQUEST_CHARACTERS } from "../lib/labs/app"

/** What to do when a lab's chat has lost its model. Trying again starts a new chat, on whichever model labs use by then. */
const LAB_MODEL_GONE_ADVICE = "Choose another model for labs in Settings, then try again."

/** What an agent is doing about a lab, for its row and its page. */
export type LabAppState = {
  /** The chat that made it, unless that has been deleted. */
  chatId: Id<"workspaceChats"> | null
  /** When the work under way began, or null when nobody is working on it. */
  workingSince: number | null
  /** The reply that work is being done in, or null while it is still being started. */
  workingMessageId: Id<"workspaceChatMessages"> | null
  /** Whether work has been asked for and its reply hasn't begun. */
  starting: boolean
  /** Why the last work on it stopped, when it failed. */
  error: string | null
  /** Whether its chat stopped because the account no longer has that chat's model. */
  modelGone: boolean
  /** Goes up each time its code changes. */
  revision: number
  /** Whether someone else made it and the learner hasn't agreed to run it yet. */
  untrusted: boolean
}

/**
 * Finds when the last reply in a chat ended. Failures often read the same, and
 * a reply that is carried on is the same message, so only this tells them apart.
 */
async function lastReplyAt(ctx: Pick<QueryCtx, "db">, chatId: Id<"workspaceChats">): Promise<number | undefined> {
  const last = await ctx.db
    .query("workspaceChatMessages")
    .withIndex("by_chat_createdAt", (q) => q.eq("chatId", chatId))
    .order("desc")
    .first()
  return last?.updatedAt
}

/** Reads how the work on a lab stands. */
export async function labAppState(ctx: Pick<QueryCtx, "db">, lab: Doc<"labs">): Promise<LabAppState> {
  const { work } = lab.app
  const chat = lab.app.chatId ? await ctx.db.get(lab.app.chatId) : null
  // Any reply with full access counts, since that agent may be changing the
  // lab. One asked for here counts before its chat has been given the access.
  const replying =
    chat?.status === "running" &&
    ((chat.agentSessionFull ?? chat.agentAutonomy === "full") || (chat.activeMessageId !== undefined && chat.activeMessageId === work?.messageId))
  const message = replying && chat.activeMessageId ? await ctx.db.get(chat.activeMessageId) : null
  const starting = !replying && work !== undefined && !work.messageId
  const putAway =
    chat?.lastError && lab.app.dismissed ? (await lastReplyAt(ctx, chat._id)) === lab.app.dismissed : false
  const chatError = (!putAway && chat?.lastError) || null
  const modelGone = chat?.status === "failed" && chat.lastErrorReason === "model-unavailable"
  return {
    chatId: chat?._id ?? null,
    workingSince: replying ? (message?.createdAt ?? chat.updatedAt) : starting ? work.since : null,
    workingMessageId: message?._id ?? null,
    starting,
    error:
      replying || starting
        ? null
        : // Only the chat's own error is about its model; one from starting the work isn't.
          (lab.app.error ?? (chatError && modelGone ? `${chatError} ${LAB_MODEL_GONE_ADVICE}` : chatError)),
    modelGone,
    revision: lab.app.revision,
    untrusted: lab.app.untrusted === true,
  }
}

/** Returns a project's title and its units in order, for writing its material out. */
export const course = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    const project = await ctx.db.get(projectId)
    if (!project) return null
    const units = await ctx.db
      .query("units")
      .withIndex("by_project_order", (q) => q.eq("projectId", projectId))
      .collect()
    return { title: project.title, units: units.map((unit) => ({ id: unit._id, title: unit.title })) }
  },
})

/** Returns the text of a unit's sources, oldest first. */
export const unitMaterial = query({
  args: { unitId: v.id("units") },
  handler: async (ctx, { unitId }) =>
    (await sourcesInUnit(ctx, unitId))
      .filter((source) => source.extractedText.trim())
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((source) => ({ filename: source.filename, text: source.extractedText })),
})

/** Returns what the server needs to open, change or delete a lab. Null when it is gone. */
export const get = query({
  args: { labId: v.id("labs") },
  handler: async (ctx, { labId }) => {
    const lab = await ctx.db.get(labId)
    if (!lab) return null
    const unit = lab.unitId ? await ctx.db.get(lab.unitId) : null
    return {
      projectId: lab.projectId,
      folder: lab.app.folder,
      title: lab.title ?? null,
      request: lab.request,
      attached: lab.attached ?? null,
      unitTitle: unit?.title ?? null,
      state: await labAppState(ctx, lab),
    }
  },
})

/** Finds a project's lab by its folder. */
async function inFolder(ctx: Pick<QueryCtx, "db">, projectId: Id<"projects">, folder: string) {
  const labs = await ctx.db
    .query("labs")
    .withIndex("by_project_createdAt", (q) => q.eq("projectId", projectId))
    .collect()
  return labs.find((lab) => lab.app.folder === folder)
}

/**
 * Lists a project's labs with what is needed to compare them with its
 * folder. `workingIn` is the chat an agent is working on the lab in, `starting`
 * when there is none yet, or null when nobody is. `askedIn` is the reply that
 * work was last asked for in from the lab's page or the Labs page.
 */
export const known = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    const labs = await ctx.db
      .query("labs")
      .withIndex("by_project_createdAt", (q) => q.eq("projectId", projectId))
      .collect()
    return Promise.all(
      labs.map(async (lab) => {
        const state = await labAppState(ctx, lab)
        const workingIn = state.starting ? ("starting" as const) : state.workingSince ? state.chatId : null
        return {
          labId: lab._id,
          folder: lab.app.folder,
          code: lab.app.code ?? null,
          ready: Boolean(lab.title),
          workingIn,
          askedIn: lab.app.work?.messageId ?? null,
        }
      })
    )
  },
})

/** Records a lab that was asked for, whose agent is about to be started. */
export const create = mutation({
  args: {
    projectId: v.id("projects"),
    unitId: v.optional(v.id("units")),
    request: v.string(),
    attached: v.optional(labAttachedFields),
    folder: v.string(),
  },
  handler: async (ctx, { projectId, unitId, request, attached, folder }) => {
    if (!(await ctx.db.get(projectId))) throw new Error("Project not found")
    const unit = unitId ? await ctx.db.get(unitId) : null
    if (unitId && unit?.projectId !== projectId) throw new Error("Unit not found")
    const text = request.trim()
    if (!text || text.length > MAX_LAB_REQUEST_CHARACTERS) throw new Error("That request is empty or too long")
    if (await inFolder(ctx, projectId, folder)) throw new Error("That folder is already a lab")
    const now = Date.now()
    const labId = await ctx.db.insert("labs", {
      projectId,
      ...(unitId ? { unitId } : {}),
      request: text,
      ...(attached ? { attached } : {}),
      app: { folder, revision: 0, work: { since: now } },
      createdAt: now,
      updatedAt: now,
    })
    return { labId, unitTitle: unit?.title ?? null }
  },
})

/**
 * Takes a lab before starting work on it or deleting it, so that only one can happen.
 * @returns `busy` when something is already being done to it, and `gone` when it was deleted.
 */
export const claim = mutation({
  args: { labId: v.id("labs") },
  handler: async (ctx, { labId }): Promise<"claimed" | "busy" | "gone"> => {
    const lab = await ctx.db.get(labId)
    if (!lab) return "gone"
    if ((await labAppState(ctx, lab)).workingSince) return "busy"
    const now = Date.now()
    await ctx.db.patch(labId, {
      app: { ...lab.app, work: { since: now }, error: undefined, dismissed: undefined },
      updatedAt: now,
    })
    return "claimed"
  },
})

/** Notes the reply that work on a lab is being done in, or lets go of the lab with why it couldn't start. */
export const setWork = mutation({
  args: {
    labId: v.id("labs"),
    reply: v.optional(v.object({ chatId: v.id("workspaceChats"), messageId: v.id("workspaceChatMessages") })),
    error: v.optional(v.string()),
  },
  handler: async (ctx, { labId, reply, error }) => {
    const lab = await ctx.db.get(labId)
    if (!lab) return
    const now = Date.now()
    await ctx.db.patch(labId, {
      app: {
        ...lab.app,
        ...(reply ? { chatId: reply.chatId } : {}),
        work: reply ? { since: lab.app.work?.since ?? now, messageId: reply.messageId } : undefined,
        error: error?.slice(0, 300),
      },
      updatedAt: now,
    })
  },
})

/** Lets go of a lab whose work was being started when Blitz closed. Does nothing if it has started since. */
export const giveUp = mutation({
  args: { labId: v.id("labs"), since: v.number(), error: v.string() },
  handler: async (ctx, { labId, since, error }) => {
    const lab = await ctx.db.get(labId)
    if (!lab?.app.work || lab.app.work.messageId || lab.app.work.since !== since) return
    await ctx.db.patch(labId, { app: { ...lab.app, work: undefined, error: error.slice(0, 300) }, updatedAt: Date.now() })
  },
})

/** Saves the name and description the learner gave a lab, once its `lab.json` has them. */
export const describe = mutation({
  args: { labId: v.id("labs"), title: v.string(), summary: v.string() },
  handler: async (ctx, { labId, title, summary }) => {
    const lab = await ctx.db.get(labId)
    if (lab?.title) await ctx.db.patch(labId, { title, summary, updatedAt: Date.now() })
  },
})

/** Takes away the news that a lab doesn't open, once it has. */
export const opened = mutation({
  args: { labId: v.id("labs") },
  handler: async (ctx, { labId }) => {
    const lab = await ctx.db.get(labId)
    if (lab?.app.error === LAB_NOT_OPENING) await ctx.db.patch(labId, { app: { ...lab.app, error: undefined } })
  },
})

/** Puts away what the lab's page says went wrong. It says so again if more work fails. */
export const dismissError = mutation({
  args: { labId: v.id("labs") },
  handler: async (ctx, { labId }) => {
    const lab = await ctx.db.get(labId)
    if (!lab) return
    const dismissed = lab.app.chatId ? await lastReplyAt(ctx, lab.app.chatId) : undefined
    await ctx.db.patch(labId, { app: { ...lab.app, error: undefined, dismissed } })
  },
})

/** Whether two covers look the same. */
function sameCover(a: Infer<typeof labCoverFields> | undefined, b: Infer<typeof labCoverFields> | undefined): boolean {
  if (!a || !b) return a === b
  if (a.kind === "icon")
    return b.kind === "icon" && a.icon === b.icon && a.color === b.color && a.background === b.background
  return b.kind === a.kind && b.version === a.version
}

/**
 * Saves a lab found in the project's folder, adding it when it is new.
 * @param labId The lab, when it was known before the folder was read. If it has been deleted since, it isn't added again.
 * @param cover Its picture on the Labs page, or nothing when it has none.
 * @param code A summary of its code, given when it is first found and once an agent has finished with it.
 * @param agent The chat an agent is working in and when that turn began, credited with a lab nobody else made since.
 * @param untrusted Whether its folder still says it came from a file and hasn't been agreed to.
 */
export const save = mutation({
  args: {
    projectId: v.id("projects"),
    labId: v.optional(v.id("labs")),
    folder: v.string(),
    title: v.string(),
    summary: v.string(),
    cover: v.optional(labCoverFields),
    code: v.optional(v.string()),
    agent: v.optional(v.object({ chatId: v.id("workspaceChats"), since: v.number() })),
    untrusted: v.optional(v.boolean()),
  },
  handler: async (ctx, { projectId, labId, folder, title, summary, cover, code, agent, untrusted }) => {
    if (!(await ctx.db.get(projectId))) throw new Error("Project not found")
    if (labId && !(await ctx.db.get(labId))) return
    const now = Date.now()
    const lab = await inFolder(ctx, projectId, folder)
    if (!lab) {
      await ctx.db.insert("labs", {
        projectId,
        request: title,
        title,
        summary,
        app: {
          folder,
          revision: 1,
          cover,
          ...(code ? { code } : {}),
          ...(untrusted ? { untrusted } : agent ? { chatId: agent.chatId } : {}),
        },
        createdAt: now,
        updatedAt: now,
      })
      return
    }
    const changed = code !== undefined && code !== lab.app.code
    // The page can notice a new lab before the chat making it does.
    const credited = agent !== undefined && !untrusted && !lab.app.chatId && lab.createdAt >= agent.since
    const agreed = Boolean(lab.app.untrusted) !== Boolean(untrusted)
    if (changed || credited || agreed || lab.title !== title || lab.summary !== summary || !sameCover(lab.app.cover, cover))
      await ctx.db.patch(lab._id, {
        title,
        summary,
        app: {
          ...lab.app,
          cover,
          untrusted: untrusted || undefined,
          ...(credited ? { chatId: agent.chatId } : {}),
          // The first summary has nothing to differ from, so an open page keeps what it has.
          ...(changed ? { code, revision: lab.app.revision + (lab.app.code ? 1 : 0) } : {}),
          error: undefined,
        },
        updatedAt: now,
      })
  },
})

/** Forgets a ready lab whose folder has gone. */
export const forget = mutation({
  args: { labId: v.id("labs") },
  handler: async (ctx, { labId }) => {
    const lab = await ctx.db.get(labId)
    if (lab?.title) await ctx.db.delete(labId)
  },
})
