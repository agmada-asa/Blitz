/**
 * What Blitz's pages read about labs, the apps an agent builds for a project.
 *
 * A lab is a folder in the project's `Labs/` folder, and its row here says how
 * to list it. `labApps.ts` has what the server uses to make, change and find
 * labs, and to keep the rows in step with the folders.
 */
import { v } from "convex/values"

import { mutation, query } from "./_generated/server"
import { labAppState } from "./labApps"
import { labTrail } from "../lib/labs/steps"

/** Lists a project's labs, newest first, with how each is getting on. */
export const list = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    const project = await ctx.db.get(projectId)
    if (!project) return null
    const labs = await ctx.db
      .query("labs")
      .withIndex("by_project_createdAt", (q) => q.eq("projectId", projectId))
      .order("desc")
      .collect()
    return {
      projectTitle: project.title,
      labs: await Promise.all(
        labs.map(async (lab) => {
          const unit = lab.unitId ? await ctx.db.get(lab.unitId) : null
          const app = await labAppState(ctx, lab)
          // Only a tile with no cover yet has room for the steps.
          const reply = !lab.title && app.workingMessageId ? await ctx.db.get(app.workingMessageId) : null
          return {
            id: lab._id,
            title: lab.title ?? null,
            summary: lab.summary ?? null,
            request: lab.request,
            unitTitle: unit?.title ?? null,
            folder: lab.app.folder,
            /** How the work on it stands. */
            app,
            /** What the agent making it has just done, oldest first. */
            steps: labTrail(reply?.providerEvents ?? []),
            /** Its picture, or null when the page should pick an icon. */
            cover: lab.app.cover ?? null,
            createdAt: lab.createdAt,
          }
        })
      ),
    }
  },
})

/** Returns one lab for its page. Null when it is gone. */
export const get = query({
  args: { labId: v.id("labs") },
  handler: async (ctx, { labId }) => {
    const lab = await ctx.db.get(labId)
    if (!lab) return null
    const project = await ctx.db.get(lab.projectId)
    if (!project) return null
    return {
      id: lab._id,
      projectId: lab.projectId,
      projectTitle: project.title,
      request: lab.request,
      app: await labAppState(ctx, lab),
      title: lab.title ?? null,
      summary: lab.summary ?? null,
    }
  },
})

/** Takes a lab off the list. The server deletes its folder first. */
export const remove = mutation({
  args: { labId: v.id("labs") },
  handler: async (ctx, { labId }) => {
    if (await ctx.db.get(labId)) await ctx.db.delete(labId)
  },
})
