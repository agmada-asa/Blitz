/**
 * Tracks whether this installation has seen the first-run walkthrough.
 *
 * The flag lives on the global study preferences row, so it is shared by
 * every device that opens the same Blitz (the desktop app and a phone over
 * the local network) and the walkthrough opens on its own at most once.
 */

import { mutation, query } from "./_generated/server"
import { DEFAULT_DAILY_GOAL_XP } from "../lib/progress"

/**
 * Says whether the walkthrough should open by itself (`showOnStart`): only
 * when it has never been seen and the Library has no projects yet, so
 * existing installs that predate the walkthrough are not interrupted.
 * `libraryEmpty` lets the last step offer to create the first project.
 */
export const status = query({
  args: {},
  handler: async (ctx) => {
    const saved = await ctx.db
      .query("studyPreferences")
      .withIndex("by_scope", (q) => q.eq("scope", "global"))
      .unique()
    // One row is enough to tell an empty Library from a used one.
    const libraryEmpty = (await ctx.db.query("projects").first()) === null
    return {
      showOnStart: saved?.walkthroughSeenAt === undefined && libraryEmpty,
      libraryEmpty,
    }
  },
})

/** Records that the walkthrough was finished or dismissed. Repeat calls keep the first time. */
export const markSeen = mutation({
  args: {},
  handler: async (ctx) => {
    const existing = await ctx.db
      .query("studyPreferences")
      .withIndex("by_scope", (q) => q.eq("scope", "global"))
      .unique()
    const now = Date.now()
    if (existing) {
      if (existing.walkthroughSeenAt === undefined)
        await ctx.db.patch(existing._id, { walkthroughSeenAt: now, updatedAt: now })
      return
    }
    await ctx.db.insert("studyPreferences", {
      scope: "global",
      dailyGoalXp: DEFAULT_DAILY_GOAL_XP,
      walkthroughSeenAt: now,
      updatedAt: now,
    })
  },
})
