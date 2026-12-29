/** Owns project metadata and atomic removal of project-owned study data. */

import { mutation, query } from "./_generated/server"
import { ConvexError, v } from "convex/values"
import type { Id, TableNames } from "./_generated/dataModel"
import {
  iconForText,
  isProjectColour,
  isProjectIcon,
  leastUsedColour,
} from "../lib/project-look"
import {
  deletionPlan,
  planChat,
  planRows,
  runDeletion,
} from "./workspaceChats"

/** Lists project metadata newest first without scanning related collections. */
export const listProjects = query({
  args: {},
  handler: async (ctx) => {
    const projects = await ctx.db
      .query("projects")
      .withIndex("by_createdAt")
      .order("desc")
      .collect()

    return projects
  },
})

/** Returns a project by ID, or null when it no longer exists. */
export const getProject = query({
  args: { projectId: v.id("projects") },
  handler: (ctx, args) => ctx.db.get(args.projectId),
})

/** Creates a project after trimming and bounding its user-visible title, with a colour few others use and an icon matched from its name. */
export const createProject = mutation({
  args: { title: v.string() },
  handler: async (ctx, args) => {
    const title = args.title.trim()
    if (!title) throw new Error("Project title is required")
    if (title.length > 200) throw new Error("Project title is too long")
    const others = await ctx.db.query("projects").collect()
    return ctx.db.insert("projects", {
      title,
      colour: leastUsedColour(others.map((project) => project.colour)),
      icon: iconForText(title),
      createdAt: Date.now(),
    })
  },
})

/**
 * Renames an existing project without changing its sources or study history. A project whose icon
 * Blitz chose takes the icon the new name matches, if it matches one.
 */
export const renameProject = mutation({
  args: { projectId: v.id("projects"), title: v.string() },
  handler: async (ctx, args) => {
    const title = args.title.trim()
    if (!title || title.length > 200)
      throw new ConvexError("Use a project name between 1 and 200 characters.")
    const project = await ctx.db.get(args.projectId)
    if (!project) throw new ConvexError("This project no longer exists.")
    const icon = project.iconChosen ? undefined : iconForText(title)
    await ctx.db.patch(args.projectId, { title, ...(icon ? { icon } : {}) })
  },
})

/**
 * Sets the colour and icon the learner chose for a project. An empty icon means the first letters
 * of its name. Either can be left out to keep it as it is. A chosen icon is never changed by Blitz.
 */
export const setProjectLook = mutation({
  args: {
    projectId: v.id("projects"),
    colour: v.optional(v.string()),
    icon: v.optional(v.string()),
  },
  handler: async (ctx, { projectId, colour, icon }) => {
    if (colour !== undefined && !isProjectColour(colour))
      throw new ConvexError("Choose one of the colours shown.")
    if (icon !== undefined && icon !== "" && !isProjectIcon(icon))
      throw new ConvexError("Choose one of the icons shown.")
    if (!(await ctx.db.get(projectId))) throw new ConvexError("This project no longer exists.")
    await ctx.db.patch(projectId, {
      ...(colour !== undefined ? { colour } : {}),
      // Patching undefined removes the icon, which shows letters.
      ...(icon !== undefined ? { icon: icon || undefined, iconChosen: true } : {}),
    })
  },
})

/**
 * Gives every project made before looks existed a colour and, where its name matches one, an icon,
 * oldest first, by the same rules as a new project. Projects that have a colour are left alone, so
 * running it again does nothing.
 * @returns How many projects were given a look.
 */
export const assignProjectLooks = mutation({
  args: {},
  handler: async (ctx) => {
    const projects = await ctx.db.query("projects").withIndex("by_createdAt").collect()
    const taken = projects.map((project) => project.colour)
    let assigned = 0
    for (const [index, project] of projects.entries()) {
      if (project.colour) continue
      const colour = leastUsedColour(taken)
      taken[index] = colour
      const icon = project.icon || project.iconChosen ? undefined : iconForText(project.title)
      await ctx.db.patch(project._id, { colour, ...(icon ? { icon } : {}) })
      assigned += 1
    }
    return assigned
  },
})

/** Archives or restores a project. Archiving only sets `archivedAt`, so sources, study history and review schedules stay intact. */
export const setProjectArchived = mutation({
  args: { projectId: v.id("projects"), archived: v.boolean() },
  handler: async (ctx, { projectId, archived }) => {
    if (!(await ctx.db.get(projectId)))
      throw new ConvexError("This project no longer exists.")
    // Patching undefined removes the field, which restores the project.
    await ctx.db.patch(projectId, {
      archivedAt: archived ? Date.now() : undefined,
    })
  },
})

/**
 * Deletes a project and every record it owns atomically: study content and
 * history, exams, chats with their messages and uploads, and worker jobs.
 * Records owned by other projects or by unassigned chats are left alone.
 * Local files stay on disk for recovery. A project too large to delete at
 * once, or with a chat whose reply is still opening its runtime thread, is
 * refused with nothing deleted, and deleting it again is a no-op.
 */
export const deleteProject = mutation({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    if (!(await ctx.db.get(projectId))) return
    const plan = deletionPlan(
      "This project is too large to delete at once. Nothing was deleted.",
      "A chat in this project is still starting its reply. Try again in a few seconds."
    )
    /** Plans every row of one table that an index lists under this project. */
    const owned = <Row extends { _id: Id<TableNames> }>(query: {
      take(count: number): Promise<Row[]>
    }) => planRows(plan, query)
    const db = ctx.db

    // Study content and history. Milestones and question runs are found by
    // project because they can outlive a deleted unit.
    await owned(db.query("units").withIndex("by_project_order", (q) => q.eq("projectId", projectId)))
    await owned(db.query("sources").withIndex("by_project", (q) => q.eq("projectId", projectId)))
    await owned(db.query("sourceUnitLinks").withIndex("by_project", (q) => q.eq("projectId", projectId)))
    await owned(db.query("topics").withIndex("by_project", (q) => q.eq("projectId", projectId)))
    await owned(db.query("concepts").withIndex("by_project", (q) => q.eq("projectId", projectId)))
    await owned(db.query("learningItems").withIndex("by_project", (q) => q.eq("projectId", projectId)))
    await owned(db.query("questionGenerations").withIndex("by_project", (q) => q.eq("projectId", projectId)))
    await owned(db.query("refreshDecks").withIndex("by_project", (q) => q.eq("projectId", projectId)))
    await owned(db.query("labs").withIndex("by_project_createdAt", (q) => q.eq("projectId", projectId)))
    await owned(db.query("writingActivities").withIndex("by_project_createdAt", (q) => q.eq("projectId", projectId)))
    await owned(db.query("studyEvents").withIndex("by_project_clientEventId", (q) => q.eq("projectId", projectId)))
    await owned(db.query("conceptReviews").withIndex("by_project_concept", (q) => q.eq("projectId", projectId)))
    await owned(db.query("learningActivity").withIndex("by_project", (q) => q.eq("projectId", projectId)))
    await owned(db.query("examPapers").withIndex("by_project_createdAt", (q) => q.eq("projectId", projectId)))
    await owned(db.query("examAttempts").withIndex("by_project", (q) => q.eq("projectId", projectId)))

    // Search data, generated files, and agent work.
    await owned(db.query("sourceChunks").withIndex("by_project", (q) => q.eq("projectId", projectId)))
    await owned(db.query("sourceOutlines").withIndex("by_project_source", (q) => q.eq("projectId", projectId)))
    await owned(db.query("artifacts").withIndex("by_project_updatedAt", (q) => q.eq("projectId", projectId)))
    await owned(db.query("agentTasks").withIndex("by_project_updatedAt", (q) => q.eq("projectId", projectId)))

    // Chats, their messages and uploads. Project uploads are listed by
    // project; uploads a chat owns without a project are purged afterwards.
    await owned(db.query("chatDocuments").withIndex("by_project", (q) => q.eq("projectId", projectId)))
    const chats = await owned(db.query("workspaceChats").withIndex("by_project_updatedAt", (q) => q.eq("projectId", projectId)))
    for (const chat of chats) await planChat(ctx, plan, chat)

    // Removing job and lease records in this transaction stops late worker commits.
    await owned(db.query("ingestionJobs").withIndex("by_project_createdAt", (q) => q.eq("projectId", projectId)))
    await owned(db.query("preparationJobs").withIndex("by_project_source", (q) => q.eq("projectId", projectId)))
    const proposals = await owned(db.query("researchProposals").withIndex("by_project_createdAt", (q) => q.eq("projectId", projectId)))
    for (const proposal of proposals)
      await owned(db.query("researchProposalImports").withIndex("by_proposal_sourceIndex", (q) => q.eq("proposalId", proposal._id)))

    await runDeletion(ctx, plan)
    await ctx.db.delete(projectId)
  },
})
