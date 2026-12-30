/**
 * Makes citations clickable when a chat's agent found the passage itself, in a
 * file it opened or earlier in the conversation, rather than among the
 * passages its message brought.
 */

import type { ConvexHttpClient } from "convex/browser"

import { api } from "../../../convex/_generated/api.js"
import type { Id } from "../../../convex/_generated/dataModel.js"
import { citedIds, readPassageId } from "../../citable-text.ts"

/** Most citations `chatCitations.addCited` looks for in one call. */
const CITATIONS_PER_CALL = 8

/** Most citations one reply can add, far past what a reply holds. */
const MAX_FOUND_CITATIONS = 200

/**
 * Watches a reply for citations its manifest doesn't list, and adds each to it.
 *
 * @param reply - The reply being written.
 * @returns `expect`, told what the manifest lists and which file each citation
 *   key belongs to, and `check`, which reads the reply so far and never fails.
 *   Nothing is looked for before `expect`.
 */
export function createFoundCitations(
  client: ConvexHttpClient,
  reply: { chatId: Id<"workspaceChats">; messageId: Id<"workspaceChatMessages"> }
) {
  /** IDs that are listed, or were looked for. */
  const seen = new Set<string>()
  let sources: ReadonlyMap<string, Id<"sources">> | undefined
  let looked = 0
  return {
    expect(listed: Iterable<string>, files: ReadonlyMap<string, Id<"sources">>): void {
      for (const id of listed) seen.add(id)
      sources = files
    },
    async check(text: string): Promise<void> {
      if (!sources) return
      const missing = [...citedIds(text)]
        .filter((id) => !seen.has(id))
        .slice(0, MAX_FOUND_CITATIONS - looked)
      for (const id of missing) seen.add(id)
      looked += missing.length
      for (let start = 0; start < missing.length; start += CITATIONS_PER_CALL) {
        const ids = missing.slice(start, start + CITATIONS_PER_CALL)
        try {
          await client.mutation(api.chatCitations.addCited, {
            ...reply,
            cited: ids.map((id) => {
              const sourceId = sources!.get(readPassageId(id)?.key ?? "")
              return { id, ...(sourceId ? { sourceId } : {}) }
            }),
          })
        } catch (error) {
          // Looked for again with the next piece of the reply.
          for (const id of ids) seen.delete(id)
          looked -= ids.length
          console.warn("A reply's citations could not be found", error)
        }
      }
    },
  }
}
