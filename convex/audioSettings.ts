/** Reads and saves the voices chosen for podcast hosts and the narrator. */

import {
  resolveAudioVoices,
  validateVoiceIds,
  type AudioVoices,
} from "../lib/voices"
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server"
import { spokenVoice } from "./voiceFields"
import { v } from "convex/values"

/** Identifies the single application-wide audio settings record. */
const GLOBAL_AUDIO_SCOPE = "global"

/** Loads the saved record, or null before anything is chosen. */
function loadSettings(ctx: QueryCtx) {
  return ctx.db
    .query("audioVoiceSettings")
    .withIndex("by_scope", (index) => index.eq("scope", GLOBAL_AUDIO_SCOPE))
    .unique()
}

/** Stores both choices together, creating the record the first time. */
async function storeVoices(ctx: MutationCtx, voices: AudioVoices): Promise<AudioVoices> {
  const existing = await loadSettings(ctx)
  const fields = { ...voices, updatedAt: Date.now() }
  if (existing) await ctx.db.patch(existing._id, fields)
  else await ctx.db.insert("audioVoiceSettings", { scope: GLOBAL_AUDIO_SCOPE, ...fields })
  return voices
}

/** Returns the voices in use, with defaults for any that were never chosen. */
export const get = query({
  args: {},
  handler: async (ctx): Promise<AudioVoices> => resolveAudioVoices(await loadSettings(ctx)),
})

/**
 * Saves one or two podcast hosts in order. The narrator stays as it was, so
 * changing a host never changes the voice that reads lessons.
 */
export const save = mutation({
  args: { voiceIds: v.array(spokenVoice) },
  handler: async (ctx, args): Promise<AudioVoices> => {
    const voiceIds = validateVoiceIds(args.voiceIds)
    const { narratorVoiceId } = resolveAudioVoices(await loadSettings(ctx))
    return storeVoices(ctx, { voiceIds, narratorVoiceId })
  },
})

/** Saves the voice that reads audiobooks, lessons and replies, leaving the hosts as they are. */
export const saveNarrator = mutation({
  args: { voiceId: spokenVoice },
  handler: async (ctx, args): Promise<AudioVoices> => {
    const { voiceIds } = resolveAudioVoices(await loadSettings(ctx))
    return storeVoices(ctx, { voiceIds, narratorVoiceId: args.voiceId })
  },
})
