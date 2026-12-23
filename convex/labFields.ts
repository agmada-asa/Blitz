/** Shares lab validators between the schema and `labApps.ts`, so both accept the same shapes. */
import { v } from "convex/values"

/**
 * The picture a lab is shown with (`LabCover` in `lib/labs/cover.ts`).
 * Icon and colour names are checked when they are read from its folder.
 */
export const labCoverFields = v.union(
  v.object({ kind: v.union(v.literal("art"), v.literal("preview")), version: v.string() }),
  v.object({ kind: v.literal("icon"), icon: v.string(), color: v.string(), background: v.string() })
)

/** What the learner attached to their request for a lab: uploads the project owns, and other projects to read. */
export const labAttachedFields = v.object({
  projectIds: v.array(v.id("projects")),
  files: v.array(v.object({ documentId: v.id("chatDocuments"), label: v.string(), mimeType: v.optional(v.string()) })),
})

/** A lab's app in the project's `Labs/` folder, and the work being done on it (`labApps.ts`). */
export const labAppFields = v.object({
  /** Name of its folder. */
  folder: v.string(),
  /** Sums up its code, so a change to it is noticed. */
  code: v.optional(v.string()),
  /** Goes up each time the code changes, so an open page starts the new one. */
  revision: v.number(),
  /** The chat whose agent works on it. */
  chatId: v.optional(v.id("workspaceChats")),
  /**
   * The last work asked for on it from its page or the Labs page. It is being
   * started until it has the reply it is done in, so nobody starts it twice.
   */
  work: v.optional(v.object({ since: v.number(), messageId: v.optional(v.id("workspaceChatMessages")) })),
  /** Why work on it couldn't start. */
  error: v.optional(v.string()),
  /** When the reply failed that the learner has put away the news of. One that fails later is said again. */
  dismissed: v.optional(v.number()),
  /** Its picture on the Labs page; unset when the page should pick an icon. */
  cover: v.optional(labCoverFields),
  /** It came in a `.blitz` file and the learner hasn't agreed to run it yet. */
  untrusted: v.optional(v.boolean()),
})
