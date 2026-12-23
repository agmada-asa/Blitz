/** Persists extracted sources and tracks their generation lifecycle. */

import { paginationOptsValidator } from "convex/server"
import { internal } from "./_generated/api"
import { internalMutation, mutation, query, type QueryCtx } from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import { v } from "convex/values"
import { sourceImportFingerprint } from "../lib/source-fingerprint"
import { resolveQueuedAiSelection } from "./ai_provider_settings"
import { sourceState } from "./preparation"
import { addSourceToUnit, deleteSourceLinks } from "./sourceUnits"

/** Validator for source formats accepted by the extraction interface. */
const sourceKind = v.union(
  v.literal("pdf"),
  v.literal("markdown"),
  v.literal("text"),
  v.literal("paste")
)
/** Validator for the three reachable generation states. */
const sourceStatus = v.union(
  v.literal("processing"),
  v.literal("ready"),
  v.literal("failed")
)

/** Maximum text accepted in one persisted source part. */
export const MAX_SOURCE_TEXT_LENGTH = 120_000

/** Supported source input shape shared by source creation mutations. */
type SourceCreateInput = {
  projectId: Id<"projects">
  filename: string
  kind: "pdf" | "markdown" | "text" | "paste"
  extractedText: string
  originalUrl?: string
}

/** Normalized source fields used for fingerprinting and persistence. */
type NormalizedSourceInput = SourceCreateInput

/** Read context required while validating and deduplicating a source input. */
type SourceWriteContext = Pick<QueryCtx, "db">

/** Validates one source input and returns normalized values for persistence. */
async function validateSourceInput(
  ctx: SourceWriteContext,
  args: SourceCreateInput
): Promise<NormalizedSourceInput> {
  if (!(await ctx.db.get(args.projectId))) throw new Error("Project not found")
  const filename = args.filename.trim()
  const extractedText = args.extractedText.trim()
  if (!filename) throw new Error("Filename is required")
  if (filename.length > 255) throw new Error("Filename is too long")
  if (!extractedText) throw new Error("Source text is required")
  if (extractedText.length > MAX_SOURCE_TEXT_LENGTH)
    throw new Error("Source text is too large")
  const originalUrl = args.originalUrl?.trim() || undefined
  if (originalUrl !== undefined) {
    if (originalUrl.length > 2_048) throw new Error("Source URL is too long")
    let parsedUrl: URL
    try {
      parsedUrl = new URL(originalUrl)
    } catch {
      throw new Error("Source URL is invalid")
    }
    if (
      (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") ||
      parsedUrl.username ||
      parsedUrl.password
    )
      throw new Error("Source URL must be a public HTTP(S) URL")
  }
  return { ...args, filename, extractedText, originalUrl }
}

/** Finds an exact source match through its durable project fingerprint index. */
async function findMatchingSource(
  ctx: SourceWriteContext,
  input: NormalizedSourceInput
) {
  const importFingerprint = sourceImportFingerprint({
    filename: input.filename,
    kind: input.kind,
    text: input.extractedText,
    originalUrl: input.originalUrl,
  })
  const candidates = await ctx.db
    .query("sources")
    .withIndex("by_project_fingerprint", (q) =>
      q
        .eq("projectId", input.projectId)
        .eq("importFingerprint", importFingerprint)
    )
    .take(2)
  const source = candidates.find(
    (candidate) =>
      candidate.filename === input.filename &&
      candidate.kind === input.kind &&
      candidate.extractedText === input.extractedText &&
      candidate.originalUrl === input.originalUrl
  )
  return { source, importFingerprint }
}

/** Lists a bounded page of source metadata attached to a project, newest first. */
export const listSources = query({
  args: {
    projectId: v.id("projects"),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    if (args.paginationOpts.numItems > 20)
      throw new Error("Source pages may contain at most 20 items")
    const page = await ctx.db
      .query("sources")
      .withIndex("by_project", (q) => q.eq("projectId", args.projectId))
      .order("desc")
      .paginate(args.paginationOpts)

    return {
      ...page,
      page: page.page.map((source) => {
        // The project view needs status and summaries, not the original upload.
        return Object.fromEntries(
          Object.entries(source).filter(([key]) => key !== "extractedText")
        ) as Omit<typeof source, "extractedText">
      }),
    }
  },
})

/** Creates a processing source after validating its parent and bounded content. */
export const createSource = mutation({
  args: {
    projectId: v.id("projects"),
    filename: v.string(),
    kind: sourceKind,
    extractedText: v.string(),
    originalUrl: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const input = await validateSourceInput(ctx, args)
    const { source: existing, importFingerprint } = await findMatchingSource(
      ctx,
      input
    )
    if (existing) return existing._id
    return ctx.db.insert("sources", {
      projectId: args.projectId,
      filename: input.filename,
      kind: args.kind,
      extractedText: input.extractedText,
      ...(input.originalUrl ? { originalUrl: input.originalUrl } : {}),
      importFingerprint,
      status: "processing",
      createdAt: Date.now(),
    })
  },
})

/** Atomically creates one source part and its preparation job for new uploads. */
export const createAndEnqueue = mutation({
  args: {
    projectId: v.id("projects"),
    filename: v.string(),
    kind: sourceKind,
    extractedText: v.string(),
    originalUrl: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const input = await validateSourceInput(ctx, args)
    const { source: existing, importFingerprint } = await findMatchingSource(
      ctx,
      input
    )
    let sourceId = existing?._id
    if (!sourceId) {
      sourceId = await ctx.db.insert("sources", {
        projectId: args.projectId,
        filename: input.filename,
        kind: args.kind,
        extractedText: input.extractedText,
        ...(input.originalUrl ? { originalUrl: input.originalUrl } : {}),
        importFingerprint,
        status: "processing",
        createdAt: Date.now(),
      })
    }
    const existingJob = await ctx.db
      .query("preparationJobs")
      .withIndex("by_project_source", (q) =>
        q.eq("projectId", args.projectId).eq("sourceId", sourceId!)
      )
      .first()
    if (existingJob?.status === "failed") {
      // Re-uploading the same part is an explicit retry, preserving saved sections.
      await ctx.db.patch(existingJob._id, {
        status: "queued",
        lastError: undefined,
        workerId: undefined,
        leaseToken: undefined,
        leaseExpiresAt: undefined,
        updatedAt: Date.now(),
      })
      await ctx.db.patch(sourceId, { status: "processing", error: undefined })
      return {
        sourceId,
        jobId: existingJob._id,
        status: "queued" as const,
        alreadyQueued: true,
      }
    }
    if (existingJob)
      return {
        sourceId,
        jobId: existingJob._id,
        status: existingJob.status,
        alreadyQueued: true,
      }
    const selection = await resolveQueuedAiSelection(ctx, "cardGeneration")
    const now = Date.now()
    const jobId = await ctx.db.insert("preparationJobs", {
      projectId: args.projectId,
      sourceId,
      sourceTextSnapshot: input.extractedText,
      sourceFilename: input.filename,
      sourceKind: args.kind,
      status: "queued",
      nextChunkOrdinal: 0,
      providerId: selection.providerId,
      generationModel: selection.model,
      generationEffort: selection.effort,
      generatedItemCount: 0,
      attemptCount: 0,
      createdAt: now,
      updatedAt: now,
    })
    if (existing)
      await ctx.db.patch(sourceId, { status: "processing", error: undefined })
    return {
      sourceId,
      jobId,
      status: "queued" as const,
      alreadyQueued: false,
    }
  },
})

/** Creates an original-file record and durable ingestion job after filesystem commit. */
export const createOriginalSource = mutation({
  args: {
    projectId: v.id("projects"),
    /** Unit the upload belongs to; must be in the same project. */
    unitId: v.optional(v.id("units")),
    /** Public page a fetched link source came from. */
    originalUrl: v.optional(v.string()),
    filename: v.string(),
    kind: sourceKind,
    relativeKey: v.string(),
    mimeType: v.optional(v.string()),
    sizeBytes: v.number(),
    contentHash: v.string(),
    unsupported: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    if (!(await ctx.db.get(args.projectId)))
      throw new Error("Project not found")
    if (!args.relativeKey.startsWith("Sources/") || args.sizeBytes < 1)
      throw new Error("Original source metadata is invalid")
    if (args.unitId) {
      const unit = await ctx.db.get(args.unitId)
      if (!unit) throw new Error("Unit not found")
      if (unit.projectId !== args.projectId)
        throw new Error("Unit belongs to another project")
    }
    const duplicate = await ctx.db
      .query("sources")
      .withIndex("by_project_contentHash", (q) =>
        q.eq("projectId", args.projectId).eq("contentHash", args.contentHash)
      )
      .first()
    if (duplicate) {
      // Re-uploading a file into a unit files it there too: an unsorted file
      // moves in, and one already in another unit is shared with this one. A
      // reference book stays a reference book.
      if (args.unitId && duplicate.role !== "reference")
        await addSourceToUnit(ctx, duplicate, args.unitId)
      const unitId = duplicate.role === "reference" ? undefined : (args.unitId ?? duplicate.unitId)
      const job = await ctx.db
        .query("ingestionJobs")
        .withIndex("by_source", (q) => q.eq("sourceId", duplicate._id))
        .first()
      // A newer Blitz may read a file that an older one couldn't, so adding it
      // again reads it again.
      const nowReadable = duplicate.unsupported === true && args.unsupported !== true
      if (
        job
          ? (job.status !== "completed" || nowReadable) &&
            !(job.status === "running" && (job.leaseExpiresAt ?? 0) > Date.now())
          : nowReadable
      ) {
        if (job)
          await ctx.db.patch(job._id, {
            status: "queued",
            error: undefined,
            updatedAt: Date.now(),
          })
        // A file that came with a shared module was never read here, so it has no job yet.
        const ingestionJobId =
          job?._id ??
          (await ctx.db.insert("ingestionJobs", {
            projectId: args.projectId,
            sourceId: duplicate._id,
            status: "queued",
            sourceHash: args.contentHash,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          }))
        await ctx.db.patch(duplicate._id, {
          status: "processing",
          error: undefined,
          // Passages can't be saved for a file still marked unreadable.
          ...(nowReadable ? { unsupported: false } : {}),
        })
        return {
          sourceId: duplicate._id,
          ingestionJobId,
          ingestionStatus: "queued" as const,
          duplicate: false,
          created: false,
          ...(unitId ? { unitId } : {}),
          reference: duplicate.role === "reference",
        }
      }
      return {
        sourceId: duplicate._id,
        ingestionJobId: job?._id,
        unsupported: duplicate.unsupported,
        ...(job?.status ? { ingestionStatus: job.status } : {}),
        ...(job?.leaseExpiresAt !== undefined
          ? { ingestionLeaseExpiresAt: job.leaseExpiresAt }
          : {}),
        duplicate: true,
        created: false,
        ...(unitId ? { unitId } : {}),
        reference: duplicate.role === "reference",
      }
    }
    const sourceId = await ctx.db.insert("sources", {
      projectId: args.projectId,
      ...(args.unitId ? { unitId: args.unitId } : {}),
      ...(args.originalUrl && /^https?:\/\//i.test(args.originalUrl)
        ? { originalUrl: args.originalUrl.slice(0, 2_000) }
        : {}),
      filename: args.filename.trim().slice(0, 255),
      kind: args.kind,
      extractedText: "",
      relativeKey: args.relativeKey,
      mimeType: args.mimeType,
      sizeBytes: args.sizeBytes,
      contentHash: args.contentHash,
      unsupported: args.unsupported,
      status: "processing",
      createdAt: Date.now(),
    })
    const ingestionJobId = await ctx.db.insert("ingestionJobs", {
      projectId: args.projectId,
      sourceId,
      status: "queued",
      sourceHash: args.contentHash,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })
    return {
      sourceId,
      ingestionJobId,
      ingestionStatus: "queued" as const,
      duplicate: false,
      // Only a new record may be taken back; the ones above were in the module already.
      created: true,
      ...(args.unitId ? { unitId: args.unitId } : {}),
    }
  },
})

/** Lists a bounded page of queued or interrupted original ingestions for the local worker. */
export const listPendingOriginalIngestions = query({
  args: {},
  handler: async (ctx) => {
    const queued = await ctx.db
      .query("ingestionJobs")
      .withIndex("by_status_createdAt", (q) => q.eq("status", "queued"))
      .take(20)
    const running = await ctx.db
      .query("ingestionJobs")
      .withIndex("by_status_createdAt", (q) => q.eq("status", "running"))
      .take(20)
    return [
      ...queued,
      ...running.filter((job) => (job.leaseExpiresAt ?? 0) <= Date.now()),
    ]
      .slice(0, 20)
      .map((job) => ({ projectId: job.projectId, sourceId: job.sourceId }))
  },
})

/** Claims one ingestion operation; an expired worker cannot overwrite its replacement. */
export const claimOriginalIngestion = mutation({
  args: { ingestionJobId: v.id("ingestionJobs"), leaseToken: v.string() },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.ingestionJobId)
    if (!job || job.status === "completed" || job.status === "failed")
      return false
    if (job.status === "running" && (job.leaseExpiresAt ?? 0) > Date.now())
      return false
    await ctx.db.patch(job._id, {
      status: "running",
      leaseToken: args.leaseToken,
      leaseExpiresAt: Date.now() + 300_000,
      updatedAt: Date.now(),
    })
    return true
  },
})

/** Returns original source metadata for a project scoped retry route. */
export const getOriginalSource = query({
  args: { projectId: v.id("projects"), sourceId: v.id("sources") },
  handler: async (ctx, args) => {
    const source = await ctx.db.get(args.sourceId)
    if (!source || source.projectId !== args.projectId) return null
    const ingestionJob = await ctx.db
      .query("ingestionJobs")
      .withIndex("by_source", (q) => q.eq("sourceId", source._id))
      .first()
    return {
      relativeKey: source.relativeKey,
      filename: source.filename,
      mimeType: source.mimeType,
      contentHash: source.contentHash,
      status: source.status,
      hasExtractedText: Boolean(source.extractedText.trim()),
      extractedText: source.extractedText,
      kind: source.kind,
      ingestionJobId: ingestionJob?._id,
      ingestionStatus: ingestionJob?.status,
      ingestionLeaseExpiresAt: ingestionJob?.leaseExpiresAt,
    }
  },
})

/** Returns one complete source record for preview, overview, and inspection. */
export const getSource = query({
  args: { projectId: v.id("projects"), sourceId: v.id("sources") },
  handler: async (ctx, args) => {
    const source = await ctx.db.get(args.sourceId)
    if (!source || source.projectId !== args.projectId) return null
    return source
  },
})

/**
 * Marks a very large source as a module-wide reference and takes it out of
 * every unit. The unit is kept even if this empties it, because more files in
 * the same upload may still be on their way; the uploader removes a unit
 * that ends up empty.
 */
export const markReference = mutation({
  args: { sourceId: v.id("sources") },
  handler: async (ctx, { sourceId }) => {
    const source = await ctx.db.get(sourceId)
    if (!source) throw new Error("Source not found")
    await ctx.db.patch(sourceId, { role: "reference", unitId: undefined, unitAddedAt: undefined })
    await deleteSourceLinks(ctx, sourceId)
  },
})

/** Completes or fails deterministic original-file extraction and records bounded text. */
export const completeOriginalIngestion = mutation({
  args: {
    sourceId: v.id("sources"),
    ingestionJobId: v.id("ingestionJobs"),
    leaseToken: v.string(),
    extractedText: v.string(),
    status: v.union(v.literal("completed"), v.literal("failed")),
    unsupported: v.optional(v.boolean()),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const source = await ctx.db.get(args.sourceId)
    const job = await ctx.db.get(args.ingestionJobId)
    if (!source || !job || job.sourceId !== source._id)
      throw new Error("Ingestion job is invalid")
    if (
      job.leaseToken !== args.leaseToken ||
      (job.leaseExpiresAt ?? 0) <= Date.now()
    )
      throw new Error("Ingestion lease expired")
    if (args.status === "completed") {
      if (!args.unsupported && (
        !args.extractedText.trim() ||
        new TextEncoder().encode(args.extractedText).byteLength > 500_000
      )) throw new Error("Extracted source text is empty or exceeds 500 KB")
    }
    await ctx.db.patch(source._id, {
      extractedText: args.extractedText,
      // Teach reads extracted text directly, so a source is usable as soon as
      // extraction finishes; there is no generation step to wait for.
      status: args.status === "completed" ? "ready" : "failed",
      unsupported: args.unsupported ?? false,
      error: args.error ? args.error.slice(0, 500) : undefined,
    })
    await ctx.db.patch(job._id, {
      leaseToken: undefined,
      leaseExpiresAt: undefined,
      status: args.status,
      error: args.error ? args.error.slice(0, 500) : undefined,
      updatedAt: Date.now(),
    })
  },
})

/** Records a source result while bounding generated summaries and safe error details. */
export const updateSource = mutation({
  args: {
    sourceId: v.id("sources"),
    status: sourceStatus,
    summary: v.optional(v.string()),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const source = await ctx.db.get(args.sourceId)
    if (!source) throw new Error("Source not found")
    const summary = args.summary?.trim()
    const error = args.error?.trim()
    if (summary !== undefined && (!summary || summary.length > 1_000))
      throw new Error("Source summary is invalid")
    if (error !== undefined && (!error || error.length > 500))
      throw new Error("Source error is invalid")
    if (args.status === "ready" && !summary)
      throw new Error("Ready sources require a summary")
    if (args.status === "failed" && !error)
      throw new Error("Failed sources require an error")
    const patch: {
      status: typeof args.status
      summary?: string
      error?: string
    } = { status: args.status }
    if (summary !== undefined) patch.summary = summary
    if (error !== undefined) patch.error = error
    await ctx.db.patch(args.sourceId, patch)
    return args.sourceId
  },
})

/** Backward-compatible name used by older generated clients. */
export const updateSourceGenerationResult = updateSource

/** Longest file name accepted when the learner renames a source. */
const MAX_SOURCE_FILENAME = 200

/** Search chunks and outline entries deleted per transaction when a source is removed. */
const SOURCE_PURGE_BATCH = 1_000

/**
 * Where a source sits in its module: one or more units, the module-wide
 * reference books, an exam paper's upload, or no unit yet. For units,
 * `unitId` is the home unit and `unitIds` lists every unit, home first.
 */
export type SourcePlacement =
  | { kind: "unit"; unitId: Id<"units">; unitIds: Id<"units">[] }
  | { kind: "reference" }
  | { kind: "exam" }
  | { kind: "unsorted" }

/** Returns the IDs of sources uploaded as exam papers or their solutions. */
async function examSourceIds(
  ctx: Pick<QueryCtx, "db">,
  projectId: Id<"projects">
): Promise<Set<string>> {
  const papers = await ctx.db
    .query("examPapers")
    .withIndex("by_project_createdAt", (q) => q.eq("projectId", projectId))
    .collect()
  const ids = new Set<string>()
  // Deleted past papers count too, matching the Learn screen.
  for (const paper of papers)
    for (const id of [paper.sourceId, paper.solutionsSourceId]) if (id) ids.add(id)
  return ids
}

/**
 * Lists every source in a module for the Sources manager, oldest first, with
 * its placement so the page can group files by unit, and its preparation
 * state, so status covers every row however many files the module has.
 * Rows carry only what the list draws: no extracted text or summary.
 */
export const listForManager = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    const sources = await ctx.db
      .query("sources")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .collect()
    const examIds = await examSourceIds(ctx, projectId)
    // Units each source is shared with beyond its home unit.
    const shared = new Map<string, Id<"units">[]>()
    for (const link of await ctx.db
      .query("sourceUnitLinks")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .collect())
      shared.set(link.sourceId, [...(shared.get(link.sourceId) ?? []), link.unitId])
    const now = Date.now()
    return Promise.all(
      sources
        .sort((a, b) => a.createdAt - b.createdAt)
        .map(async (source) => {
          const others = (shared.get(source._id) ?? []).filter((id) => id !== source.unitId)
          const placement: SourcePlacement =
            source.role === "reference"
              ? { kind: "reference" }
              : source.unitId
                ? { kind: "unit", unitId: source.unitId, unitIds: [source.unitId, ...others] }
                : examIds.has(source._id)
                  ? { kind: "exam" }
                  : { kind: "unsorted" }
          return {
            _id: source._id,
            filename: source.filename,
            kind: source.kind,
            mimeType: source.mimeType,
            sizeBytes: source.sizeBytes,
            originalUrl: source.originalUrl,
            relativeKey: source.relativeKey,
            createdAt: source.createdAt,
            placement,
            state: await sourceState(ctx, source, now),
          }
        })
    )
  },
})

/** Renames a source as it appears across Blitz; the stored original is not renamed. */
export const rename = mutation({
  args: { sourceId: v.id("sources"), filename: v.string() },
  handler: async (ctx, args) => {
    const source = await ctx.db.get(args.sourceId)
    if (!source) throw new Error("Source not found")
    const filename = args.filename.replace(/\s+/g, " ").trim()
    if (!filename) throw new Error("File name is required")
    await ctx.db.patch(source._id, { filename: filename.slice(0, MAX_SOURCE_FILENAME) })
  },
})

/** Removes one deleted source ID from a list, reporting whether it was present. */
function withoutSource<T>(
  list: T[] | undefined,
  sourceId: Id<"sources">,
  idOf: (entry: T) => Id<"sources">
): { list: T[]; changed: boolean } {
  const kept = (list ?? []).filter((entry) => idOf(entry) !== sourceId)
  return { list: kept, changed: kept.length !== (list?.length ?? 0) }
}

/**
 * Deletes a source and everything prepared from it. Questions and lessons
 * that drew only on this source are archived, so answers and XP stay in the
 * learner's history; ones that also used other sources just lose this one.
 * Search chunks are purged in background batches because a book can have
 * thousands; retrieval checks each chunk's source, so none are cited meanwhile.
 * @returns The stored original's key when no other source uses it, so the
 * caller can delete the file from the project folder.
 * @throws For exam paper uploads, which are deleted with their paper.
 */
export const remove = mutation({
  args: { projectId: v.id("projects"), sourceId: v.id("sources") },
  handler: async (ctx, { projectId, sourceId }) => {
    const source = await ctx.db.get(sourceId)
    if (!source || source.projectId !== projectId) throw new Error("Source not found")
    if ((await examSourceIds(ctx, projectId)).has(sourceId))
      throw new Error("Delete this file by deleting its exam paper in Practice")
    const now = Date.now()

    // Preparation and ingestion state. Deleting jobs makes any worker still
    // holding a lease fail its next write instead of recreating data.
    const deletions: { _id: Id<TableWithSourceRows> }[] = [
      ...(await ctx.db
        .query("ingestionJobs")
        .withIndex("by_source", (q) => q.eq("sourceId", sourceId))
        .collect()),
      ...(await ctx.db
        .query("preparationJobs")
        .withIndex("by_project_source", (q) =>
          q.eq("projectId", projectId).eq("sourceId", sourceId)
        )
        .collect()),
    ]
    for (const row of deletions) await ctx.db.delete(row._id)

    // Study material keeps its history but stops citing the deleted source.
    const items = await ctx.db
      .query("learningItems")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .collect()
    for (const item of items) {
      const ids = withoutSource(item.sourceIds, sourceId, (id) => id)
      const references = withoutSource(item.sourceReferences, sourceId, (ref) => ref.sourceId)
      if (!ids.changed && !references.changed) continue
      const patch: Partial<Doc<"learningItems">> = { sourceIds: ids.list }
      if (item.sourceReferences) patch.sourceReferences = references.list
      if (!ids.list.length && item.origin !== "exam" && !item.archivedAt) patch.archivedAt = now
      await ctx.db.patch(item._id, patch)
    }
    const concepts = await ctx.db
      .query("concepts")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .collect()
    for (const concept of concepts) {
      const ids = withoutSource(concept.sourceIds, sourceId, (id) => id)
      if (ids.changed) await ctx.db.patch(concept._id, { sourceIds: ids.list })
    }

    await deleteSourceLinks(ctx, sourceId)
    await ctx.db.delete(sourceId)
    await ctx.scheduler.runAfter(0, internal.sources.purgeSearchData, { projectId, sourceId })

    if (!source.relativeKey) return { relativeKey: null }
    const sharing = (
      await ctx.db
        .query("sources")
        .withIndex("by_project", (q) => q.eq("projectId", projectId))
        .collect()
    ).some((other) => other.relativeKey === source.relativeKey)
    return { relativeKey: sharing ? null : source.relativeKey }
  },
})

/** Tables cleared by `remove` in its own transaction. */
type TableWithSourceRows = "ingestionJobs" | "preparationJobs"

/**
 * Deletes a removed source's search chunks and outline in bounded batches,
 * rescheduling itself until none are left.
 */
export const purgeSearchData = internalMutation({
  args: { projectId: v.id("projects"), sourceId: v.id("sources") },
  handler: async (ctx, args) => {
    const chunks = await ctx.db
      .query("sourceChunks")
      .withIndex("by_source_ordinal", (q) => q.eq("sourceId", args.sourceId))
      .take(SOURCE_PURGE_BATCH)
    const outlines = await ctx.db
      .query("sourceOutlines")
      .withIndex("by_source_ordinal", (q) => q.eq("sourceId", args.sourceId))
      .take(SOURCE_PURGE_BATCH)
    for (const row of [...chunks, ...outlines]) await ctx.db.delete(row._id)
    if (chunks.length === SOURCE_PURGE_BATCH || outlines.length === SOURCE_PURGE_BATCH)
      await ctx.scheduler.runAfter(0, internal.sources.purgeSearchData, args)
  },
})
