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

/** A source a unit teaches, with when it joined that unit. */
export type UnitSource = {
  source: Doc<"sources">
  /**
   * When the file became part of the unit: its upload, or later when it was
   * moved or shared in. Lesson updates and recent material treat a file as
   * new to the unit from this time, so an old file shared in today counts.
   */
  joinedAt: number
}

/** Returns when a source joined its home unit. */
export function homeJoinedAt(source: Doc<"sources">): number {
  return Math.max(source.createdAt, source.unitAddedAt ?? 0)
}

/**
 * Returns every source each listed unit teaches, reading each source once
 * even when it is shared across several of them. Home sources come first in
 * index order, then shared ones; reference books are skipped, so a stale link
 * never pulls one into a unit.
 *
 * @returns One entry per unit id, in the order given.
 */
export async function unitSourceEntries(
  ctx: Pick<QueryCtx, "db">,
  unitIds: Id<"units">[]
): Promise<Map<Id<"units">, UnitSource[]>> {
  const byUnit = new Map<Id<"units">, UnitSource[]>()
  const loaded = new Map<string, Doc<"sources"> | null>()
  // Home sources arrive with their documents, so they are never read twice.
  for (const unitId of unitIds) {
    const own = await ctx.db
      .query("sources")
      .withIndex("by_unit", (q) => q.eq("unitId", unitId))
      .collect()
    for (const source of own) loaded.set(source._id, source)
    byUnit.set(
      unitId,
      own.map((source) => ({ source, joinedAt: homeJoinedAt(source) }))
    )
  }
  for (const unitId of unitIds) {
    const entries = byUnit.get(unitId) ?? []
    const seen = new Set<string>(entries.map((entry) => entry.source._id))
    const links = await ctx.db
      .query("sourceUnitLinks")
      .withIndex("by_unit", (q) => q.eq("unitId", unitId))
      .collect()
    for (const link of links) {
      if (seen.has(link.sourceId)) continue
      if (!loaded.has(link.sourceId))
        loaded.set(link.sourceId, await ctx.db.get(link.sourceId))
      const source = loaded.get(link.sourceId)
      if (!source || source.role === "reference") continue
      seen.add(source._id)
      entries.push({ source, joinedAt: Math.max(source.createdAt, link.createdAt) })
    }
  }
  return byUnit
}

/**
 * Returns every source a unit teaches, with when each joined it: those whose
 * home is the unit, then those shared into it, each once.
 */
export async function unitSources(
  ctx: Pick<QueryCtx, "db">,
  unitId: Id<"units">
): Promise<UnitSource[]> {
  return (await unitSourceEntries(ctx, [unitId])).get(unitId) ?? []
}

/**
 * Returns every source a unit teaches: those whose home is the unit, then
 * those shared into it, each once.
 */
export async function sourcesInUnit(
  ctx: Pick<QueryCtx, "db">,
  unitId: Id<"units">
): Promise<Doc<"sources">[]> {
  return (await unitSources(ctx, unitId)).map((entry) => entry.source)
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
  const links = await ctx.db
    .query("sourceUnitLinks")
    .withIndex("by_source", (q) => q.eq("sourceId", source._id))
    .collect()
  const now = Date.now()
  // A new home keeps the time the file joined it: a promoted shared unit
  // keeps its link's time, and a unit the file was not in starts now.
  const unitAddedAt =
    home === undefined
      ? undefined
      : home === source.unitId
        ? source.unitAddedAt
        : (links.find((link) => link.unitId === home)?.createdAt ?? now)
  // Unset rather than null: `unitId`, `unitAddedAt` and `role` are optional fields.
  await ctx.db.patch(source._id, { unitId: home, unitAddedAt, role: undefined })

  const extra = new Set<string>(wanted.filter((id) => id !== home))
  // Keep links that are still wanted, drop the rest, then add what is missing.
  for (const link of links) {
    if (extra.has(link.unitId)) extra.delete(link.unitId)
    else await ctx.db.delete(link._id)
  }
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
