/**
 * Which units a source belongs to. A source has one home unit in
 * `sources.unitId` and can also be shared with more units through
 * `sourceUnitLinks`. Everything that reads or changes a source's units goes
 * through these helpers, so Teach, practice, exams and the Sources page all
 * agree on what a unit contains.
 */

import { ConvexError } from "convex/values"

import type { MutationCtx, QueryCtx } from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"

/** Most units one source can belong to, so its links stay cheap to read. */
export const MAX_UNITS_PER_SOURCE = 100

/**
 * Returns when each shared source joined a unit, by source id. A source whose
 * home is the unit has no entry; its own `createdAt` is when it arrived.
 * Lesson updates use this, because an old file shared into a unit today is
 * new to that unit's lesson.
 */
export async function unitJoinTimes(
  ctx: Pick<QueryCtx, "db">,
  unitId: Id<"units">
): Promise<Map<Id<"sources">, number>> {
  const links = await ctx.db
    .query("sourceUnitLinks")
    .withIndex("by_unit", (q) => q.eq("unitId", unitId))
    .collect()
  return new Map(links.map((link) => [link.sourceId, link.createdAt]))
}

/**
 * Returns every source a unit teaches: those whose home is the unit, then
 * those shared into it, each once.
 */
export async function sourcesInUnit(
  ctx: Pick<QueryCtx, "db">,
  unitId: Id<"units">
): Promise<Doc<"sources">[]> {
  const own = await ctx.db
    .query("sources")
    .withIndex("by_unit", (q) => q.eq("unitId", unitId))
    .collect()
  const links = await ctx.db
    .query("sourceUnitLinks")
    .withIndex("by_unit", (q) => q.eq("unitId", unitId))
    .collect()
  const seen = new Set<string>(own.map((source) => source._id))
  const shared: Doc<"sources">[] = []
  for (const link of links) {
    if (seen.has(link.sourceId)) continue
    const source = await ctx.db.get(link.sourceId)
    // A reference book is module-wide, so a stale link never pulls it into a unit.
    if (!source || source.role === "reference") continue
    seen.add(source._id)
    shared.push(source)
  }
  return [...own, ...shared]
}

/**
 * Returns the units a source is shared with beyond its home unit, oldest
 * link first.
 */
export async function sharedUnitIds(
  ctx: Pick<QueryCtx, "db">,
  sourceId: Id<"sources">
): Promise<Id<"units">[]> {
  const links = await ctx.db
    .query("sourceUnitLinks")
    .withIndex("by_source", (q) => q.eq("sourceId", sourceId))
    .collect()
  return links.sort((a, b) => a.createdAt - b.createdAt).map((link) => link.unitId)
}

/**
 * Lists every unit a source belongs to, home unit first. Empty for reference
 * books and sources outside every unit.
 */
export async function unitIdsForSource(
  ctx: Pick<QueryCtx, "db">,
  source: Doc<"sources">
): Promise<Id<"units">[]> {
  if (source.role === "reference") return []
  const shared = await sharedUnitIds(ctx, source._id)
  return source.unitId
    ? [source.unitId, ...shared.filter((id) => id !== source.unitId)]
    : shared
}

/**
 * Puts a source in exactly the given units and takes it out of every other
 * one. The home unit is kept when it is still chosen, so existing ordering
 * and history stay with it; otherwise the first chosen unit becomes home.
 * An empty list leaves the source outside every unit. Either way the source
 * stops being a reference book. Callers check that the units belong to the
 * source's module.
 *
 * @throws ConvexError when more than `MAX_UNITS_PER_SOURCE` distinct units are given.
 */
export async function setSourceUnitIds(
  ctx: Pick<MutationCtx, "db">,
  source: Doc<"sources">,
  unitIds: Id<"units">[]
): Promise<void> {
  const wanted = [...new Set(unitIds)]
  if (wanted.length > MAX_UNITS_PER_SOURCE)
    throw new ConvexError(`A file can be in at most ${MAX_UNITS_PER_SOURCE} units.`)
  const home =
    source.unitId && wanted.includes(source.unitId) ? source.unitId : wanted[0]
  // Unset rather than null: `unitId` and `role` are optional fields.
  await ctx.db.patch(source._id, { unitId: home, role: undefined })

  const extra = new Set<string>(wanted.filter((id) => id !== home))
  const links = await ctx.db
    .query("sourceUnitLinks")
    .withIndex("by_source", (q) => q.eq("sourceId", source._id))
    .collect()
  // Keep links that are still wanted, drop the rest, then add what is missing.
  for (const link of links) {
    if (extra.has(link.unitId)) extra.delete(link.unitId)
    else await ctx.db.delete(link._id)
  }
  const now = Date.now()
  for (const unitId of extra)
    await ctx.db.insert("sourceUnitLinks", {
      projectId: source.projectId,
      sourceId: source._id,
      unitId: unitId as Id<"units">,
      createdAt: now,
    })
}

/**
 * Shares a source with one more unit without moving it from its current
 * ones. A source outside every unit is simply filed there.
 */
export async function addSourceToUnit(
  ctx: Pick<MutationCtx, "db">,
  source: Doc<"sources">,
  unitId: Id<"units">
): Promise<void> {
  const current = await unitIdsForSource(ctx, source)
  if (current.includes(unitId)) return
  await setSourceUnitIds(ctx, source, [...current, unitId])
}

/** Deletes every link that shares a source with other units. */
export async function deleteSourceLinks(
  ctx: Pick<MutationCtx, "db">,
  sourceId: Id<"sources">
): Promise<void> {
  const links = await ctx.db
    .query("sourceUnitLinks")
    .withIndex("by_source", (q) => q.eq("sourceId", sourceId))
    .collect()
  for (const link of links) await ctx.db.delete(link._id)
}
