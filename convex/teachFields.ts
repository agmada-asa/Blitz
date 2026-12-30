/**
 * Validators for a Teach session's lesson outline and section plan, shared by
 * the schema and the mutation that records Teach progress. The shapes mirror
 * `TeachOutline` and `TeachSectionPlan` in `lib/teach.ts`.
 *
 * Also the state of a lesson update (`lib/teach-updates.ts`) and the records a
 * long session keeps about its model context (usage after
 * each turn and every compaction, mirroring `lib/context-usage.ts`), the style
 * a redone Teach reply was asked for, and the runtime notices saved on any
 * chat reply (`lib/turn-notices.ts`).
 */

import { v } from "convex/values"

/** The tutor's outline: a title and sections, each with its concept names. */
export const teachOutlineFields = v.object({
  title: v.string(),
  sections: v.array(
    v.object({
      id: v.string(),
      title: v.string(),
      /** Distinct examinable ideas the section teaches; absent on older outlines. */
      concepts: v.optional(v.array(v.string())),
    })
  ),
})

/** How the tutor will treat each section after the pre-check. */
export const teachSectionPlanFields = v.array(
  v.object({
    id: v.string(),
    mode: v.union(v.literal("skip"), v.literal("skim"), v.literal("teach")),
  })
)

/** A section waiting to be taught because new files changed or added it. */
export const teachPendingSectionFields = v.object({
  id: v.string(),
  change: v.union(v.literal("updated"), v.literal("added")),
  /** What the new files change, passed to the tutor when it teaches the section. */
  note: v.string(),
})

/** One finished lesson update, shown as a divider where it happened. */
export const teachUpdateRecordFields = v.object({
  at: v.number(),
  filenames: v.array(v.string()),
  summary: v.string(),
  sections: v.array(
    v.object({
      id: v.string(),
      change: v.union(v.literal("updated"), v.literal("added")),
    })
  ),
})

/** A lesson update in progress, or the one that last failed. */
export const teachUpdateRunFields = v.object({
  status: v.union(v.literal("running"), v.literal("failed")),
  /** Identifies the run, so a late finish from an expired run changes nothing. */
  token: v.string(),
  startedAt: v.number(),
  sourceIds: v.array(v.id("sources")),
  error: v.optional(v.string()),
})

/** How a redone Teach reply was asked to explain the section again. */
export const teachRedoStyleField = v.union(
  v.literal("simpler"),
  v.literal("example"),
  v.literal("shorter")
)

/** How full a chat's model context was after its last turn. */
export const contextUsageFields = v.object({
  usedTokens: v.number(),
  maxTokens: v.optional(v.number()),
  /** 0 to 100, when the window is known. */
  percent: v.optional(v.number()),
  /** Used tokens by group, when the runtime breaks them down (Claude Code). */
  categories: v.optional(
    v.array(
      v.object({
        label: v.union(
          v.literal("instructions"),
          v.literal("tools"),
          v.literal("conversation"),
          v.literal("other")
        ),
        tokens: v.number(),
      })
    )
  ),
  updatedAt: v.number(),
})

/**
 * One compaction of a chat's context. `auto` ran before a turn because the
 * context passed Blitz's threshold, `overflow` after a reply ran out of room,
 * `manual` when the learner chose Compact now, and `runtime` when the runtime
 * compacted by itself mid-turn.
 */
export const contextCompactionFields = v.object({
  at: v.number(),
  origin: v.union(
    v.literal("auto"),
    v.literal("overflow"),
    v.literal("manual"),
    v.literal("runtime")
  ),
  /** Context fullness before compacting, in percent, when it was known. */
  fromPercent: v.optional(v.number()),
  /** The reply that was being written when the compaction happened. */
  messageId: v.optional(v.id("workspaceChatMessages")),
})

/**
 * What a section written ahead was written from. It is thrown away once any of
 * this has changed, because its session no longer matches the lesson's.
 */
export const preparedBasisFields = v.object({
  /** The lesson's session, which the section's was copied from. */
  sessionId: v.string(),
  /** When that session was last compacted. */
  compactedAt: v.optional(v.number()),
  /** When the lesson was last updated with new files. */
  updatedAt: v.optional(v.number()),
})

/**
 * One step an agent took during a reply (`ProviderActivityEvent`). The schema
 * and the mutation that saves steps share it, since a field only one of them
 * knew would have every save refused.
 */
export const providerEventFields = v.object({
  id: v.string(),
  type: v.literal("tool"),
  title: v.string(),
  status: v.union(v.literal("running"), v.literal("completed"), v.literal("failed")),
  detail: v.optional(v.string()),
  startedAt: v.optional(v.number()),
  completedAt: v.optional(v.number()),
})

/** A refusal, denied tool, safety check, or list of unseen images, saved on the reply it explains. */
export const turnNoticeFields = v.object({
  kind: v.union(
    v.literal("refusal"),
    v.literal("permission-denied"),
    v.literal("moderation"),
    v.literal("unseen-images")
  ),
  message: v.string(),
  details: v.optional(v.string()),
})
