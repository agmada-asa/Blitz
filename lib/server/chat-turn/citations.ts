/** Finds the passages a workspace chat reply may cite and saves them beside it. */

import type { ConvexHttpClient } from "convex/browser"

import { api } from "../../../convex/_generated/api.js"
import type { Id } from "../../../convex/_generated/dataModel.js"
import { citationPrompt } from "../../citations.ts"
import type { TeachContext } from "./teach.ts"

/** Most projects one reply's citations are searched in. */
const MAX_CITED_PROJECTS = 3

/** Most passages saved for one reply. */
const MAX_CITED_CHUNKS = 60

/**
 * Prepares a reply's citations. A Teach turn cites its lesson's own passages;
 * another turn searches the projects the chat draws on.
 *
 * @param options.projectIds - Projects the chat draws on, most relevant first; blanks are skipped.
 * @param options.searches - What to search those projects for.
 * @returns The part of the prompt that lists what the reply can cite.
 */
export async function turnCitations(
  client: ConvexHttpClient,
  options: {
    reply: { chatId: Id<"workspaceChats">; messageId: Id<"workspaceChatMessages"> }
    teach: TeachContext | null
    projectIds: readonly (Id<"projects"> | undefined)[]
    searches: readonly string[]
    /** Passages already found in what the message mentions, which come first. */
    chunkIds?: readonly Id<"sourceChunks">[]
  }
): Promise<string> {
  const { teach, searches } = options
  const projectIds = [
    ...new Set(options.projectIds.filter((id): id is Id<"projects"> => Boolean(id))),
  ].slice(0, MAX_CITED_PROJECTS)
  const retrieved = await Promise.all(
    (teach ? [] : projectIds).flatMap((projectId) =>
      searches.map((question) =>
        client.query(api.chatCitations.projectPassages, { projectId, question })
      )
    )
  )
  const citations = await client.mutation(api.chatCitations.prepare, {
    ...options.reply,
    question: teach?.citationFocus || searches.join(" "),
    chunkIds: teach
      ? teach.citationChunkIds
      : [
          ...new Set([
            ...(options.chunkIds ?? []),
            ...retrieved.flatMap((result) =>
              result.results.map((item) => item.citation.chunkId)
            ),
          ]),
        ].slice(0, MAX_CITED_CHUNKS),
  })
  return citationPrompt(citations)
}
