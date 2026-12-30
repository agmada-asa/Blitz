/**
 * Tracks which tours this installation has seen: the first-run walkthrough,
 * and the What's new tour of each version.
 *
 * Both are kept on the global study preferences row, so they are shared by
 * every device that opens the same Blitz (the desktop app and a phone over
 * the local network) and each tour opens on its own at most once.
 */

import { v } from "convex/values"

import type { Doc } from "./_generated/dataModel"
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server"
import { DEFAULT_DAILY_GOAL_XP } from "../lib/progress"
import { compareVersions, isVersion } from "../lib/version"

/** Reads the one row that holds this installation's preferences, if anything has been saved. */
function savedPreferences(ctx: QueryCtx): Promise<Doc<"studyPreferences"> | null> {
  return ctx.db
    .query("studyPreferences")
    .withIndex("by_scope", (q) => q.eq("scope", "global"))
    .unique()
}

/** Saves what was seen on the preferences row, creating it with the default goal when there isn't one. */
async function saveSeen(
  ctx: MutationCtx,
  existing: Doc<"studyPreferences"> | null,
  seen: Pick<Doc<"studyPreferences">, "walkthroughSeenAt" | "whatsNewSeenVersion">
): Promise<void> {
  const updatedAt = Date.now()
  if (existing) await ctx.db.patch(existing._id, { ...seen, updatedAt })
  else
    await ctx.db.insert("studyPreferences", {
      scope: "global",
      dailyGoalXp: DEFAULT_DAILY_GOAL_XP,
      ...seen,
      updatedAt,
    })
}

/**
 * Says whether the walkthrough should open by itself (`showOnStart`): only
 * when it has never been seen and the Library has no projects yet, so
 * existing installs that predate the walkthrough are not interrupted.
 * `libraryEmpty` lets the last step offer to create the first project.
 * `whatsNewSeen` is the newest version whose tour was seen.
 */
export const status = query({
  args: {},
  handler: async (ctx) => {
    const saved = await savedPreferences(ctx)
    // One row is enough to tell an empty Library from a used one.
    const libraryEmpty = (await ctx.db.query("projects").first()) === null
    return {
      showOnStart: saved?.walkthroughSeenAt === undefined && libraryEmpty,
      libraryEmpty,
      whatsNewSeen: saved?.whatsNewSeenVersion,
    }
  },
})

/** Records that the walkthrough was finished or dismissed. Repeat calls keep the first time. */
export const markSeen = mutation({
  args: {},
  handler: async (ctx) => {
    const existing = await savedPreferences(ctx)
    if (existing?.walkthroughSeenAt === undefined)
      await saveSeen(ctx, existing, { walkthroughSeenAt: Date.now() })
  },
})

/**
 * Records that a version's What's new tour was seen, or that a new
 * installation started on that version. An older version than the one saved
 * changes nothing, so a page left open from before an update can't bring a tour back.
 */
export const markWhatsNewSeen = mutation({
  args: { version: v.string() },
  handler: async (ctx, { version }) => {
    if (!isVersion(version)) throw new Error("That isn't a version of Blitz")
    const existing = await savedPreferences(ctx)
    const seen = existing?.whatsNewSeenVersion
    if (seen === undefined || compareVersions(version, seen) > 0)
      await saveSeen(ctx, existing, { whatsNewSeenVersion: version })
  },
})

/** Most recent answers read to find a project that isn't archived. */
const RECENT_ANSWERS = 50

/**
 * Picks the project the What's new tour shows a feature on: the one last
 * practised, or else the newest with a unit in it, or else the newest.
 * @returns Null when every project is archived or there are none.
 */
export const projectToTry = query({
  args: {},
  handler: async (ctx) => {
    const answers = await ctx.db
      .query("studyEvents")
      .withIndex("by_eventType_occurredAt", (q) => q.eq("eventType", "answer"))
      .order("desc")
      .take(RECENT_ANSWERS)
    for (const projectId of new Set(answers.map((answer) => answer.projectId))) {
      const project = await ctx.db.get(projectId)
      if (project && project.archivedAt === undefined) return project
    }
    const projects = (await ctx.db.query("projects").withIndex("by_createdAt").order("desc").collect()).filter(
      (project) => project.archivedAt === undefined
    )
    for (const project of projects) {
      const unit = await ctx.db
        .query("units")
        .withIndex("by_project_order", (q) => q.eq("projectId", project._id))
        .first()
      if (unit) return project
    }
    return projects[0] ?? null
  },
})
