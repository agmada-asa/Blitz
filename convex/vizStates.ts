/**
 * Keeps where the learner has got to in the interactive pages of a chat or lesson, so a page opens as
 * they left it. `lib/viz-pages.ts` says which page a key names and when its saved state still applies.
 */

import { v } from "convex/values"

import type { Doc, Id } from "./_generated/dataModel"
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server"
import { readVizNote, readVizState, VIZ_KEY_MAX_CHARS } from "../lib/viz-pages"

/** Most pages one chat keeps state for; the one used longest ago makes room for another. */
const MAX_PAGES = 100

/** Reads every page state saved for a chat. */
export function chatVizStates(
  ctx: QueryCtx | MutationCtx,
  chatId: Id<"workspaceChats">
): Promise<Doc<"vizStates">[]> {
  return ctx.db
    .query("vizStates")
    .withIndex("by_chat_key", (index) => index.eq("chatId", chatId))
    .take(MAX_PAGES)
}

/** Lists the saved states of a chat's pages. */
export const list = query({
  args: { chatId: v.id("workspaceChats") },
  handler: async (ctx, { chatId }) =>
    (await chatVizStates(ctx, chatId)).map(({ key, version, state, note, updatedAt }) => ({
      key,
      version,
      state,
      note: note ?? null,
      updatedAt,
    })),
})

/**
 * Saves one page's state. Does nothing when the chat was deleted meanwhile, or when a newer version
 * of the page has already been used elsewhere.
 * @returns When it was saved, by the clock messages are dated by, or null when it wasn't.
 * @throws When the state isn't a JSON object or is too long.
 */
export const save = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    key: v.string(),
    version: v.number(),
    /** The page's state as JSON. */
    state: v.string(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, { chatId, key, version, state, note }): Promise<number | null> => {
    if (!key || key.length > VIZ_KEY_MAX_CHARS || !Number.isInteger(version) || version < 1)
      throw new Error("That page can't be saved")
    if (!readVizState(state)) throw new Error("That page's progress can't be saved")
    if (!(await ctx.db.get(chatId))) return null
    const saved = await ctx.db
      .query("vizStates")
      .withIndex("by_chat_key", (index) => index.eq("chatId", chatId).eq("key", key))
      .unique()
    if (saved && saved.version > version) return null
    const fields = { version, state, note: readVizNote(note), updatedAt: Date.now() }
    if (saved) {
      await ctx.db.patch(saved._id, fields)
      return fields.updatedAt
    }
    const others = await chatVizStates(ctx, chatId)
    if (others.length >= MAX_PAGES)
      await ctx.db.delete(others.reduce((a, b) => (b.updatedAt < a.updatedAt ? b : a))._id)
    await ctx.db.insert("vizStates", { chatId, key, ...fields })
    return fields.updatedAt
  },
})
