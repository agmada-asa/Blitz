/**
 * Builds the list search looks through: everything in each project, recent
 * chats, settings and the guide, then what the server found inside things.
 * It also says where each result opens. Pure, so it can be tested without a
 * browser; `components/search/use-search.ts` does the loading.
 */

import type { api } from "@/convex/_generated/api"
import type { FunctionReturnType } from "convex/server"

import { clozeDisplayText } from "./interactive-blocks.ts"
import type { ProjectAudioItem } from "./project-audio-types.ts"
import {
  SEARCH_KIND_NAMES,
  partsLabel,
  wordsMatcher,
  type SearchEntry,
  type SearchKind,
  type SearchQuery,
} from "./search.ts"
import { readableText } from "./search-text.ts"
import { settingById, settingHref } from "./settings-list.ts"
import { sourceDisplayName } from "./source-display.ts"

/** What one project holds, as its queries return it. Anything that couldn't be read is left out. */
export type ProjectContents = {
  project: { _id: string; title: string; createdAt: number }
  course?: FunctionReturnType<typeof api.units.listForProject>
  lessons?: FunctionReturnType<typeof api.search.lessonsAndCards>
  papers?: FunctionReturnType<typeof api.exam.listPapers>
  labs?: FunctionReturnType<typeof api.labs.list>
  recordings?: readonly ProjectAudioItem[]
}

/** What the server found inside things for one search. */
export type SearchHits = {
  files: FunctionReturnType<typeof api.search.files>
  lessons: FunctionReturnType<typeof api.search.conversations>["lessons"]
  chats: FunctionReturnType<typeof api.search.conversations>["chats"]
  questions: FunctionReturnType<typeof api.search.questions>
  recordings: readonly {
    projectId: string
    audioId: string
    seconds: number
    passage: string
    found: readonly string[]
  }[]
}

/** Before anything has been looked for. */
export const NO_HITS: SearchHits = { files: [], lessons: [], chats: [], questions: [], recordings: [] }

/** Says what a file's numbered parts are called, or nothing when it has none. */
function partOf(filename: string): "page" | "slide" | undefined {
  if (/\.pptx?$/i.test(filename)) return "slide"
  return /\.pdf$/i.test(filename) ? "page" : undefined
}

/** Lists everything in one project that can be found by name. */
export function projectEntries({
  project,
  course,
  lessons,
  papers,
  labs,
  recordings,
}: ProjectContents): SearchEntry[] {
  const projectId = project._id
  const here = { projectId, where: project.title }
  const entries: SearchEntry[] = []
  const units = course?.units ?? []
  const unitTitles = new Map<string, string>(units.map(({ id, title }) => [id, title]))
  const written = new Map((lessons ?? []).map((lesson) => [lesson.unitId as string, lesson]))

  for (const unit of units) {
    const lesson = written.get(unit.id)
    const studied = unit.teach?.updatedAt ?? 0
    entries.push({
      ...here,
      key: `lesson:${unit.id}`,
      kind: "lesson",
      title: unit.title,
      text: (lesson?.sections ?? []).map(({ title }) => title).join(", "),
      at: studied || unit.createdAt,
      target: { type: "lesson", unitId: unit.id },
    })
    for (const section of lesson?.sections ?? []) {
      // One that hasn't been taught has nothing to open; its lesson is found by its name instead.
      if (!section.taught) continue
      entries.push({
        ...here,
        where: unit.title,
        key: `section:${unit.id}:${section.id}`,
        kind: "lesson",
        title: section.title,
        text: section.concepts.join(", "),
        at: studied,
        target: { type: "section", unitId: unit.id, sectionId: section.id },
      })
    }
    lesson?.cards.forEach((card, index) =>
      entries.push({
        ...here,
        where: unit.title,
        key: `card:${unit.id}:${index}`,
        kind: "card",
        title: readableText(card.front),
        text: [card.idea, card.example, card.watchOut, card.fromLesson]
          .flatMap((part) => (part ? [readableText(part)] : []))
          .join(" "),
        keywords: card.concept,
        at: lesson.cardsAt,
        target: { type: "card", unitId: unit.id, card },
      })
    )
  }

  const listed = new Set<string>()
  /** Lists a file once, under the first unit it is in. */
  const addFile = (source: NonNullable<typeof course>["unsortedSources"][number], unitTitle?: string): void => {
    if (listed.has(source.id)) return
    listed.add(source.id)
    entries.push({
      ...here,
      ...(unitTitle ? { where: unitTitle } : {}),
      key: `file:${source.id}`,
      kind: "file",
      title: sourceDisplayName(source.filename),
      at: source.createdAt,
      target: { type: "file", sourceId: source.id, part: partOf(source.filename) },
    })
  }
  for (const unit of units) for (const source of unit.sources) addFile(source, unit.title)
  for (const source of [...(course?.unsortedSources ?? []), ...(course?.referenceSources ?? [])]) addFile(source)

  for (const paper of papers ?? []) {
    if (paper.status !== "ready") continue
    entries.push({
      ...here,
      key: `exam:${paper.id}`,
      kind: "exam",
      title: paper.title,
      at: paper.runStartedAt ?? 0,
      target: { type: "exam", paperId: paper.id, pastPaper: paper.kind !== "mock" },
    })
  }
  for (const lab of labs?.labs ?? []) {
    if (!lab.title) continue
    entries.push({
      ...here,
      ...(lab.unitTitle ? { where: lab.unitTitle } : {}),
      key: `lab:${lab.id}`,
      kind: "lab",
      title: lab.title,
      text: lab.summary ?? "",
      at: lab.createdAt,
      target: { type: "lab", labId: lab.id },
    })
  }
  for (const item of recordings ?? []) {
    if (!item.audioUrl && item.status !== "completed") continue
    entries.push({
      ...here,
      where: (item.unitId && unitTitles.get(item.unitId)) || project.title,
      key: `recording:${projectId}:${item.id}`,
      kind: "recording",
      title: item.title,
      keywords: item.kind,
      at: item.createdAt,
      target: { type: "recording", audioId: item.id },
    })
  }
  entries.push({
    key: `project:${projectId}`,
    kind: "project",
    title: project.title,
    where: "",
    projectId,
    // It was used when anything in it was.
    at: Math.max(project.createdAt, ...entries.map(({ at }) => at)),
    target: { type: "project" },
  })
  return entries
}

/** Lists chats by name. */
export function chatEntries(
  chats: readonly {
    id: string
    title: string
    projectId?: string
    projectTitle?: string | null
    updatedAt: number
  }[]
): SearchEntry[] {
  return chats.map((chat) => ({
    key: `chat:${chat.id}`,
    kind: "chat",
    title: chat.title,
    where: chat.projectTitle ?? "",
    ...(chat.projectId ? { projectId: chat.projectId } : {}),
    at: chat.updatedAt,
    target: { type: "chat", chatId: chat.id },
  }))
}

/** One section of the guide. */
export type GuideSection = { id: string; title: string; text: string }

/** Lists the guide's sections. */
export function guideEntries(sections: readonly GuideSection[]): SearchEntry[] {
  return sections.map(({ id, title, text }) => ({
    key: `guide:${id}`,
    kind: "guide",
    title,
    where: "",
    text: readableText(text),
    at: 0,
    target: { type: "guide", id },
  }))
}

/**
 * Adds what the server found inside things. Something already listed gets the
 * passage that matched; a file or lesson that isn't listed has gone, or is in
 * an archived project, so it is left out.
 */
export function withHits(entries: readonly SearchEntry[], hits: SearchHits): SearchEntry[] {
  const all = new Map(entries.map((entry) => [entry.key, entry]))
  /** Puts a passage on something already listed. */
  const found = (key: string, passage: string, terms: readonly string[], target?: Partial<SearchEntry["target"]>) => {
    const entry = all.get(key)
    if (!entry) return
    all.set(key, {
      ...entry,
      // An earlier, better passage stays; both can have words the other hasn't.
      text: entry.found ? entry.text : passage || entry.text,
      found: [...(entry.found ?? []), ...terms],
      ...(target ? { target: { ...entry.target, ...target } as SearchEntry["target"] } : {}),
    })
  }
  for (const { sourceId, passage, found: terms, part, parts } of hits.files)
    found(`file:${sourceId}`, passage, terms, part ? { part, parts } : undefined)
  for (const { unitId, sectionId, passage, found: terms } of hits.lessons) {
    const section = `section:${unitId}:${sectionId}`
    found(sectionId && all.has(section) ? section : `lesson:${unitId}`, passage, terms)
  }
  for (const chat of hits.chats) {
    const key = `chat:${chat.chatId}`
    if (!all.has(key))
      all.set(key, {
        key,
        kind: "chat",
        title: chat.title,
        where: chat.projectTitle ?? "",
        ...(chat.projectId ? { projectId: chat.projectId } : {}),
        at: chat.at,
        target: { type: "chat", chatId: chat.chatId },
      })
    if (chat.messageId) found(key, chat.passage, chat.found, { messageId: chat.messageId })
  }
  for (const { projectId, audioId, seconds, passage, found: terms } of hits.recordings)
    found(`recording:${projectId}:${audioId}`, passage, terms, { seconds })
  for (const { itemId, unitId, projectId, type, question, options, prompts, at } of hits.questions) {
    const unit = all.get(`lesson:${unitId}`)
    if (!unit) continue
    all.set(`question:${itemId}`, {
      key: `question:${itemId}`,
      kind: "question",
      title: readableText(type === "cloze" ? clozeDisplayText(question) : question),
      where: unit.title,
      projectId,
      at,
      target: { type: "question", itemId, unitId, question: { type, question, options, prompts } },
    })
  }
  return [...all.values()]
}

/** What a result is called: its kind, except for a past paper. */
export function resultKind({ kind, target }: Pick<SearchEntry, "kind" | "target">): string {
  if (target.type === "exam" && target.pastPaper) return "Past paper"
  return SEARCH_KIND_NAMES[kind as SearchKind].one
}

/** A result's name, with the pages or slides that match. */
export function resultTitle({ title, target }: Pick<SearchEntry, "title" | "target">): string {
  const parts = target.type === "file" ? partsLabel(target) : ""
  return parts ? `${title}, ${parts}` : title
}

/** The words to carry to the page a result opens, so it can go to where they are. */
function wordsFor(entry: SearchEntry, query: SearchQuery): Record<string, string> {
  if (!query.terms.length) return {}
  // Found only by its name, so there is no place inside it to go to.
  const inside = entry.found?.length || (entry.text && wordsMatcher(query.terms)?.test(entry.text))
  return inside ? { words: query.text } : {}
}

/** Where a result opens, at the place that matched. */
export function resultHref(entry: SearchEntry, query: SearchQuery): string {
  const { target } = entry
  const project = `/projects/${encodeURIComponent(entry.projectId ?? "")}`
  /** Writes an address with only the parts that are set. */
  const at = (path: string, parts: Record<string, string | undefined> = {}): string => {
    const search = new URLSearchParams(Object.entries(parts).flatMap(([name, value]) => (value ? [[name, value]] : [])))
    return search.size ? `${path}?${search}` : path
  }
  switch (target.type) {
    case "project":
      return project
    case "lesson":
      // Found by its name, it opens where the learner left off.
      return at(`${project}/learn/${target.unitId}`, entry.found?.length ? wordsFor(entry, query) : {})
    case "section":
      return at(`${project}/learn/${target.unitId}`, { section: target.sectionId, ...wordsFor(entry, query) })
    case "card":
      return at(`${project}/learn/${target.unitId}`, { tab: "cards", card: target.card.front.slice(0, 300) })
    case "question":
      return at(`${project}/practice/drill`, { unit: target.unitId, question: target.itemId })
    case "exam":
      return `${project}/practice/exam/${target.paperId}`
    case "lab":
      return `${project}/labs/${target.labId}`
    case "recording":
      return at(`${project}/listen/${target.audioId}`, {
        // Rounded up, since any earlier is still in the line before.
        at: target.seconds === undefined ? undefined : String(Math.ceil(target.seconds * 100) / 100),
      })
    case "file":
      return at(`${project}/sources/${target.sourceId}`, {
        page: target.parts?.length ? String(target.parts[0]) : undefined,
        ...wordsFor(entry, query),
      })
    case "chat":
      return at("/chat", {
        chatId: target.chatId,
        message: target.messageId,
        ...(target.messageId ? wordsFor(entry, query) : {}),
        // Tells a link followed again from the chat page's own address, which changes as chats are switched.
        from: "search",
      })
    case "setting": {
      const setting = settingById(target.id)
      return setting ? settingHref(setting) : "/settings"
    }
    case "guide":
      return `/guide?section=${target.id}`
  }
}
