/** Shares lab validators between the schema and `labs.ts`, so both accept the same shapes. */
import { v } from "convex/values"

/** One finished version of a lab: what the agent wrote and the script made from it. */
export const labVersionColumns = {
  title: v.string(),
  summary: v.string(),
  /** TypeScript as the agent wrote it, for later changes. */
  code: v.string(),
  /** The script the sandboxed frame runs, from `lib/server/labs/compile.ts`. */
  compiled: v.string(),
  /** Checks the lab passed before it was shown. */
  checksPassed: v.optional(v.number()),
  madeAt: v.number(),
}

/** A version as an argument to the mutations that save one. */
export const labVersionFields = v.object(labVersionColumns)

/**
 * Set on a lab that is an app in the project's `Labs/` folder (`labApps.ts`),
 * which has no versions, runs or saved progress of its own here.
 */
export const labAppFields = v.object({
  /** Name of its folder. */
  folder: v.string(),
  /** Sums up its code, so a change to it is noticed. */
  code: v.optional(v.string()),
  /** Goes up each time the code changes, so an open page starts the new one. */
  revision: v.number(),
  /** The chat whose agent works on it. */
  chatId: v.optional(v.id("workspaceChats")),
  /** Why work on it couldn't start. */
  error: v.optional(v.string()),
})

/**
 * The work under way on a lab. `writing` is the agent's turn, `checking` waits
 * for an open Blitz window to try the draft out, and `failed` keeps the reason.
 */
export const labRunFields = v.object({
  /** Tells runs apart, so a late reply from a replaced run is ignored. */
  id: v.string(),
  kind: v.union(v.literal("create"), v.literal("change"), v.literal("fix")),
  status: v.union(v.literal("writing"), v.literal("checking"), v.literal("failed")),
  /** What the learner asked for, or the error being fixed. */
  request: v.string(),
  /** Times the draft has been sent back to be fixed. */
  repairs: v.number(),
  draftId: v.optional(v.id("labVersions")),
  /** The window trying the draft out, since when, and how many times that has been started. */
  check: v.optional(v.object({ by: v.string(), at: v.number(), tries: v.number() })),
  error: v.optional(v.string()),
  startedAt: v.number(),
  updatedAt: v.number(),
})
