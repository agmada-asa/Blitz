/**
 * Reads where each source is in its preparation: whether Teach can use it
 * yet, is still being read, failed, or was kept as an original with no
 * readable text.
 *
 * An uploaded original is tracked by its ingestion job. A source written from
 * text has a preparation job instead: research imports still write completed
 * ones as import checkpoints, and older rows from the removed batch worker
 * remain readable so their status stays accurate. Each source costs one
 * indexed read of its newest job, so the Sources page can show status for
 * every file without a separate, separately limited job list.
 */

import { query, type QueryCtx } from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import { v } from "convex/values"

/**
 * Whether a source can be taught now. `pending` is still being read and
 * `unsupported` is a saved original with no readable text; neither is
 * offered to Teach.
 */
export type SourceReadiness = "ready" | "pending" | "unsupported" | "failed"

/** What the source views show about one source's preparation. */
export type SourceState = {
  readiness: SourceReadiness
  /** Why it failed, when the job or source recorded a reason. */
  error?: string
  /** Percentage through an older chunked preparation that reported its size. */
  progress?: number
}

/** Most sources one status read may name; the dialog and MCP ask about one upload batch. */
export const MAX_STATUS_SOURCES = 50

/**
 * Reads one source's newest job and derives its state.
 *
 * @param now The query's clock, so an expired preparation lease reads as stopped.
 * @returns Readiness plus an error or older chunk progress when there is one.
 */
export async function sourceState(
  ctx: Pick<QueryCtx, "db">,
  source: Doc<"sources">,
  now: number
): Promise<SourceState> {
  if (source.relativeKey) {
    // Only original uploads have a stored file and an ingestion job.
    const job = await ctx.db
      .query("ingestionJobs")
      .withIndex("by_source", (q) => q.eq("sourceId", source._id))
      .order("desc")
      .first()
    const failed = job?.status === "failed" || source.status === "failed"
    const error = job?.error ?? source.error
    return {
      readiness: failed
        ? "failed"
        : job?.status === "queued" ||
            job?.status === "running" ||
            source.status === "processing"
          ? "pending"
          : source.unsupported
            ? "unsupported"
            : "ready",
      ...(failed && error ? { error } : {}),
    }
  }
  const job = await ctx.db
    .query("preparationJobs")
    .withIndex("by_project_source", (q) =>
      q.eq("projectId", source.projectId).eq("sourceId", source._id)
    )
    .order("desc")
    .first()
  const stopped = job?.status === "leased" && (job.leaseExpiresAt ?? 0) <= now
  const failed = job?.status === "failed" || stopped || source.status === "failed"
  // A finished job outranks the source's own flag, which older workers left behind.
  const pending =
    !failed &&
    (job ? job.status === "queued" || job.status === "leased" : source.status === "processing")
  const error =
    job?.lastError ??
    (stopped ? "Preparation stopped before it finished. Retry to resume." : source.error)
  return {
    readiness: failed ? "failed" : pending ? "pending" : source.unsupported ? "unsupported" : "ready",
    ...(failed && error ? { error } : {}),
    ...(pending && job?.totalChunks
      ? { progress: Math.min(100, (job.nextChunkOrdinal / job.totalChunks) * 100) }
      : {}),
  }
}

/**
 * Returns the state of a few named sources in one project, for an upload
 * waiting on extraction and a source's own page. Sources from another
 * project or since deleted are left out.
 *
 * @throws When more than {@link MAX_STATUS_SOURCES} sources are named.
 */
export const sourceStates = query({
  args: { projectId: v.id("projects"), sourceIds: v.array(v.id("sources")) },
  handler: async (ctx, { projectId, sourceIds }) => {
    if (sourceIds.length > MAX_STATUS_SOURCES)
      throw new Error(`Status may include at most ${MAX_STATUS_SOURCES} sources`)
    const now = Date.now()
    const states = await Promise.all(
      [...new Set(sourceIds)].map(async (sourceId: Id<"sources">) => {
        const source = await ctx.db.get(sourceId)
        if (!source || source.projectId !== projectId) return null
        return {
          sourceId,
          // A book that turned out too long to teach as one unit is a reference.
          reference: source.role === "reference",
          ...(await sourceState(ctx, source, now)),
        }
      })
    )
    return states.filter((state) => state !== null)
  },
})
