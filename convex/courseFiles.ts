/**
 * Lists a module's files and reads their text, for the copies a chat's agent
 * opens and searches itself (`lib/server/chat-turn/course-files.ts`).
 */

import { v } from "convex/values"

import { query } from "./_generated/server"
import type { Doc } from "./_generated/dataModel"
import { examSourceIds } from "./sources"
import { citationKey } from "../lib/citable-text"

/** Most files read by one call. */
const FILES_PER_PAGE = 100

/** Most sections of a book read by one call. */
const SECTIONS_PER_PAGE = 1_000

/** Stops a page well short of the 16 MB one call may read. */
const MAX_PAGE_BYTES = 8_000_000

/** Where the learner finds a file: a unit's title, or what it is instead. */
function fileGroup(
  source: Doc<"sources">,
  units: ReadonlyMap<string, Doc<"units">>,
  exams: ReadonlySet<string>
): { order: number; title: string } {
  if (source.role === "reference") return { order: 1e9, title: "Books for the whole module" }
  const unit = source.unitId ? units.get(source.unitId) : undefined
  if (unit) return { order: unit.order, title: unit.title }
  return exams.has(source._id)
    ? { order: 2e9, title: "Exam papers" }
    : { order: 3e9, title: "Not in a unit" }
}

/**
 * Lists a module's files a page at a time, with the key its passages are cited
 * by. Null when the module is gone.
 */
export const list = query({
  args: { projectId: v.id("projects"), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { projectId, cursor }) => {
    const project = await ctx.db.get(projectId)
    if (!project) return null
    const units = await ctx.db
      .query("units")
      .withIndex("by_project_order", (q) => q.eq("projectId", projectId))
      .collect()
    const byId = new Map<string, Doc<"units">>(units.map((unit) => [unit._id, unit]))
    const exams = await examSourceIds(ctx, projectId)
    const page = await ctx.db
      .query("sources")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .paginate({ numItems: FILES_PER_PAGE, cursor, maximumBytesRead: MAX_PAGE_BYTES })
    return {
      title: project.title,
      files: page.page.map((source) => ({
        sourceId: source._id,
        filename: source.filename,
        group: fileGroup(source, byId, exams),
        relativeKey: source.relativeKey ?? null,
        /** Null when no text could be read from the file. */
        key: source.extractedText.trim()
          ? citationKey(source._id, source.extractedText)
          : null,
      })),
      cursor: page.isDone ? null : page.continueCursor,
    }
  },
})

/**
 * Reads one file's text: the text kept in one piece, then the sections of a
 * book that lie past it, a page at a time. Null when the file is gone.
 */
export const text = query({
  args: { sourceId: v.id("sources"), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { sourceId, cursor }) => {
    const source = await ctx.db.get(sourceId)
    if (!source) return null
    const kept = source.extractedText
    /** This file's sections, in order. */
    const sections = () =>
      ctx.db.query("sourceChunks").withIndex("by_source_ordinal", (q) => q.eq("sourceId", sourceId))
    const last = await sections().order("desc").first()
    const page =
      last && last.endOffset > kept.length
        ? await sections().paginate({
            numItems: SECTIONS_PER_PAGE,
            cursor,
            maximumBytesRead: MAX_PAGE_BYTES,
          })
        : null
    return {
      key: citationKey(source._id, kept),
      text: cursor === null ? kept : "",
      sections: (page?.page ?? [])
        .filter((chunk) => chunk.endOffset > kept.length)
        .map(({ ordinal, text, startOffset, references }) => ({
          ordinal,
          text,
          startOffset,
          references,
        })),
      cursor: page && !page.isDone ? page.continueCursor : null,
    }
  },
})
