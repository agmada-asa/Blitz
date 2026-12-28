/**
 * Bounds what a chat's agent is told again when its session can't be resumed.
 * The database picks the context (`convex/chatTurns.ts`) and the server builds
 * the prompt from it (`lib/server/workspace-chat.ts`), so both read it here.
 */

/**
 * Most earlier files, links, projects and cards sent again. A message can carry
 * a whole exam as one screenshot a question, so this holds one of those. The
 * text and image size limits still apply to them all together.
 */
export const MAX_REPLAY_ATTACHMENTS = 32
