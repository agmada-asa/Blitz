/**
 * What the MCP tools read beyond the Library's progress: a unit's lesson and
 * cards, exams the user has sat, passages of their own material, everything Blitz has made for a
 * module (`list_made`, which the tools in `make.mjs` and `remove.mjs` take
 * their names from) and the user's chats. Nothing here changes Blitz.
 */

import { anyApi } from "convex/server"
import {
  archivedIds,
  BlitzError,
  findModule,
  findUnit,
  modules,
  pick,
  responseError,
  thisMinute,
} from "./blitz.mjs"

/** Most characters one answer holds, so a long lesson or chat doesn't flood the agent's context. */
const MAX_TEXT = 40_000

/** Cuts text at {@link MAX_TEXT}, saying so and what to ask for instead. */
function bounded(text, advice) {
  return text.length <= MAX_TEXT
    ? text
    : `${text.slice(0, MAX_TEXT)}\n\n[Cut here: ${text.length - MAX_TEXT} more characters. ${advice}]`
}

/** Turns a reply's `[label](citation:ID)` links, which only open in the app, into `[label]`. */
const plainCitations = (markdown) =>
  markdown.replace(/\[([^\]\n]+)\]\(citation:[^)\s]+\)/g, "[$1]")

/** The section a tutor's reply opens, `done` for the recap, or null when it answers without moving on. */
function sectionMarker(markdown) {
  const block = markdown.match(
    /^ {0,3}(`{3,}|~{3,})[ \t]*section\b[^\n]*\n([\s\S]*?)^ {0,3}\1[ \t]*$/im
  )
  return block?.[2].trim() || null
}

/** Mirrors `stripTeachMarkers` in `lib/teach.ts`, which plain Node can't import: drops the lesson's navigation blocks. */
const withoutMarkers = (markdown) =>
  markdown
    .replace(
      /^ {0,3}(`{3,}|~{3,})[ \t]*(outline|section|precheck|plan)\b[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*$\n?/gim,
      ""
    )
    .trim()

/**
 * Puts a Teach session's replies under the section each belongs to. A section
 * taught again stands in for its earlier version, as it does on the Teach screen.
 *
 * @param messages The session's messages, oldest first.
 * @returns Section ids, and `done` for the recap, each with its text.
 */
export function lessonSections(messages) {
  const replies = messages.filter(
    (message) => message.role === "assistant" && message.status === "completed"
  )
  const ids = new Set(replies.map((reply) => reply.id))
  const newest = new Map()
  const moved = new Set()
  for (const reply of replies) {
    if (!reply.replacesMessageId || !ids.has(reply.replacesMessageId)) continue
    const marker = sectionMarker(reply.content)
    // Without its own section's marker, the tutor went off course and the first version stays.
    if (!marker || marker === "done" || (reply.redoSectionId && marker !== reply.redoSectionId))
      continue
    newest.set(reply.replacesMessageId, reply)
    moved.add(reply.id)
  }
  const sections = new Map()
  let current = null
  for (const reply of replies) {
    if (moved.has(reply.id)) continue
    const { content } = newest.get(reply.id) ?? reply
    current = sectionMarker(content) ?? current
    const text = plainCitations(withoutMarkers(content))
    // What comes before the first section is the outline and the quick check.
    if (!current || !text) continue
    sections.set(current, [...(sections.get(current) ?? []), text])
  }
  return new Map([...sections].map(([id, parts]) => [id, parts.join("\n\n")]))
}

/** Finds a module and one of its units. */
export async function moduleAndUnit(blitz, input) {
  const found = await findModule(blitz, input.module)
  const { units } = await blitz.convex.query(anyApi.units.listForProject, {
    projectId: found.id,
  })
  return { found, units, unit: findUnit(found, units, input.unit) }
}

/**
 * A unit's lesson: its sections, which have been taught, and what they say.
 *
 * @param input.module The module's title or id.
 * @param input.unit The unit's title or id.
 * @param input.section Only this section, by number from 1. Optional: all of them.
 * @returns The lesson as Markdown.
 * @throws BlitzError when the section number isn't in the lesson.
 */
export async function readLesson(blitz, input) {
  const { found, unit } = await moduleAndUnit(blitz, input)
  const link = `${blitz.links}/projects/${found.id}/learn/${unit.id}`
  const state = await blitz.convex.query(anyApi.units.get, { unitId: unit.id })
  const outline = state?.outline?.sections ?? []
  if (!state?.teach || !outline.length)
    return `${unit.title} has no lesson yet. Opening it in Blitz starts one: ${link}`
  const chat = await blitz.convex.query(anyApi.workspaceChats.get, {
    chatId: state.teach.chatId,
  })
  const written = lessonSections(chat?.messages ?? [])
  const heading = (section, index) => `${index + 1}. ${section.title}`
  const lines = [
    `${found.title} › ${unit.title} · ${link}`,
    "",
    ...outline.map(
      (section, index) =>
        `${heading(section, index)}${written.has(section.id) ? "" : " (not taught yet)"}`
    ),
  ]
  const number = input.section === undefined ? null : Math.round(Number(input.section))
  if (number !== null && !outline[number - 1])
    throw new BlitzError(`${unit.title} has sections 1 to ${outline.length}.`)
  const chosen = outline
    .map((section, index) => ({ section, index }))
    .filter(({ index }) => number === null || index === number - 1)
  for (const { section, index } of chosen)
    if (written.has(section.id))
      lines.push("", `## ${heading(section, index)}`, "", written.get(section.id))
    else if (number !== null) lines.push("", "This section hasn't been taught yet.")
  if (number === null && written.has("done"))
    lines.push("", "## Recap", "", written.get("done"))
  return bounded(lines.join("\n"), "Ask for one section at a time with `section`.")
}

/** Modules searched at once when none is named, so a large Library doesn't flood the database. */
const SEARCH_MODULES = 12

/**
 * Passages of the user's own material that match a question, with where each is from.
 *
 * @param input.query What to look for, in a few words or a question.
 * @param input.module A module's title or id. Optional: every module that isn't archived.
 * @returns The passages, each under its file and page, slide or time.
 */
export async function searchMaterial(blitz, input) {
  const question = String(input.query ?? "").trim()
  if (!question) throw new BlitzError("Say what to look for.")
  let scope
  if (input.module) scope = [await findModule(blitz, input.module)]
  else {
    const [all, archived] = await Promise.all([modules(blitz), archivedIds(blitz)])
    scope = all.filter((item) => !archived.has(item.id))
  }
  const found = []
  for (let start = 0; start < scope.length; start += SEARCH_MODULES)
    found.push(
      ...(await Promise.all(
        scope.slice(start, start + SEARCH_MODULES).map((item) =>
          blitz.convex.query(anyApi.chatCitations.projectPassages, {
            projectId: item.id,
            question,
          })
        )
      ))
    )
  const lines = scope.flatMap((item, index) =>
    // One module gets all its passages; a search across several gets the best few of each.
    found[index].results.slice(0, input.module ? undefined : 3).map(({ text, citation }) => {
      // A file without pages is labelled with its own name, which is already there.
      const places = citation.references
        .map((reference) => reference.label)
        .filter((label) => label !== citation.sourceFilename)
      return `### ${item.title} › ${citation.sourceFilename}${places.length ? `, ${places.slice(0, 3).join(", ")}` : ""}\n\n${text.trim()}`
    })
  )
  return lines.length
    ? bounded(lines.join("\n\n"), "Search one module, or use fewer words.")
    : `Nothing in ${input.module ? scope[0].title : "the Library"} matches "${question}".`
}

/**
 * A unit's cards, with whether they're still up to date with its lesson.
 *
 * @param input The module and the unit, each named by title or id.
 * @returns The cards as text, or why there are none.
 */
export async function readCards(blitz, input) {
  const { found, unit } = await moduleAndUnit(blitz, input)
  const state = await blitz.convex.query(anyApi.refresh.forUnit, { unitId: unit.id })
  if (!state?.deck)
    return state?.taught
      ? `${unit.title} has no cards${madeState(cardsRun(state)) ? ` (${madeState(cardsRun(state))})` : " yet"}. make_cards writes them from its lesson.`
      : `${unit.title} has no cards. They're written from its lesson, which hasn't been taught yet.`
  const titles = new Map(state.deck.sections.map((section) => [section.id, section.title]))
  const lines = [
    `${found.title} › ${unit.title}: ${state.deck.cards.length} cards · ${blitz.links}/projects/${found.id}/learn/${unit.id}?tab=cards`,
    ...(state.outdated ? ["The lesson has changed since these were written. make_cards writes them again."] : []),
  ]
  let section = null
  for (const card of state.deck.cards) {
    if (card.sectionId !== section) {
      section = card.sectionId
      lines.push("", `## ${titles.get(section) ?? "More"}`)
    }
    lines.push("", `Q: ${card.front}`, `A: ${card.idea}`)
    if (card.example) lines.push(`Example: ${card.example}`)
    if (card.watchOut) lines.push(`Watch out: ${card.watchOut}`)
  }
  return plainCitations(lines.join("\n"))
}

/**
 * An exam the user has sat: each question of their latest attempt with their
 * answer, its marking and the right answer. One they haven't submitted stays
 * unread, so its answers aren't given away.
 *
 * @param input.module The module's title or id.
 * @param input.paper The paper's title or id.
 * @param input.question Only this question, by the label printed on it, such as "2b". Optional: all of them.
 * @returns The results as Markdown, or why there are none.
 * @throws BlitzError when the question isn't on the paper.
 */
export async function readExam(blitz, input) {
  const found = await findModule(blitz, input.module)
  const paper = pick(
    await blitz.convex.query(anyApi.exam.listPapers, { projectId: found.id }),
    input.paper,
    { what: "paper" }
  )
  const link = `${blitz.links}/projects/${found.id}/practice/exam/${paper.id}`
  const sat = (await blitz.convex.query(anyApi.exam.satPapers, { projectId: found.id })).find(
    ({ id }) => id === paper.id
  )
  if (!sat) return `${paper.title} hasn't been sat yet, so its questions stay unseen. Sit it in Blitz: ${link}`
  const label = String(input.question ?? "").trim().toLowerCase()
  const chosen = sat.questions.filter(({ number }) => !label || number.toLowerCase() === label)
  if (!chosen.length)
    throw new BlitzError(
      `${paper.title} has no question ${input.question}. It has: ${sat.questions.map(({ number }) => number).join(", ")}.`
    )
  return bounded(
    [`${found.title} › ${paper.title} · ${link}`, sat.about, ...chosen.map(({ text }) => text)].join("\n\n---\n\n"),
    "Ask for one question at a time with `question`."
  )
}

/** A cards run as `madeState` reads it, counting one that outlived its lease as failed. */
function cardsRun(state) {
  if (!state?.run) return null
  return state.run.status === "running" && state.run.staleAt <= Date.now()
    ? { status: "failed", error: null }
    : state.run
}

/** Says how a background run stands, or an empty string once there's nothing to say. */
function madeState(run) {
  if (run?.status === "running") return "being written now"
  if (run?.status === "failed") return `the last attempt failed${run.error ? `: ${run.error}` : ""}`
  return ""
}

/** Reads a module's recordings through the app, which keeps them on disk rather than in Convex. */
export async function recordingsOf(blitz, projectId) {
  const response = await fetch(`${blitz.app}/api/projects/${projectId}/audio`)
  if (!response.ok)
    throw new BlitzError(await responseError(response, "Blitz couldn't list the recordings."))
  const { items } = await response.json()
  return items
}

/** A module's labs, named as the Labs page names them. */
export async function labsOf(blitz, projectId) {
  const state = await blitz.convex.query(anyApi.labs.list, { projectId })
  return (state?.labs ?? []).map((lab) => ({ ...lab, title: lab.title ?? lab.folder }))
}

/** A module's Find sources searches, named by what was asked for. */
export async function searchesOf(blitz, projectId) {
  const proposals = await blitz.convex.query(anyApi.research.listForProject, { projectId })
  return proposals.map((proposal) => ({
    ...proposal,
    id: proposal.requestId,
    title: proposal.request,
  }))
}

/**
 * Everything Blitz has made for a module, or is making: practice questions and
 * cards by unit, recordings, labs and Find sources searches with what they
 * found. Exam papers are in `exams`.
 *
 * @param input.module The module's title or id.
 * @returns Each with its state, id and link.
 */
export async function listMade(blitz, input) {
  const found = await findModule(blitz, input.module)
  const home = `${blitz.links}/projects/${found.id}`
  const [practice, recordings, labs, searches] = await Promise.all([
    blitz.convex.query(anyApi.practice.overview, { projectId: found.id, now: thisMinute() }),
    recordingsOf(blitz, found.id),
    labsOf(blitz, found.id),
    searchesOf(blitz, found.id),
  ])
  const [decks, imports] = await Promise.all([
    Promise.all(
      practice.units.map((unit) => blitz.convex.query(anyApi.refresh.forUnit, { unitId: unit.id }))
    ),
    Promise.all(
      searches.map((search) =>
        search.status === "ready"
          ? blitz.convex.query(anyApi.research.listImports, {
              projectId: found.id,
              requestId: search.id,
            })
          : []
      )
    ),
  ])
  const lines = [`${found.title} · ${home}`]
  if (practice.units.length) lines.push("", "Practice questions and cards:")
  practice.units.forEach((unit, index) => {
    const deck = decks[index]
    const questions = madeState(unit.generation)
    const cards = madeState(cardsRun(deck))
    lines.push(
      `- ${unit.title}: ${unit.questionCount} questions${questions ? ` (${questions})` : ""}, ` +
        `${deck?.deck?.cards.length ?? 0} cards${deck?.outdated ? " (older than the lesson)" : ""}${cards ? ` (${cards})` : ""}`
    )
  })
  if (recordings.length) lines.push("", "Recordings:")
  for (const item of recordings) {
    const state = {
      script: "script only; play it in Blitz to make the audio",
      queued: "waiting to be made",
      generating: `being made${item.stage ? `, ${item.stage}` : ""}`,
      completed: !item.durationMinutes
        ? "ready"
        : item.durationMinutes < 1
          ? "under a minute"
          : `${Math.round(item.durationMinutes)} min`,
      failed: `failed${item.error ? `: ${item.error}` : ""}`,
    }[item.status]
    lines.push(`- ${item.title} (${item.kind}, ${state}) · id ${item.id} · ${home}/listen/${item.id}`)
  }
  if (labs.length) lines.push("", "Labs:")
  for (const lab of labs) {
    const state = lab.app.error
      ? `, stopped: ${lab.app.error}`
      : lab.app.workingSince
        ? ", an agent is working on it"
        : ""
    lines.push(
      `- ${lab.title}${lab.unitTitle ? ` (${lab.unitTitle})` : ""}${state} · id ${lab.id} · ${home}/labs/${lab.id}`
    )
  }
  if (searches.length) lines.push("", "Find sources:")
  searches.forEach((search, index) => {
    const state = search.status === "failed" ? `failed${search.error ? `: ${search.error}` : ""}` : search.status
    lines.push(`- "${search.title}" (${state}) · id ${search.id}`)
    const added = new Map(imports[index].map((item) => [item.sourceIndex, item]))
    search.proposal?.sources.forEach((source, position) => {
      const row = added.get(position)
      const progress = row ? ` [${row.status}${row.error ? `: ${row.error}` : ""}]` : ""
      lines.push(`  ${position + 1}. ${source.title}${progress} · ${source.url}\n     ${source.reason}`)
    })
  })
  if (!practice.units.length && !recordings.length && !labs.length && !searches.length)
    lines.push("Nothing made yet.")
  return bounded(lines.join("\n"), "Open the module in Blitz for the rest.")
}

/** The user's chats, newest first: up to 60 that aren't archived, or the archived ones. Lessons aren't chats. */
export async function chatsOf(blitz, archived = false) {
  const chats = await blitz.convex.query(anyApi.workspaceChats.list, { archived })
  return chats.map((chat) => ({ ...chat, where: chat.projectTitle ?? undefined }))
}

/**
 * Lists the user's chats in Blitz.
 *
 * @param input.archived List the archived ones instead. Optional.
 * @returns Each chat's title, module, state, id and link.
 */
export async function listChats(blitz, input = {}) {
  const chats = await chatsOf(blitz, Boolean(input.archived))
  const lines = chats.map((chat) => {
    const about = [
      chat.projectTitle,
      chat.isPinned && "pinned",
      chat.isUnread && "unread",
      chat.status === "running" && "replying now",
      new Date(chat.updatedAt).toISOString().slice(0, 10),
    ].filter(Boolean)
    return `- ${chat.title} (${about.join(", ")}) · id ${chat.id} · ${blitz.links}/chat?chatId=${chat.id}`
  })
  return lines.join("\n") || (input.archived ? "No archived chats." : "No chats yet.")
}

/**
 * Finds one chat, archived or not. Blitz lists only the most recent, so an
 * older one is found by its id alone.
 *
 * @param name The chat's id or title.
 */
export async function findChat(blitz, name) {
  const [active, archived] = await Promise.all([chatsOf(blitz), chatsOf(blitz, true)])
  const listed = [...active, ...archived]
  if (listed.some((chat) => chat.id === name)) return pick(listed, name, { what: "chat" })
  return (await chatById(blitz, name)) ?? pick(listed, name, { what: "chat" })
}

/**
 * Finds a chat by its id, however old it is.
 *
 * @returns The chat, or null when the id is no chat's or is a lesson's, which only its unit may change.
 */
export async function chatById(blitz, id) {
  // Convex throws when it's given a title, which is no id.
  const chat = await blitz.convex.query(anyApi.workspaceChats.get, { chatId: id }).catch(() => null)
  return chat && chat.purpose !== "teach" ? chat : null
}

/** How many of a chat's messages `read_chat` returns by default. */
const CHAT_MESSAGES = 20

/**
 * Reads the latest messages of one chat.
 *
 * @param input.chat The chat's title or id.
 * @param input.limit How many messages, 1 to 200. Optional: 20.
 * @returns The messages, oldest first.
 */
export async function readChat(blitz, input) {
  const found = await findChat(blitz, input.chat)
  const chat = await blitz.convex.query(anyApi.workspaceChats.get, { chatId: found.id })
  if (!chat) throw new BlitzError("This chat no longer exists.")
  const limit = Math.min(200, Math.max(1, Math.round(Number(input.limit) || CHAT_MESSAGES)))
  const shown = chat.messages.slice(-limit)
  const lines = [
    `${chat.title} · ${blitz.links}/chat?chatId=${chat.id}`,
    ...(shown.length < chat.messages.length
      ? [`The last ${shown.length} of ${chat.messages.length} messages.`]
      : []),
    ...shown.map(
      (message) =>
        `\n**${message.role === "user" ? "User" : "Blitz"}**${message.status === "failed" ? " (stopped)" : ""}\n${plainCitations(message.content)}`
    ),
  ]
  return bounded(lines.join("\n"), "Ask for fewer messages with `limit`.")
}
