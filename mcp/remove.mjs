/**
 * The MCP tools that can't be undone: deleting something from Blitz, and
 * starting a unit's lesson over. They're kept apart from `organise` so a
 * client can ask the user about these alone, and they take only an id or a
 * whole title, so part of a name never deletes the wrong thing.
 */

import { anyApi } from "convex/server"
import { BlitzError, modules, pick, post, responseError, sourcesOf } from "./blitz.mjs"
import { chatById, labsOf, recordingsOf, searchesOf } from "./read.mjs"

/** What `delete` can delete. */
export const DELETE_KINDS = [
  "module",
  "unit",
  "source",
  "exam_paper",
  "recording",
  "lab",
  "source_search",
  "chat",
]

/** Finds a module by its id or whole title. */
async function wholeModule(blitz, name) {
  if (!name) throw new BlitzError("Give the module's whole title or its id.")
  return pick(await modules(blitz), name, { what: "module", exact: true })
}

/**
 * Deletes one thing from Blitz.
 *
 * @param input.kind One of `DELETE_KINDS`.
 * @param input.name Its whole title or id, or only the id for a chat. For a module, the module.
 * @param input.module The module it's in. Not needed for a module or a chat.
 * @param input.move_to A unit only: the unit its material and questions go to. Optional: left unsorted.
 * @returns A sentence saying what was deleted and what was kept.
 * @throws BlitzError when it can't be identified, or Blitz refuses. Nothing is deleted then.
 */
export async function remove(blitz, input) {
  const { kind, name } = input
  if (!DELETE_KINDS.includes(kind))
    throw new BlitzError(`Unknown kind "${kind}". Use one of: ${DELETE_KINDS.join(", ")}.`)
  if (!String(name ?? "").trim()) throw new BlitzError("Give the whole title or the id of what to delete.")
  if (kind === "chat") {
    // Blitz lists only recent chats, so an older one with the same title wouldn't show up as a second match.
    const chat = await chatById(blitz, name)
    if (!chat)
      throw new BlitzError(`No chat has the id "${name}". Deleting a chat needs its id, not its title: list_chats shows them.`)
    await blitz.convex.mutation(anyApi.workspaceChats.remove, { chatId: chat.id })
    return `Deleted the chat "${chat.title}".`
  }
  if (kind === "module") {
    const found = await wholeModule(blitz, name)
    // The app's route also stops the module's labs, which can't be found once it's gone.
    await post(
      blitz,
      "/api/projects",
      { action: "delete", projectId: found.id },
      "Blitz couldn't delete the module."
    )
    return `Deleted "${found.title}" with its units, answers, exams and chats. Its study no longer counts towards XP or the streak. Its files are still in its folder on this Mac.`
  }

  const found = await wholeModule(blitz, input.module)
  const projectId = found.id
  /** Finds what to delete among a list, by id or whole title. */
  const choose = (items, what) => pick(items, name, { what, exact: true })
  switch (kind) {
    case "unit": {
      const { units } = await blitz.convex.query(anyApi.units.listForProject, { projectId })
      const unit = choose(units, "unit")
      const target = input.move_to
        ? pick(units, input.move_to, { what: "unit", exact: true })
        : null
      if (target?.id === unit.id) throw new BlitzError("Move its material to a different unit.")
      await blitz.convex.mutation(anyApi.units.remove, {
        unitId: unit.id,
        moveSourcesTo: target?.id ?? null,
      })
      const kept = unit.sources.length
        ? target
          ? ` Its material and questions are now in ${target.title}.`
          : " Its files are now unsorted in the module, unless another unit uses them."
        : ""
      return `Deleted the unit "${unit.title}" and its lesson from ${found.title}.${kept} Answers and XP are kept.`
    }
    case "source": {
      const path = await blitz.convex.query(anyApi.units.listForProject, { projectId })
      const source = choose(sourcesOf(path), "source")
      await post(
        blitz,
        "/api/sources/delete",
        { projectId, sourceId: source.id },
        "Blitz couldn't delete the source."
      )
      return `Deleted "${source.title}" from ${found.title}. Questions written only from it are no longer asked; answers and XP are kept.`
    }
    case "exam_paper": {
      const papers = await blitz.convex.query(anyApi.exam.listPapers, { projectId })
      const paper = choose(papers, "paper")
      await blitz.convex.mutation(anyApi.exam.deletePaper, { paperId: paper.id })
      const unfinished = paper.inProgressAttemptId ? " and one that wasn't finished" : ""
      return `Deleted "${paper.title}" from ${found.title}, with ${paper.attemptCount} finished attempt${paper.attemptCount === 1 ? "" : "s"}${unfinished}.`
    }
    case "recording": {
      const item = choose(await recordingsOf(blitz, projectId), "recording")
      const response = await fetch(`${blitz.app}/api/projects/${projectId}/audio/${item.id}`, {
        method: "DELETE",
      })
      if (!response.ok)
        throw new BlitzError(await responseError(response, "Blitz couldn't delete the recording."))
      return `Deleted the recording "${item.title}" from ${found.title}.`
    }
    case "lab": {
      const lab = choose(await labsOf(blitz, projectId), "lab")
      await post(blitz, "/api/labs/apps/remove", { labId: lab.id }, "Blitz couldn't delete the lab.")
      return `Deleted the lab "${lab.title}" and its folder, with any work saved in it.`
    }
    case "source_search": {
      const search = choose(await searchesOf(blitz, projectId), "search")
      await post(
        blitz,
        "/api/research/proposals/delete",
        { projectId, requestId: search.id },
        "Blitz couldn't delete the search."
      )
      return `Deleted the search "${search.title}".`
    }
  }
}

/**
 * Starts a unit's lesson over: the next visit plans and teaches it afresh.
 *
 * @param input The module and the unit, each by whole title or id.
 * @returns A sentence saying what happens next.
 */
export async function restartLesson(blitz, input) {
  const found = await wholeModule(blitz, input.module)
  const { units } = await blitz.convex.query(anyApi.units.listForProject, { projectId: found.id })
  const unit = pick(units, input.unit, { what: "unit", exact: true })
  if (!unit.teach) return `${unit.title} has no lesson yet, so there's nothing to start over.`
  if (unit.teach.status === "running")
    throw new BlitzError(`${unit.title}'s tutor is writing a reply. Try again when it has finished.`)
  await blitz.convex.mutation(anyApi.units.restartTeach, { unitId: unit.id })
  return `${unit.title}'s lesson will start over next time it's opened. Answers and XP are kept. ${blitz.links}/projects/${found.id}/learn/${unit.id}`
}
