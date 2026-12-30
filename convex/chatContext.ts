/** Supplies project titles and bounded card snapshots to the workspace chat route. */

import { query, type QueryCtx } from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import { v } from "convex/values"
import { quizFromItem } from "./quizFields"
import { cutText } from "../lib/cut-text"
import { correctAnswerText } from "../lib/drill"
import { cardOptionsForDisplay } from "../lib/option-order"

/** Maximum projects that one workspace chat turn may attach. */
const MAX_PROJECTS = 3
/** Maximum source characters returned for one card attachment. */
const MAX_CARD_CONTEXT_CHARACTERS = 48_000

/**
 * Loads and validates one card with the prepared source snapshot it came from.
 * A card has no source when its unit had none, as a quiz saved from a chat can,
 * or when the source was deleted; it can still be asked about.
 */
async function requirePreparedCard(
  ctx: Pick<QueryCtx, "db">,
  projectId: Id<"projects">,
  itemId: Id<"learningItems">
): Promise<{
  projectId: Id<"projects">
  item: Doc<"learningItems">
  source?: {
    filename: string
    kind: "pdf" | "markdown" | "text" | "paste"
    extractedText: string
  }
}> {
  if (!(await ctx.db.get(projectId))) throw new Error("Project not found")
  const item = await ctx.db.get(itemId)
  if (!item || item.projectId !== projectId)
    throw new Error("Learning item does not belong to project")
  const sourceId = item.sourceReferences?.[0]?.sourceId ?? item.sourceIds[0]
  const source = sourceId ? await ctx.db.get(sourceId) : null
  if (!source) return { projectId, item }
  if (source.projectId !== projectId)
    throw new Error("Card source is not available for chat")
  return {
    projectId,
    item,
    source: {
      filename: source.filename,
      kind: source.kind,
      extractedText: cutText(source.extractedText, MAX_CARD_CONTEXT_CHARACTERS),
    },
  }
}

/**
 * Loads the real titles of the projects a chat turn draws on. Their files are
 * listed by `courseFiles.list` and searched by `chatCitations.projectPassages`.
 */
export const getProjects = query({
  args: { projectIds: v.array(v.id("projects")) },
  handler: async (ctx, { projectIds }) => {
    if (projectIds.length > MAX_PROJECTS)
      throw new Error(`Attach at most ${MAX_PROJECTS} projects`)
    if (new Set(projectIds).size !== projectIds.length)
      throw new Error("Attached projects must be unique")
    return Promise.all(
      projectIds.map(async (projectId) => {
        const project = await ctx.db.get(projectId)
        if (!project) throw new Error("An attached project was not found")
        return { id: project._id, title: project.title }
      })
    )
  },
})

/** Returns one card with its bounded prepared source context for a new chat. */
export const getCard = query({
  args: { projectId: v.id("projects"), itemId: v.id("learningItems") },
  handler: async (ctx, args) => {
    const { item, source } = await requirePreparedCard(
      ctx,
      args.projectId,
      args.itemId
    )
    const correctAnswer =
      item.type === "explain" || item.question === undefined
        ? ""
        : correctAnswerText(quizFromItem(item))
    return {
      id: item._id,
      projectId: args.projectId,
      title: item.title,
      body: item.body,
      ...(item.deepExplanation
        ? { deepExplanation: item.deepExplanation }
        : {}),
      ...(item.question === undefined ? {} : { question: item.question }),
      // In the order the card shows them, so "option A" means the same to the tutor and learner.
      ...(item.options === undefined
        ? {}
        : { options: (cardOptionsForDisplay(item) ?? []).map((option) => option.text) }),
      ...(item.matchPrompts ? { matchPrompts: item.matchPrompts } : {}),
      // The tutor needs the key to give a sound hint before the learner has answered.
      ...(correctAnswer ? { correctAnswer } : {}),
      sourceLabel: source?.filename ?? "No source",
      ...(source ? { source } : {}),
    }
  },
})
