/**
 * Owns a module's units: the weeks or lectures that uploads are grouped into,
 * their Teach sessions, and the progress shown on the Learn screen.
 *
 * Teach sessions are workspace chats with `purpose: "teach"`, so streaming,
 * pausing, citations, and provider sessions reuse the chat pipeline. This file
 * only creates them, supplies their unit context, and records outline progress.
 */

import { ConvexError, v } from "convex/values"

import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import { passageScore } from "../lib/citations"
import { cutText } from "../lib/cut-text"
import { iconForText } from "../lib/project-look"
import { teachTurnFocus } from "../lib/teach-focus"
import { searchTerms } from "../lib/search-terms"
import { conceptStrength } from "../lib/drill"
import { MAX_UPDATED_TEACH_SECTIONS } from "../lib/teach-limits"
import {
  replacesCountedReply,
  teachNewSources,
  teachTurnInstruction,
  type TeachCountedMessage,
} from "../lib/teach-updates"
import { PLACEMENT_CHANGED } from "../lib/source-placement"
import {
  parseTeachPlan,
  TEACH_QUICK_REPLIES,
  type TeachOutline,
  type TeachSectionPlan,
} from "../lib/teach"
import { teachOutlineFields, teachSectionPlanFields } from "./teachFields"
import {
  deleteSourceLinks,
  homeJoinedAt,
  MAX_UNITS_PER_SOURCE,
  setSourceUnitIds,
  sourcesInUnit,
  unitIdsForSource,
  unitSources,
} from "./sourceUnits"
import { dropPreparedSection } from "./runtimeThreads"

/** Reference-book passages added to one Teach turn. */
const MAX_REFERENCE_EXCERPTS = 6

/** Characters kept from each reference passage. */
const MAX_REFERENCE_EXCERPT_TEXT = 2_500

/** Longest unit title accepted from the learner or the tutor. */
const MAX_UNIT_TITLE = 160

/** Most source chunks offered to a Teach turn as citable passages. */
const MAX_TEACH_CITATION_CHUNKS = 60

/** Chunks read per source when ranking citation candidates. */
const MAX_CHUNKS_SCANNED_PER_SOURCE = 150

/** Characters of extracted text returned per source for the Teach prompt. */
const MAX_TEACH_SOURCE_TEXT = 400_000

/** Trims a title and rejects empty or oversized values. */
function cleanTitle(title: string): string {
  const value = title.replace(/\s+/g, " ").trim()
  if (!value) throw new Error("Unit title is required")
  return cutText(value, MAX_UNIT_TITLE)
}

/** Loads a unit and confirms it exists. */
async function requireUnit(
  ctx: Pick<QueryCtx, "db">,
  unitId: Id<"units">
): Promise<Doc<"units">> {
  const unit = await ctx.db.get(unitId)
  if (!unit) throw new Error("Unit not found")
  return unit
}

/**
 * Loads a unit and confirms it belongs to the given module, so a source is
 * never filed under another module's unit.
 * @throws When the unit is missing or belongs to another module.
 */
async function requireUnitInProject(
  ctx: Pick<QueryCtx, "db">,
  unitId: Id<"units">,
  projectId: Id<"projects">
): Promise<Doc<"units">> {
  const unit = await requireUnit(ctx, unitId)
  if (unit.projectId !== projectId) throw new Error("Unit belongs to another project")
  return unit
}

/** Returns the most recently used Teach session for a unit, if any. */
export async function latestTeachChat(
  ctx: Pick<QueryCtx, "db">,
  unitId: Id<"units">
): Promise<Doc<"workspaceChats"> | null> {
  return ctx.db
    .query("workspaceChats")
    .withIndex("by_unit_updatedAt", (q) => q.eq("unitId", unitId))
    .order("desc")
    .first()
}

/**
 * Reads the pre-check plan from the session's latest tutor replies, for the
 * moment between the planning reply finishing and its plan being saved. Only
 * a finished reply to `Plan my lesson` counts, never a failed or partial one.
 */
export async function planFromReplies(
  ctx: Pick<QueryCtx, "db">,
  chatId: Id<"workspaceChats">,
  outline: TeachOutline
): Promise<TeachSectionPlan | undefined> {
  const recent = await ctx.db
    .query("workspaceChatMessages")
    .withIndex("by_chat_createdAt", (q) => q.eq("chatId", chatId))
    .order("desc")
    .take(6)
  for (const [index, message] of recent.entries()) {
    const request = recent[index + 1]
    if (
      message.role !== "assistant" ||
      message.status !== "completed" ||
      request?.role !== "user" ||
      request.content.trim() !== TEACH_QUICK_REPLIES.precheckDone
    )
      continue
    const plan = parseTeachPlan(message.content, outline)
    if (plan) return plan
  }
  return undefined
}

/**
 * Summarises a source for lists without its extracted text.
 *
 * @param joinedAt When the source joined the unit being listed (see
 *   `UnitSource.joinedAt`). Its `createdAt` then reports that time, so an
 *   older file moved or shared in today is new to the unit's lesson and its
 *   recent-material count. Omitted outside a unit.
 */
function sourceSummary(source: Doc<"sources">, joinedAt?: number) {
  return {
    id: source._id,
    filename: source.filename,
    kind: source.kind,
    status: source.status,
    unsupported: source.unsupported ?? false,
    error: source.error ?? null,
    hasText: source.extractedText.trim().length > 0,
    createdAt: Math.max(source.createdAt, joinedAt ?? 0),
  }
}

/** Most concept names of each strength passed to the tutor. */
const MAX_KNOWN_CONCEPTS = 25

/**
 * Lists concepts from the module's other units that the learner has answered
 * questions on, split into known well and still shaky, so the tutor can build
 * on them instead of re-teaching them.
 */
async function knownConcepts(
  ctx: QueryCtx,
  projectId: Id<"projects">,
  unitId: Id<"units">
): Promise<{ strong: string[]; shaky: string[] }> {
  const reviews = await ctx.db
    .query("conceptReviews")
    .withIndex("by_project_concept", (q) => q.eq("projectId", projectId))
    .collect()
  const strong: string[] = []
  const shaky: string[] = []
  for (const review of reviews) {
    if (review.attemptCount <= 0) continue
    const concept = await ctx.db.get(review.conceptId)
    if (!concept || concept.unitId === unitId) continue
    const strength = conceptStrength({
      attempts: review.attemptCount,
      correct: review.correctCount,
      consecutiveCorrect: review.consecutiveCorrect,
      ...(review.lastOutcome ? { lastOutcome: review.lastOutcome } : {}),
    })
    if (strength === "strong" && strong.length < MAX_KNOWN_CONCEPTS) strong.push(concept.title)
    else if (strength !== "strong" && shaky.length < MAX_KNOWN_CONCEPTS) shaky.push(concept.title)
  }
  return { strong, shaky }
}

/**
 * Summarises what is waiting for a lesson: files it has not seen, a running or
 * failed update, and sections queued by an earlier one. Null before the lesson
 * has an outline, when a first turn will read every file anyway.
 */
function teachUpdateSummary(
  chat: Doc<"workspaceChats">,
  sources: ReturnType<typeof sourceSummary>[]
) {
  if (!chat.teachOutline) return null
  const run = chat.teachUpdateRun
  return {
    newSources: teachNewSources(chat.teachCoveredSourceIds, chat.createdAt, sources).map(
      (source) => ({ id: source.id, filename: source.filename })
    ),
    run: run
      ? {
          status: run.status,
          startedAt: run.startedAt,
          sourceCount: run.sourceIds.length,
          error: run.error ?? null,
        }
      : null,
    pendingSections: chat.teachPendingSections ?? [],
  }
}

/** Whether the learner has begun a lesson that came in a file, by planning it or being taught any of it. */
export function receivedLessonStarted(chat: Doc<"workspaceChats">): boolean {
  return Boolean(chat.teachSectionPlan || chat.teachTaughtSectionIds?.length || chat.teachSectionIndex)
}

/**
 * Summarises a Teach session's position in its outline.
 * @param sources The unit's sources, when the caller wants its update state.
 */
function teachSummary(
  chat: Doc<"workspaceChats"> | null,
  sources?: ReturnType<typeof sourceSummary>[]
) {
  if (!chat) return null
  const total = chat.teachOutline?.sections.length ?? 0
  const reached = chat.teachSectionIndex ?? (total ? 0 : -1)
  return {
    chatId: chat._id,
    status: chat.status,
    sectionCount: total,
    /** Zero-based section being taught, or -1 before the outline arrives. */
    sectionIndex: reached,
    /** Set once the tutor has sent its end-of-unit recap. */
    completed: total > 0 && reached >= total,
    /** Sections actually taught; a jump can leave earlier ones untaught. */
    taughtSectionIds: chat.teachTaughtSectionIds ?? [],
    /** Sections the pre-check showed the learner already knows. */
    skippedSectionIds: (chat.teachSectionPlan ?? [])
      .filter((entry) => entry.mode === "skip")
      .map((entry) => entry.id),
    /** Section ids in outline order, for drawing one segment per section. */
    sectionIds: chat.teachOutline?.sections.map((section) => section.id) ?? [],
    currentSectionTitle:
      total && reached >= 0 && reached < total
        ? chat.teachOutline!.sections[reached].title
        : null,
    /**
     * For a lesson that came in a `.blitz` file: the sections it arrived with,
     * and whether the learner has moved on from the quick check yet.
     */
    received: chat.teachReceivedSectionIds
      ? {
          sectionIds: chat.teachReceivedSectionIds.filter((id) => id !== "done"),
          started: receivedLessonStarted(chat),
        }
      : null,
    updatedAt: chat.updatedAt,
    /** New files and lesson update state; null when the caller did not ask or there is no outline. */
    update: sources ? teachUpdateSummary(chat, sources) : null,
  }
}

/**
 * Returns how much of a unit has been taught, from 0 to 1, counting sections
 * actually taught so jumping ahead does not inflate it. A finished unit is 1.
 */
function taughtShare(summary: ReturnType<typeof teachSummary>): number {
  if (!summary?.sectionCount) return 0
  if (summary.completed) return 1
  // A section skipped because the learner already knows it counts as covered.
  const covered = new Set([...summary.taughtSectionIds, ...summary.skippedSectionIds])
  return Math.min(1, covered.size / summary.sectionCount)
}

/**
 * Lists a module's units in path order with their sources and Teach progress,
 * plus sources that were imported before units existed. Past papers and their
 * solutions are unit-less module sources too, but they belong to exam prep, so
 * they are left out of the unsorted list.
 */
export const listForProject = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    const units = await ctx.db
      .query("units")
      .withIndex("by_project_order", (q) => q.eq("projectId", projectId))
      .collect()
    const sources = await ctx.db
      .query("sources")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .collect()
    const examSources = new Set<string>()
    const papers = await ctx.db
      .query("examPapers")
      .withIndex("by_project_createdAt", (q) => q.eq("projectId", projectId))
      .collect()
    // Deleted past papers count too: their files stay out of the units after the paper is gone.
    for (const paper of papers)
      for (const id of [paper.sourceId, paper.solutionsSourceId]) if (id) examSources.add(id)
    const byUnit = new Map<string, ReturnType<typeof sourceSummary>[]>()
    const unsorted: Doc<"sources">[] = []
    const references: Doc<"sources">[] = []
    /** Lists a source under one unit, dated from when it joined that unit. */
    const file = (unitId: string, source: Doc<"sources">, joinedAt?: number) =>
      byUnit.set(unitId, [...(byUnit.get(unitId) ?? []), sourceSummary(source, joinedAt)])
    // Sources shared with more units are listed under each of them.
    const sharedIn = new Map<string, Doc<"sourceUnitLinks">[]>()
    const links = await ctx.db
      .query("sourceUnitLinks")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .collect()
    for (const link of links)
      sharedIn.set(link.sourceId, [...(sharedIn.get(link.sourceId) ?? []), link])
    for (const source of sources) {
      if (source.role === "reference") {
        references.push(source)
        continue
      }
      const shared = (sharedIn.get(source._id) ?? []).filter(
        (link) => link.unitId !== source.unitId
      )
      if (source.unitId) file(source.unitId, source, homeJoinedAt(source))
      for (const link of shared) file(link.unitId, source, link.createdAt)
      // Exam papers and their solutions are not taught, so they are not listed here.
      if (!source.unitId && !shared.length && !examSources.has(source._id)) unsorted.push(source)
    }
    const result = await Promise.all(
      units.map(async (unit) => {
        const unitSources = (byUnit.get(unit._id) ?? []).sort(
          (a, b) => a.createdAt - b.createdAt
        )
        return {
          id: unit._id,
          title: unit.title,
          titleSource: unit.titleSource,
          order: unit.order,
          createdAt: unit.createdAt,
          sources: unitSources,
          teach: teachSummary(await latestTeachChat(ctx, unit._id), unitSources),
        }
      })
    )
    return {
      units: result,
      unsortedSources: unsorted
        .sort((a, b) => a.createdAt - b.createdAt)
        .map((source) => sourceSummary(source)),
      /** Whole books and other large sources that back up every unit. */
      referenceSources: references
        .sort((a, b) => a.createdAt - b.createdAt)
        .map((source) => sourceSummary(source)),
    }
  },
})

/** Returns one unit with its sources and Teach progress for the Teach screen. */
export const get = query({
  args: { unitId: v.id("units") },
  handler: async (ctx, { unitId }) => {
    const unit = await ctx.db.get(unitId)
    if (!unit) return null
    const project = await ctx.db.get(unit.projectId)
    if (!project) return null
    const entries = await unitSources(ctx, unitId)
    const chat = await latestTeachChat(ctx, unitId)
    const siblings = await ctx.db
      .query("units")
      .withIndex("by_project_order", (q) => q.eq("projectId", unit.projectId))
      .collect()
    const position = siblings.findIndex((item) => item._id === unitId)
    const summaries = entries
      .map(({ source, joinedAt }) => sourceSummary(source, joinedAt))
      .sort((a, b) => a.createdAt - b.createdAt)
    return {
      id: unit._id,
      projectId: unit.projectId,
      projectTitle: project.title,
      title: unit.title,
      sources: summaries,
      teach: teachSummary(chat, summaries),
      outline: chat?.teachOutline ?? null,
      plan: chat?.teachSectionPlan ?? null,
      nextUnit:
        position >= 0 && position < siblings.length - 1
          ? { id: siblings[position + 1]._id, title: siblings[position + 1].title }
          : null,
    }
  },
})

/** Creates a unit at the end of the module's learning path. */
export const create = mutation({
  args: {
    projectId: v.id("projects"),
    title: v.string(),
    titleSource: v.optional(v.union(v.literal("auto"), v.literal("user"))),
  },
  handler: async (ctx, args) => {
    if (!(await ctx.db.get(args.projectId))) throw new Error("Project not found")
    const last = await ctx.db
      .query("units")
      .withIndex("by_project_order", (q) => q.eq("projectId", args.projectId))
      .order("desc")
      .first()
    const now = Date.now()
    return ctx.db.insert("units", {
      projectId: args.projectId,
      title: cleanTitle(args.title),
      titleSource: args.titleSource ?? "user",
      order: (last?.order ?? 0) + 1,
      createdAt: now,
      updatedAt: now,
    })
  },
})

/** Renames a unit; a learner-chosen title is never replaced by the tutor. */
export const rename = mutation({
  args: { unitId: v.id("units"), title: v.string() },
  handler: async (ctx, args) => {
    await requireUnit(ctx, args.unitId)
    await ctx.db.patch(args.unitId, {
      title: cleanTitle(args.title),
      titleSource: "user",
      updatedAt: Date.now(),
    })
  },
})

/** Moves a unit one place earlier or later in the learning path. */
export const move = mutation({
  args: {
    unitId: v.id("units"),
    direction: v.union(v.literal("earlier"), v.literal("later")),
  },
  handler: async (ctx, args) => {
    const unit = await requireUnit(ctx, args.unitId)
    const siblings = await ctx.db
      .query("units")
      .withIndex("by_project_order", (q) => q.eq("projectId", unit.projectId))
      .collect()
    const index = siblings.findIndex((item) => item._id === unit._id)
    const other = siblings[args.direction === "earlier" ? index - 1 : index + 1]
    if (!other) return
    const now = Date.now()
    await ctx.db.patch(unit._id, { order: other.order, updatedAt: now })
    await ctx.db.patch(other._id, { order: unit.order, updatedAt: now })
  },
})

/**
 * Moves a source into exactly one unit, taking it out of any others it was
 * shared with, or out of every unit when `unitId` is omitted. A reference
 * book moved this way stops being a reference book.
 * @throws When the source or unit is missing, or the unit is in another module.
 */
export const moveSource = mutation({
  args: { sourceId: v.id("sources"), unitId: v.optional(v.id("units")) },
  handler: async (ctx, args) => {
    const source = await ctx.db.get(args.sourceId)
    if (!source) throw new Error("Source not found")
    if (args.unitId) await requireUnitInProject(ctx, args.unitId, source.projectId)
    await setSourceUnitIds(ctx, source, args.unitId ? [args.unitId] : [])
  },
})

/**
 * Where a file sits in its module: in one or more units, among the reference
 * books, or in no unit. `unitIds` is empty unless `place` is `units`.
 */
const placementValidator = v.object({
  place: v.union(v.literal("units"), v.literal("reference"), v.literal("unsorted")),
  unitIds: v.array(v.id("units")),
})

/** Returns where a source sits now, in the shape `setSourcePlacement` compares. */
async function currentPlacement(ctx: Pick<QueryCtx, "db">, source: Doc<"sources">) {
  if (source.role === "reference") return { place: "reference" as const, unitIds: [] }
  const unitIds = await unitIdsForSource(ctx, source)
  return { place: unitIds.length ? ("units" as const) : ("unsorted" as const), unitIds }
}

/**
 * Puts a source exactly where the Sources page's units dialog says: in every
 * listed unit, so one file can back several weeks; among the reference books,
 * which back every unit; or in no unit. Each unit that gains the file sees it
 * as new material, so a lesson already taught there offers an update.
 *
 * `expected` is where the caller saw the file when it opened the dialog. If
 * the file has moved since (another window, a re-upload into another unit),
 * the save is refused with a `ConvexError` whose data is
 * `{ code: PLACEMENT_CHANGED, message, current }`, rather than silently
 * undoing that move; `current` is where the file is now.
 * @throws ConvexError with a message when the file is gone, or is an exam
 *   paper being put anywhere new (taking one out of units is fine), no unit is
 *   listed for `units`, or there are too many units; and when a unit is
 *   missing or belongs to another module.
 */
export const setSourcePlacement = mutation({
  args: {
    sourceId: v.id("sources"),
    placement: placementValidator,
    expected: placementValidator,
  },
  handler: async (ctx, { sourceId, placement, expected }) => {
    const source = await ctx.db.get(sourceId)
    if (!source) throw new ConvexError("This file no longer exists.")
    const current = await currentPlacement(ctx, source)
    const currentIds = new Set<string>(current.unitIds)
    // A past paper or its solutions belongs to exam prep, even if it became
    // one after the dialog opened, so it is never put into a unit here. One
    // that was in a unit before it became a paper can still be taken out.
    const onlyTakenOut =
      placement.place !== "reference" && placement.unitIds.every((id) => currentIds.has(id))
    const papers = await ctx.db
      .query("examPapers")
      .withIndex("by_project_createdAt", (q) => q.eq("projectId", source.projectId))
      .collect()
    if (
      !onlyTakenOut &&
      papers.some((paper) => paper.sourceId === sourceId || paper.solutionsSourceId === sourceId)
    )
      throw new ConvexError("This file is an exam paper. Manage it from its paper in Practice.")
    const expectedIds = new Set<string>(expected.unitIds)
    if (
      current.place !== expected.place ||
      currentIds.size !== expectedIds.size ||
      [...expectedIds].some((id) => !currentIds.has(id))
    )
      // `current` lets the dialog restart from where the file is now, even
      // before its own copy of the list catches up.
      throw new ConvexError({
        code: PLACEMENT_CHANGED,
        message: "This file was moved while you were choosing. Check its units and save again.",
        current,
      })

    if (placement.place === "reference") {
      // Unset rather than null: these are optional fields.
      await ctx.db.patch(source._id, {
        role: "reference",
        unitId: undefined,
        unitAddedAt: undefined,
      })
      await deleteSourceLinks(ctx, source._id)
      return
    }
    const unitIds = placement.place === "units" ? placement.unitIds : []
    if (placement.place === "units" && !unitIds.length)
      throw new ConvexError("Tick at least one unit.")
    if (new Set(unitIds).size > MAX_UNITS_PER_SOURCE)
      throw new ConvexError(`A file can be in at most ${MAX_UNITS_PER_SOURCE} units.`)
    for (const unitId of unitIds) await requireUnitInProject(ctx, unitId, source.projectId)
    await setSourceUnitIds(ctx, source, unitIds)
  },
})

/**
 * Deletes a unit and archives its Teach sessions. No source is ever deleted:
 * without `moveSourcesTo`, a unit that still has sources is refused; with it,
 * the sources, practice questions, and concepts move to that unit, or out of
 * every unit when it is `null`. Learning history (answers, XP) is kept.
 * @throws When the unit has sources and no destination is given, or the
 * destination is the unit itself or belongs to another module.
 */
export const remove = mutation({
  args: {
    unitId: v.id("units"),
    /** Unit that takes over this unit's material, or `null` to leave it unsorted. */
    moveSourcesTo: v.optional(v.union(v.id("units"), v.null())),
  },
  handler: async (ctx, { unitId, moveSourcesTo }) => {
    const unit = await requireUnit(ctx, unitId)
    const sources = await sourcesInUnit(ctx, unitId)
    if (sources.length && moveSourcesTo === undefined)
      throw new Error("Move or delete this unit's sources first")
    if (moveSourcesTo) {
      if (moveSourcesTo === unitId) throw new Error("Choose a different unit for this material")
      const target = await requireUnit(ctx, moveSourcesTo)
      if (target.projectId !== unit.projectId) throw new Error("Unit belongs to another project")
    }
    // Unset rather than null: these fields are optional ids.
    const destination = moveSourcesTo ?? undefined
    const now = Date.now()

    // A source shared with other units stays in them; the destination, if
    // any, takes this unit's place. Only a source left in no unit is unsorted.
    for (const source of sources) {
      const others = (await unitIdsForSource(ctx, source)).filter((id) => id !== unitId)
      await setSourceUnitIds(ctx, source, destination ? [...others, destination] : others)
    }
    // Questions and concepts follow the material so drills and weak-concept
    // links never point at a unit that no longer exists.
    const items = await ctx.db
      .query("learningItems")
      .withIndex("by_unit", (q) => q.eq("unitId", unitId))
      .collect()
    for (const item of items) await ctx.db.patch(item._id, { unitId: destination })
    const concepts = await ctx.db
      .query("concepts")
      .withIndex("by_project", (q) => q.eq("projectId", unit.projectId))
      .collect()
    for (const concept of concepts)
      if (concept.unitId === unitId) await ctx.db.patch(concept._id, { unitId: destination })
    if (destination) await ctx.db.patch(destination, { updatedAt: now })

    // Deleting question runs makes an in-flight run's save fail instead of
    // writing questions for a unit that is gone.
    const runs = await ctx.db
      .query("questionGenerations")
      .withIndex("by_unit_startedAt", (q) => q.eq("unitId", unitId))
      .collect()
    for (const run of runs) await ctx.db.delete(run._id)
    // Refresher decks are written from this unit's lesson, which goes with it.
    const decks = await ctx.db
      .query("refreshDecks")
      .withIndex("by_unit_startedAt", (q) => q.eq("unitId", unitId))
      .collect()
    for (const deck of decks) await ctx.db.delete(deck._id)
    // Labs made from this unit stay with the module, for the destination's material if there is one.
    const labs = await ctx.db
      .query("labs")
      .withIndex("by_project_createdAt", (q) => q.eq("projectId", unit.projectId))
      .collect()
    for (const lab of labs) if (lab.unitId === unitId) await ctx.db.patch(lab._id, { unitId: destination })
    const chats = await ctx.db
      .query("workspaceChats")
      .withIndex("by_unit_updatedAt", (q) => q.eq("unitId", unitId))
      .collect()
    for (const chat of chats) {
      await ctx.db.patch(chat._id, { isArchived: true })
      await dropPreparedSection(ctx, chat._id)
    }
    await ctx.db.delete(unitId)
  },
})

/** How long after creation an add flow may still clean up its own empty unit. */
const EMPTY_UNIT_CLEANUP_MS = 60 * 60 * 1000

/**
 * Deletes a unit an add flow just created when nothing it can use ended up
 * in it, such as when every file failed or turned out to be a reference
 * book. Callers pass only a unit they created themselves; the server still
 * refuses, and returns false, unless the unit was created within the last
 * hour, was never edited or started, and nothing points at it: no source (home or
 * shared), question, concept, question run, Teach session, activity or Find
 * sources request. So it can never remove material or learning history.
 *
 * @returns Whether the unit was deleted.
 */
export const removeIfEmpty = mutation({
  args: { unitId: v.id("units") },
  handler: async (ctx, { unitId }) => {
    const unit = await ctx.db.get(unitId)
    if (!unit || unit.startedAt !== undefined || unit.updatedAt !== unit.createdAt) return false
    if (Date.now() - unit.createdAt > EMPTY_UNIT_CLEANUP_MS) return false
    const sharedLink = await ctx.db
      .query("sourceUnitLinks")
      .withIndex("by_unit", (q) => q.eq("unitId", unitId))
      .first()
    const homeSource = await ctx.db
      .query("sources")
      .withIndex("by_unit", (q) => q.eq("unitId", unitId))
      .first()
    const item = await ctx.db
      .query("learningItems")
      .withIndex("by_unit", (q) => q.eq("unitId", unitId))
      .first()
    const run = await ctx.db
      .query("questionGenerations")
      .withIndex("by_unit_startedAt", (q) => q.eq("unitId", unitId))
      .first()
    const chat = await ctx.db
      .query("workspaceChats")
      .withIndex("by_unit_updatedAt", (q) => q.eq("unitId", unitId))
      .first()
    const activity = await ctx.db
      .query("learningActivity")
      .withIndex("by_unit_kind", (q) => q.eq("unitId", unitId))
      .first()
    if (sharedLink || homeSource || item || run || chat || activity) return false
    // Older concepts or research requests may have been moved to this unit.
    const concepts = await ctx.db
      .query("concepts")
      .withIndex("by_project", (q) => q.eq("projectId", unit.projectId))
      .collect()
    if (concepts.some((concept) => concept.unitId === unitId)) return false
    const proposals = await ctx.db
      .query("researchProposals")
      .withIndex("by_project_createdAt", (q) =>
        q.eq("projectId", unit.projectId)
      )
      .collect()
    if (proposals.some((proposal) => proposal.unitId === unitId)) return false
    await ctx.db.delete(unitId)
    return true
  },
})

/**
 * Returns the unit's Teach session, creating it on first use.
 * @returns The chat ID and whether the session already has messages.
 */
export const startTeach = mutation({
  args: { unitId: v.id("units") },
  handler: async (ctx, { unitId }) => {
    const unit = await requireUnit(ctx, unitId)
    const existing = await latestTeachChat(ctx, unitId)
    if (existing && !existing.isArchived) {
      const message = await ctx.db
        .query("workspaceChatMessages")
        .withIndex("by_chat_createdAt", (q) => q.eq("chatId", existing._id))
        .first()
      return { chatId: existing._id, started: Boolean(message) }
    }
    const now = Date.now()
    const chatId = await ctx.db.insert("workspaceChats", {
      projectId: unit.projectId,
      purpose: "teach",
      unitId,
      title: `Teach: ${unit.title}`,
      isUnread: false,
      isPinned: false,
      agentAccess: "ask",
      agentAutonomy: "approval",
      status: "idle",
      createdAt: now,
      updatedAt: now,
    })
    return { chatId, started: false }
  },
})

/**
 * Archives a unit's current Teach session so the next visit starts over with a
 * fresh outline. Answered questions and their history are kept.
 */
export const restartTeach = mutation({
  args: { unitId: v.id("units") },
  handler: async (ctx, { unitId }) => {
    await requireUnit(ctx, unitId)
    const chats = await ctx.db
      .query("workspaceChats")
      .withIndex("by_unit_updatedAt", (q) => q.eq("unitId", unitId))
      .collect()
    for (const chat of chats) {
      if (chat.status === "running") throw new Error("Wait for the reply to finish")
      // Detach so `latestTeachChat` no longer finds it, keeping it readable in archives.
      await ctx.db.patch(chat._id, { isArchived: true, unitId: undefined })
      await dropPreparedSection(ctx, chat._id)
    }
  },
})

/**
 * Supplies the server with everything a Teach turn needs: the unit, its
 * module, each source's extracted text, and chunk IDs for citations.
 * Server-only: called by the chat route, never by the browser.
 */
export const teachContext = query({
  args: {
    chatId: v.id("workspaceChats"),
    /** The learner's message for this turn, used to pick relevant citable passages. */
    message: v.optional(v.string()),
    /** The section a resumed reply had already opened, which its citations follow. */
    resumedSectionId: v.optional(v.string()),
  },
  handler: async (ctx, { chatId, message, resumedSectionId }) => {
    const chat = await ctx.db.get(chatId)
    if (!chat || chat.purpose !== "teach" || !chat.unitId) return null
    const unit = await ctx.db.get(chat.unitId)
    if (!unit) return null
    const project = await ctx.db.get(unit.projectId)
    if (!project) return null
    const sources = (await sourcesInUnit(ctx, unit._id)).sort(
      (a, b) => a.createdAt - b.createdAt
    )
    // The plan is saved before the planning reply completes. If saving failed,
    // it is read from that reply, so `Next section` never runs without it.
    const plan =
      chat.teachSectionPlan ??
      (chat.teachOutline ? await planFromReplies(ctx, chatId, chat.teachOutline) : undefined)
    // Once the lesson has an outline, Blitz decides what `Next section` teaches.
    const instruction =
      chat.teachOutline
        ? teachTurnInstruction(message ?? "", {
            outline: chat.teachOutline,
            plan: plan ?? null,
            taughtSectionIds: new Set(chat.teachTaughtSectionIds ?? []),
            pending: chat.teachPendingSections ?? [],
            sectionIndex: chat.teachSectionIndex ?? 0,
          })
        : undefined
    const resumed = chat.teachOutline?.sections.find(
      (section) => section.id === resumedSectionId
    )
    const focus = teachTurnFocus(
      message ?? "",
      chat.teachOutline,
      chat.teachSectionIndex,
      resumed?.title ?? instruction?.focus
    )
    // Every chunk is citable when the unit is small; otherwise the passages
    // closest to this turn's focus win, with document order as the tiebreak.
    const candidates: Array<{ id: Id<"sourceChunks">; score: number; order: number }> = []
    for (const [sourceIndex, source] of sources.entries()) {
      // Document order across the unit: source position, then chunk position.
      const orderOf = (ordinal: number) => sourceIndex * 1_000_000 + ordinal
      const chunks = await ctx.db
        .query("sourceChunks")
        .withIndex("by_source_ordinal", (q) => q.eq("sourceId", source._id))
        .take(MAX_CHUNKS_SCANNED_PER_SOURCE)
      for (const chunk of chunks)
        candidates.push({
          id: chunk._id,
          score: focus
            ? passageScore(
                {
                  text: chunk.text,
                  label: chunk.sectionTitle ?? "",
                  startOffset: chunk.startOffset,
                  endOffset: chunk.endOffset,
                },
                focus
              )
            : 0,
          order: orderOf(chunk.ordinal),
        })
      // Long sources: also search the whole source, so passages past the
      // scanned start can be cited when they match this turn's focus.
      if (focus && chunks.length >= MAX_CHUNKS_SCANNED_PER_SOURCE) {
        const terms = searchTerms(focus)
        if (terms) {
          const matches = await ctx.db
            .query("sourceChunks")
            .withSearchIndex("search_text", (q) =>
              q.search("text", terms).eq("projectId", unit.projectId).eq("sourceId", source._id)
            )
            .take(8)
          for (const match of matches)
            if (!candidates.some((candidate) => candidate.id === match._id))
              candidates.push({ id: match._id, score: 100, order: orderOf(match.ordinal) })
        }
      }
    }
    // Reference books for the module are searched for this turn's topic.
    const references = await ctx.db
      .query("sources")
      .withIndex("by_project_role", (q) =>
        q.eq("projectId", unit.projectId).eq("role", "reference")
      )
      .collect()
    // The unit's topic anchors every search so a section title's common words
    // do not pull in unrelated chapters.
    const topic = chat.teachOutline?.title ?? unit.title
    const terms = searchTerms(
      focus
        ? `${topic} ${topic} ${focus}`
        : [topic, ...sources.map((source) => source.extractedText.slice(0, 3_000))].join(" ")
    )
    const referenceExcerpts: Array<{ chunkId: Id<"sourceChunks">; filename: string; text: string }> = []
    if (terms && references.length) {
      const perReference = Math.max(1, Math.floor(MAX_REFERENCE_EXCERPTS / references.length))
      for (const reference of references) {
        const matches = await ctx.db
          .query("sourceChunks")
          .withSearchIndex("search_text", (q) =>
            q.search("text", terms).eq("projectId", unit.projectId).eq("sourceId", reference._id)
          )
          .take(perReference)
        for (const match of matches)
          referenceExcerpts.push({
            chunkId: match._id,
            filename: reference.filename,
            text: cutText(match.text, MAX_REFERENCE_EXCERPT_TEXT),
          })
      }
    }
    const readableSources = sources
      .filter((source) => source.extractedText.trim())
      .map((source) => ({
        id: source._id,
        filename: source.filename,
        ...(source.relativeKey ? { relativeKey: source.relativeKey } : {}),
        text: cutText(source.extractedText, MAX_TEACH_SOURCE_TEXT),
        truncated: source.extractedText.length > MAX_TEACH_SOURCE_TEXT,
      }))
    const chunkIds = [
      ...candidates
        .sort((a, b) => b.score - a.score || a.order - b.order)
        .slice(0, MAX_TEACH_CITATION_CHUNKS - referenceExcerpts.length)
        .sort((a, b) => a.order - b.order)
        .map((candidate) => candidate.id),
      ...referenceExcerpts.map((excerpt) => excerpt.chunkId),
    ]
    return {
      projectId: project._id,
      moduleTitle: project.title,
      unitId: unit._id,
      unitTitle: unit.title,
      unitTitleSource: unit.titleSource,
      outline: chat.teachOutline ?? null,
      sectionIndex: chat.teachSectionIndex ?? null,
      plan: plan ?? null,
      /** False while the plan is only read from the planning reply; the turn then saves it. */
      planSaved: Boolean(chat.teachSectionPlan),
      knownConcepts: await knownConcepts(ctx, unit.projectId, unit._id),
      sources: readableSources,
      /** Replaces the learner's message for the tutor when Blitz decided the next section. */
      turnInstruction: instruction?.message ?? null,
      /** An update this session has not been told about yet; cleared when a turn delivers it. */
      update:
        chat.teachOutline && chat.teachUnsentSummaries?.length
          ? {
              outline: chat.teachOutline,
              ...(chat.teachSectionPlan ? { plan: chat.teachSectionPlan } : {}),
              summaries: chat.teachUnsentSummaries,
              sources: readableSources.filter((source) =>
                chat.teachUnsentSourceIds?.includes(source.id)
              ),
            }
          : null,
      citationChunkIds: chunkIds,
      /**
       * What this turn teaches, for ranking citable passages. A quick reply
       * such as `Next section` says nothing about the passages it needs.
       */
      citationFocus: focus ?? null,
      referenceExcerpts: referenceExcerpts.map(({ filename, text }) => ({ filename, text })),
    }
  },
})

/** Reads the fields `replacesCountedReply` needs from a saved message. */
function countedFields(message: Doc<"workspaceChatMessages">): TeachCountedMessage {
  return {
    id: message._id,
    status: message.status,
    createdAt: message.createdAt,
    content: message.content,
    replacesMessageId: message.replacesMessageId ?? null,
    redoSectionId: message.redoSectionId ?? null,
  }
}

/**
 * Gives a project an icon from a lesson plan's titles when it has none yet and the learner hasn't
 * chosen one: only a project whose name matched no icon, and only the first time one matches.
 * @param projectId The project the lesson belongs to; nothing happens without one.
 * @param unitTitle The unit's title, read along with the plan.
 * @param outline The lesson plan whose title is matched. Section titles are left out: incidental
 *   ones like "Further reading" would pick an icon for the wrong subject, and it would then stay.
 */
async function iconFromPlan(
  ctx: MutationCtx,
  projectId: Id<"projects"> | undefined,
  unitTitle: string | undefined,
  outline: TeachOutline
): Promise<void> {
  const project = projectId ? await ctx.db.get(projectId) : null
  if (!project || project.icon || project.iconChosen) return
  const icon = iconForText([unitTitle, outline.title].filter(Boolean).join("\n"))
  if (icon) await ctx.db.patch(project._id, { icon })
}

/**
 * Records outline progress parsed from a finished Teach reply. The first
 * outline is kept; later outlines are ignored so section ids stay stable, and
 * only a lesson update (`teachUpdates.apply`) may revise it.
 * Progress only moves forward, and an `auto` unit title takes the tutor's
 * topic title. A reply that teaches a section again in place of an earlier
 * reply marks it taught without moving the learner's position.
 */
export const recordTeachProgress = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    /**
     * The finished reply. One that replaces an earlier reply in place counts
     * its section as taught but leaves the learner where they were.
     */
    messageId: v.optional(v.id("workspaceChatMessages")),
    outline: v.optional(teachOutlineFields),
    /** The skip, skim, or teach plan from the reply after the pre-check. */
    plan: v.optional(teachSectionPlanFields),
    /** Section id that the reply taught, or `done` after the recap. */
    sectionId: v.optional(v.string()),
    /** Replacement title for an `auto` unit, derived from the outline. */
    unitTitle: v.optional(v.string()),
    /** Sources the turn that wrote the first outline was given. */
    coveredSourceIds: v.optional(v.array(v.id("sources"))),
  },
  handler: async (ctx, args) => {
    const chat = await ctx.db.get(args.chatId)
    if (!chat || chat.purpose !== "teach" || !chat.unitId)
      throw new Error("Teach session not found")
    const outline = chat.teachOutline ?? args.outline
    if (!outline) return
    if (outline.sections.length > MAX_UPDATED_TEACH_SECTIONS || !outline.sections.length)
      throw new Error("Outline is invalid")
    // The index is the section being taught now (a jump moves it anywhere);
    // `taught` records which sections were actually taught.
    let index = chat.teachSectionIndex ?? 0
    const taught = new Set(chat.teachTaughtSectionIds ?? [])
    let newlyTaught: string | undefined
    const reply = args.messageId ? await ctx.db.get(args.messageId) : null
    const ownReply = reply?.chatId === chat._id ? reply : null
    // A reply is in place only while the earlier reply it replaces is still
    // in the lesson and its slot has already moved the learner (see
    // `replacesCountedReply`). A rewound redo's original is gone, and a slot
    // whose replies all stopped never moved the learner, so a redo of either
    // counts as an ordinary reply.
    const original = ownReply?.replacesMessageId
      ? await ctx.db.get(ownReply.replacesMessageId)
      : null
    let inPlace = false
    if (ownReply && original?.chatId === chat._id) {
      const slotReplies = await ctx.db
        .query("workspaceChatMessages")
        .withIndex("by_chat_createdAt", (q) =>
          q
            .eq("chatId", chat._id)
            .gte("createdAt", original.createdAt)
            .lt("createdAt", ownReply.createdAt)
        )
        .collect()
      inPlace = replacesCountedReply(
        countedFields(ownReply),
        slotReplies.map(countedFields)
      )
    }
    // A redo asked for one section; a reply that taught another instead is
    // not counted, so it can't move the learner or mark the wrong section.
    const sectionId =
      ownReply?.redoSectionId && args.sectionId !== ownReply.redoSectionId
        ? undefined
        : args.sectionId
    if (sectionId === "done") {
      if (!inPlace) index = outline.sections.length
    } else if (sectionId) {
      const found = outline.sections.findIndex((section) => section.id === sectionId)
      if (found >= 0) {
        if (!inPlace) index = found
        if (!taught.has(sectionId)) newlyTaught = sectionId
        taught.add(sectionId)
      }
    }
    // Only the first plan counts, and only when it covers this outline.
    const plan =
      chat.teachSectionPlan ??
      (args.plan &&
      args.plan.length === outline.sections.length &&
      args.plan.every((entry, position) => entry.id === outline.sections[position].id)
        ? args.plan
        : undefined)
    await ctx.db.patch(chat._id, {
      teachOutline: outline,
      teachSectionIndex: index,
      teachTaughtSectionIds: [...taught],
      ...(plan ? { teachSectionPlan: plan } : {}),
      // The first outline fixes what the lesson has seen; later files are new to it.
      ...(!chat.teachOutline && args.coveredSourceIds
        ? { teachCoveredSourceIds: args.coveredSourceIds }
        : {}),
      // Teaching a queued section takes it off the queue.
      ...(sectionId && chat.teachPendingSections?.some((entry) => entry.id === sectionId)
        ? {
            teachPendingSections: chat.teachPendingSections.filter(
              (entry) => entry.id !== sectionId
            ),
          }
        : {}),
    })
    const startedUnit = await ctx.db.get(chat.unitId)
    if (startedUnit && !startedUnit.startedAt)
      await ctx.db.patch(startedUnit._id, { startedAt: Date.now() })
    // A project whose name matched no icon takes one from its first lesson plan, which the
    // model wrote from the material, so a course code like "COMP24112" still gets a picture.
    if (!chat.teachOutline) await iconFromPlan(ctx, chat.projectId, startedUnit?.title, outline)
    // Milestones feed XP and streaks. Only sections actually taught count,
    // each once per unit, even if the unit is restarted.
    const now = Date.now()
    const logged = await ctx.db
      .query("learningActivity")
      .withIndex("by_unit_kind", (q) => q.eq("unitId", chat.unitId!))
      .collect()
    if (
      newlyTaught &&
      !logged.some((entry) => entry.kind === "section" && entry.sectionId === newlyTaught)
    )
      await ctx.db.insert("learningActivity", {
        kind: "section",
        projectId: chat.projectId!,
        unitId: chat.unitId,
        sectionId: newlyTaught,
        occurredAt: now,
      })
    if (index >= outline.sections.length && !logged.some((entry) => entry.kind === "unit"))
      await ctx.db.insert("learningActivity", {
        kind: "unit",
        projectId: chat.projectId!,
        unitId: chat.unitId,
        occurredAt: now,
      })
    const unit = await ctx.db.get(chat.unitId)
    if (unit && unit.titleSource === "auto" && args.unitTitle && !chat.teachOutline)
      await ctx.db.patch(unit._id, {
        title: cleanTitle(args.unitTitle),
        updatedAt: Date.now(),
      })
  },
})

/**
 * Summarises every module for the Library: how many units are fully taught,
 * which unit comes next, and when the learner last studied it. Reads unit and
 * Teach session records, never whole source lists, so it stays cheap. A module
 * with no units gets an entry only when it has taught material outside a unit,
 * found by reading its sources until the first one that is not an exam paper
 * or a reference book (usually the first). Also counts each module's concepts
 * due for review at `now`, using the same rule as the Today panel.
 * @param now Client clock rounded to the minute, so due counts roll over as time passes.
 *   Callers without a client clock (server and CLI reads) omit it and get the server time.
 */
export const libraryProgress = query({
  args: { now: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const now = args.now ?? Date.now()
    const units = await ctx.db.query("units").collect()
    const byProject = new Map<
      string,
      {
        unitCount: number
        taughtCount: number
        nextUnitTitle: string | null
        lastStudiedAt: number
        /** True when a module without units already has sources to group. */
        hasUnsortedSources: boolean
        /** Share of each unit's sections taught (0 to 1), in path order. */
        unitProgress: number[]
        /** Concepts taught in a unit that are due for review at `now`. */
        dueCount: number
      }
    >()
    const ordered = [...units].sort((a, b) => a.order - b.order)
    for (const unit of ordered) {
      const key = String(unit.projectId)
      const entry = byProject.get(key) ?? {
        unitCount: 0,
        taughtCount: 0,
        nextUnitTitle: null,
        lastStudiedAt: 0,
        hasUnsortedSources: false,
        unitProgress: [],
        dueCount: 0,
      }
      entry.unitCount += 1
      const chat = await latestTeachChat(ctx, unit._id)
      const summary = teachSummary(chat)
      entry.unitProgress.push(taughtShare(summary))
      if (summary?.completed) entry.taughtCount += 1
      else if (!entry.nextUnitTitle) entry.nextUnitTitle = unit.title
      entry.lastStudiedAt = Math.max(
        entry.lastStudiedAt,
        // Adding a shared lesson isn't studying it.
        chat && (!chat.teachReceivedSectionIds || receivedLessonStarted(chat)) ? chat.updatedAt : 0,
        unit.startedAt ?? 0
      )
      byProject.set(key, entry)
    }
    const projects = await ctx.db.query("projects").collect()
    // Only modules with units can have due concepts, so only their entries are counted.
    // Each module reads its own due index range, never every review in the database.
    for (const project of projects) {
      const entry = byProject.get(String(project._id))
      if (!entry) continue
      for await (const review of ctx.db
        .query("conceptReviews")
        .withIndex("by_project_dueAt", (q) =>
          q.eq("projectId", project._id).lte("dueAt", now)
        )) {
        if (review.attemptCount <= 0) continue
        const concept = await ctx.db.get(review.conceptId)
        if (concept?.unitId) entry.dueCount += 1
      }
    }
    for (const project of projects) {
      if (byProject.has(String(project._id))) continue
      const examSources = new Set<string>()
      for (const paper of await ctx.db
        .query("examPapers")
        .withIndex("by_project_createdAt", (q) => q.eq("projectId", project._id))
        .collect())
        for (const id of [paper.sourceId, paper.solutionsSourceId]) if (id) examSources.add(id)
      for await (const source of ctx.db
        .query("sources")
        .withIndex("by_project", (q) => q.eq("projectId", project._id))) {
        if (source.role === "reference" || examSources.has(source._id)) continue
        byProject.set(String(project._id), {
          unitCount: 0,
          taughtCount: 0,
          nextUnitTitle: null,
          lastStudiedAt: 0,
          hasUnsortedSources: true,
          unitProgress: [],
          dueCount: 0,
        })
        break
      }
    }
    return Object.fromEntries(byProject)
  },
})
