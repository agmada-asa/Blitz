/** Validates a chat's access level, shared by the schema and the chat agent functions. */

import { v } from "convex/values"

/** One of the levels in `lib/chat-access.ts`. */
export const chatAccessField = v.union(
  v.literal("plan"),
  v.literal("ask"),
  v.literal("edits"),
  v.literal("auto"),
  v.literal("full")
)
