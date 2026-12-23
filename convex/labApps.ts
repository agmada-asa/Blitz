/**
 * App labs: labs that are real apps in the project's `Labs/` folder.
 *
 * They share the `labs` table with the single-file ones, so both are listed
 * together. A row with `app` is an app lab; it has no title until its
 * `lab.json` has been written, which is when it is ready to open. The work on
 * it is a chat's turn, so its progress is read from that chat rather than kept
 * here. `lib/server/labs/app-folders.ts` keeps these rows in step with the folder.
 */
import { v, type Infer } from "convex/values"

import { mutation, query, type QueryCtx } from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import { labCoverFields } from "./labFields"
import { sourcesInUnit } from "./sourceUnits"
import { MAX_LAB_REQUEST_CHARACTERS } from "../lib/labs/lab"

/** What an agent is doing about an app lab, for its row and its page. */
export type LabAppState = {
  /** The chat that made it, unless that has been deleted. */
  chatId: Id<"workspaceChats"> | null
  /** When the work under way began, or null when nobody is working on it. */
  workingSince: number | null
  /** The reply that work is being done in. */
  workingMessageId: Id<"workspaceChatMessages"> | null
  /** Why the last work on it stopped, when it failed. */
  error: string | null
  /** Goes up each time its code changes. */
  revision: number
}

/** Reads how the work on an app lab stands. Null for a single-file lab. */
export async function labAppState(ctx: Pick<QueryCtx, "db">, lab: Doc<"labs">): Promise<LabAppState | null> {
  if (!lab.app) return null
  const chat = lab.app.chatId ? await ctx.db.get(lab.app.chatId) : null
  // A chat can also be used to talk about the lab, which isn't work on it.
  const working = chat?.status === "running" && chat.agentAutonomy === "full"
  const message = working && chat.activeMessageId ? await ctx.db.get(chat.activeMessageId) : null
  return {
    chatId: chat?._id ?? null,
    workingSince: working ? (message?.createdAt ?? chat.updatedAt) : null,
    workingMessageId: message?._id ?? null,
    error: working ? null : (lab.app.error ?? chat?.lastError ?? null),
    revision: lab.app.revision,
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

/** Returns what the server needs to open, change or delete an app lab. Null when it is gone or isn't one. */
export const get = query({
  args: { labId: v.id("labs") },
  handler: async (ctx, { labId }) => {
    const lab = await ctx.db.get(labId)
    if (!lab?.app) return null
    const unit = lab.unitId ? await ctx.db.get(lab.unitId) : null
    return {
      projectId: lab.projectId,
      folder: lab.app.folder,
      title: lab.title ?? null,
      request: lab.request,
      unitTitle: unit?.title ?? null,
      state: await labAppState(ctx, lab),
    }
  },
})

/** Finds a project's app lab by its folder. */
async function inFolder(ctx: Pick<QueryCtx, "db">, projectId: Id<"projects">, folder: string) {
  const labs = await ctx.db
    .query("labs")
    .withIndex("by_project_createdAt", (q) => q.eq("projectId", projectId))
    .collect()
  return labs.find((lab) => lab.app?.folder === folder)
}

/** Records a lab that was asked for, before its agent starts. */
export const create = mutation({
  args: {
    projectId: v.id("projects"),
    unitId: v.optional(v.id("units")),
    request: v.string(),
    folder: v.string(),
  },
  handler: async (ctx, { projectId, unitId, request, folder }) => {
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
      app: { folder, revision: 0 },
      createdAt: now,
      updatedAt: now,
    })
    return { labId, unitTitle: unit?.title ?? null }
  },
})

/** Notes the chat working on a lab, or why it couldn't start. */
export const setWork = mutation({
  args: { labId: v.id("labs"), chatId: v.optional(v.id("workspaceChats")), error: v.optional(v.string()) },
  handler: async (ctx, { labId, chatId, error }) => {
    const lab = await ctx.db.get(labId)
    if (!lab?.app) return
    await ctx.db.patch(labId, {
      app: { ...lab.app, ...(chatId ? { chatId } : {}), error: error?.slice(0, 300) },
      updatedAt: Date.now(),
    })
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
 * @param cover Its picture on the Labs page, or nothing when it has none.
 * @param code A summary of its code, given once an agent has finished with it.
 * @returns The lab, and whether its code is different from what was running.
 */
export const save = mutation({
  args: {
    projectId: v.id("projects"),
    folder: v.string(),
    title: v.string(),
    summary: v.string(),
    cover: v.optional(labCoverFields),
    code: v.optional(v.string()),
    chatId: v.optional(v.id("workspaceChats")),
  },
  handler: async (ctx, { projectId, folder, title, summary, cover, code, chatId }) => {
    if (!(await ctx.db.get(projectId))) throw new Error("Project not found")
    const now = Date.now()
    const lab = await inFolder(ctx, projectId, folder)
    if (!lab?.app) {
      const labId = await ctx.db.insert("labs", {
        projectId,
        request: title,
        title,
        summary,
        app: { folder, revision: 1, cover, ...(code ? { code } : {}), ...(chatId ? { chatId } : {}) },
        createdAt: now,
        updatedAt: now,
      })
      return { labId, changed: false }
    }
    const changed = code !== undefined && code !== lab.app.code
    if (changed || lab.title !== title || lab.summary !== summary || !sameCover(lab.app.cover, cover))
      await ctx.db.patch(lab._id, {
        title,
        summary,
        app: {
          ...lab.app,
          cover,
          ...(changed ? { code, revision: lab.app.revision + 1 } : {}),
          error: undefined,
        },
        updatedAt: now,
      })
    return { labId: lab._id, changed }
  },
})

/** Forgets ready labs whose folder is gone. One still being made has no folder yet, so it stays. */
export const dropMissing = mutation({
  args: { projectId: v.id("projects"), folders: v.array(v.string()) },
  handler: async (ctx, { projectId, folders }) => {
    const labs = await ctx.db
      .query("labs")
      .withIndex("by_project_createdAt", (q) => q.eq("projectId", projectId))
      .collect()
    const present = new Set(folders)
    for (const lab of labs) if (lab.app && lab.title && !present.has(lab.app.folder)) await ctx.db.delete(lab._id)
  },
})
