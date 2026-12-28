/**
 * Validator for what an @ mention in a chat message points at, shared by the
 * schema and the mutation that saves a message. It mirrors `ChatMention` in
 * `lib/chat-mentions.ts`; the name and project are the attachment's own.
 */

import { v } from "convex/values"

/** The kind and ID of something mentioned. The ID may outlive what it names. */
export const mentionFields = v.object({
  type: v.union(
    v.literal("lesson"),
    v.literal("file"),
    v.literal("lab"),
    v.literal("recording"),
    v.literal("chat"),
    v.literal("project")
  ),
  id: v.string(),
})
