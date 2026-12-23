/**
 * Names the folder a new chat's agent works in before the chat exists.
 *
 * A chat's folder is normally named after the chat, which is only saved with
 * its first message. The agent opens earlier, as the learner starts typing or
 * presses Talk, so the browser names the folder itself and sends the name again
 * with the first message, which saves it on the chat. Shared by the browser,
 * the routes and Convex.
 */

/** The only shape accepted: it becomes a folder name, so nothing else may pass. */
const CHAT_FOLDER =
  /^chat-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** Returns a new, unused folder name for a chat that has no messages yet. */
export function newChatFolderId(): string {
  return `chat-${crypto.randomUUID()}`
}

/** Whether a value is a folder name `newChatFolderId` could have made. */
export function isChatFolderId(value: unknown): value is string {
  return typeof value === "string" && CHAT_FOLDER.test(value)
}
