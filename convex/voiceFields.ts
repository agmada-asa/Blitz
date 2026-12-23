/** Accepts a saved voice, in the audio settings and the functions that change them. */

import { v } from "convex/values"

/** One of the voices in `lib/voices.ts`. */
export const spokenVoice = v.union(
  v.literal("af_heart"),
  v.literal("af_bella"),
  v.literal("af_nicole"),
  v.literal("am_fenrir"),
  v.literal("am_puck"),
  v.literal("young"),
  v.literal("american")
)
