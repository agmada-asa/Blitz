/** Finds the passages a workspace chat reply may cite and saves them beside it. */

import type { ConvexHttpClient } from "convex/browser"

import { api } from "../../../convex/_generated/api.js"
import type { Id } from "../../../convex/_generated/dataModel.js"
import { citationKey } from "../../citable-text.ts"
import { citationPrompt, closestPassagesPrompt, type ChatCitation } from "../../citations.ts"
import { budgetSources, TEACH_SOURCE_BUDGET } from "../../teach.ts"
import type { CourseFiles } from "./course-files.ts"
import type { TeachContext } from "./teach.ts"

/** Most projects one reply draws on. */
const MAX_CITED_PROJECTS = 3

/** Most passages saved for one reply. */
const MAX_CITED_CHUNKS = 60

/** The part of a prompt that lists what the reply can cite. */
export type TurnCitations = {
  /**
   * For a conversation that may hold nothing yet. Every passage's text is
   * here, or in the unit's material when the prompt opens a lesson with it.
   */
  whole: string
  /** Without the text of passages the conversation already holds. */
  carriedOn: string
  /** Every passage listed, and the file list when there is one. */
  ids: string[]
  /** The passages themselves, to save with a section that has no reply yet. */
  passages: ChatCitation[]
  /** Names the unit's material a lesson opens with, one file each, for remembering that a session holds it. */
  material: string[]
}

/** The projects a reply draws on, most relevant first; blanks and repeats are left out. */
export function citedProjects(
  projectIds: readonly (Id<"projects"> | undefined)[]
): Id<"projects">[] {
  return [
    ...new Set(projectIds.filter((id): id is Id<"projects"> => Boolean(id))),
  ].slice(0, MAX_CITED_PROJECTS)
}

/** Lists the files the agent can open, or says that the conversation has the list already. */
const filesPrompt = ({ listing }: CourseFiles, listed: boolean): string =>
  listed
    ? "COURSE FILES: as listed earlier in this conversation."
    : `COURSE FILES BEGIN\n${listing}\nCOURSE FILES END`

/**
 * The unit's material as a lesson's opening prompt gives it. Each file is
 * named by its text, so one that has changed or been cut elsewhere since
 * isn't taken for the text the session was sent.
 */
function lessonMaterial(teach: TeachContext): { id: string; text: string }[] {
  return budgetSources(teach.sources, TEACH_SOURCE_BUDGET).map(({ id, text }) => ({
    id: `material_${citationKey(id, text)}`,
    text,
  }))
}

/**
 * Prepares a reply's citations. A Teach turn cites its lesson's own passages;
 * another turn searches the projects the chat draws on.
 *
 * @param options.projectIds - Projects the chat draws on (`citedProjects`).
 * @param options.searches - What to search those projects for.
 * @param options.held - What the runtime's conversation already holds: passages, the file list, and a unit's material.
 * @param options.opensFiles - Whether the reply's agent can open files, so the
 *   closest passages are enough. A call's can't take the time, and a lesson
 *   is taught from its own.
 * @param options.files - The course files it can open, when there are any.
 */
export async function turnCitations(
  client: ConvexHttpClient,
  options: {
    /** The reply; a lesson's next section, written ahead, has no message yet. */
    reply: { chatId: Id<"workspaceChats">; messageId?: Id<"workspaceChatMessages"> }
    teach: TeachContext | null
    projectIds: readonly Id<"projects">[]
    searches: readonly string[]
    /** Passages already found in what the message mentions, which come first. */
    chunkIds?: readonly Id<"sourceChunks">[]
    held: ReadonlySet<string>
    opensFiles: boolean
    files?: CourseFiles
  }
): Promise<TurnCitations> {
  const { teach, searches, projectIds, held, opensFiles, files } = options
  const retrieved = await Promise.all(
    (teach ? [] : projectIds).flatMap((projectId) =>
      searches.map((question) =>
        client.query(api.chatCitations.projectPassages, { projectId, question })
      )
    )
  )
  const { chatId, messageId } = options.reply
  const wanted = {
    chatId,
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
  }
  const citations = messageId
    ? await client.mutation(api.chatCitations.prepare, {
        ...wanted,
        messageId,
        ...(opensFiles ? { brief: true } : {}),
      })
    : await client.query(api.chatCitations.sectionPassages, wanted)
  const material = teach ? lessonMaterial(teach) : []
  /** Writes the part for a conversation that holds what `had` names. */
  const write = (had: ReadonlySet<string>): string => {
    if (opensFiles)
      return [
        ...(files ? [filesPrompt(files, had.has(files.id))] : []),
        closestPassagesPrompt(citations, had),
      ].join("\n\n")
    if (!teach) return citationPrompt(citations, had)
    const texts = [
      ...material.filter(({ id }) => had.has(id)),
      // Every lesson prompt gives these in full.
      ...teach.referenceExcerpts,
    ].map(({ text }) => text)
    const inPrompt = citations.filter((passage) =>
      texts.some((text) => text.includes(passage.text))
    )
    return citationPrompt(citations, new Set([...had, ...inPrompt.map(({ id }) => id)]), {
      lesson: true,
    })
  }
  const materialIds = material.map(({ id }) => id)
  return {
    whole: write(new Set(materialIds)),
    carriedOn: write(held),
    ids: [...(files ? [files.id] : []), ...citations.map(({ id }) => id)],
    passages: citations,
    material: materialIds,
  }
}
