/**
 * Shares the validator for a research run's progress between the schema and the
 * mutation the local worker reports it to.
 */

import { v } from "convex/values"

/** Bounded, user-visible research lifecycle event with no model internals. */
export const researchActivityEvent = v.object({
  stage: v.union(
    v.literal("queued"),
    v.literal("running"),
    v.literal("searching"),
    v.literal("synthesizing"),
    v.literal("completed"),
    v.literal("failed")
  ),
  label: v.optional(v.string()),
  query: v.optional(v.string()),
  tool: v.optional(v.literal("web_search")),
  occurredAt: v.number(),
  elapsedMs: v.number(),
})
