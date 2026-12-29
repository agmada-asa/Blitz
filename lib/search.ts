/**
 * The rules of search: how what was typed is read, what matches it, and the
 * order results come in.
 *
 * Names are matched in the browser, against everything Blitz has listed, so
 * they show at once. Words inside lessons, files, chats, questions and
 * recordings are found by the server (`convex/search.ts` and the recordings
 * route) and joined to the same entries here, then everything is matched and
 * ranked together. This file has no state and no side effects; Convex and the
 * server import it too, so all three agree on what a match is.
 */

import type { QuizBlock } from "./interactive-blocks.ts"
import type { RefreshCard } from "./refresh.ts"

/** The kinds of result, in the order their filters show: the most used first. */
export const SEARCH_KINDS = [
  "lesson",
  "chat",
  "file",
  "card",
  "question",
  "exam",
  "recording",
  "lab",
  "project",
  "setting",
  "guide",
] as const

/** One kind of result. */
export type SearchKind = (typeof SEARCH_KINDS)[number]

/** What each kind is called on one result, and on its filter. */
export const SEARCH_KIND_NAMES: Record<SearchKind, { one: string; many: string }> = {
  lesson: { one: "Lesson", many: "Lessons" },
  chat: { one: "Chat", many: "Chats" },
  file: { one: "File", many: "Files" },
  card: { one: "Card", many: "Cards" },
  question: { one: "Question", many: "Questions" },
  exam: { one: "Mock exam", many: "Mock exams" },
  recording: { one: "Recording", many: "Recordings" },
  lab: { one: "Lab", many: "Labs" },
  project: { one: "Project", many: "Projects" },
  setting: { one: "Setting", many: "Settings" },
  guide: { one: "Guide", many: "Guide" },
}

/** A card as search lists it, without what only its deck needs. */
export type SearchCard = Omit<RefreshCard, "passage" | "citations">

/** A question as search shows it, without its answer. */
export type SearchQuestion = {
  type: QuizBlock["type"]
  /** Markdown; blanks are written as `{{1}}`. */
  question: string
  options: readonly { id: string; text: string }[]
  /** Matching only: the left-hand items. */
  prompts: readonly string[]
}

/** What a result opens and previews. */
export type SearchTarget =
  | { type: "lesson"; unitId: string }
  | { type: "section"; unitId: string; sectionId: string }
  | { type: "chat"; chatId: string; messageId?: string }
  | {
      type: "file"
      sourceId: string
      /** What its numbered parts are called, when it has any. */
      part?: "page" | "slide"
      /** The parts that match, in order. */
      parts?: number[]
    }
  | { type: "card"; unitId: string; card: SearchCard }
  | { type: "question"; itemId: string; unitId: string; question: SearchQuestion }
  | { type: "exam"; paperId: string; pastPaper: boolean }
  | { type: "recording"; audioId: string; seconds?: number }
  | { type: "lab"; labId: string }
  | { type: "project" }
  | { type: "setting"; id: string }
  | { type: "guide"; id: string }

/** Something that can be found. */
export type SearchEntry = {
  /** Identifies it, whichever search found it. */
  key: string
  kind: SearchKind
  title: string
  /** Where it is: its unit, project or tab. Empty when that says nothing. */
  where: string
  /** The project it is in. Missing for settings, the guide and chats outside projects. */
  projectId?: string
  /** When it was last used or added. */
  at: number
  /** Words in it besides its title: all of them, or the passage the server found. */
  text?: string
  /** Terms the server found in it that may fall outside `text`. */
  found?: readonly string[]
  /** Other words for it, matched as its title but never shown. */
  keywords?: string
  target: SearchTarget
}

/** An entry that matches, ready to show. */
export type SearchResult = {
  entry: SearchEntry
  score: number
  /** Whether its title has a word that was searched for. */
  inTitle: boolean
}

/** What was typed, read. */
export type SearchQuery = {
  /** The words as typed, trimmed. */
  text: string
  /** The words to look for, shortened to match their other endings. */
  terms: readonly string[]
  /** The kind asked for by name, as in "structure cards". */
  kind: SearchKind | null
  /** Whether it reads as a question, which Blitz is offered first for. */
  question: boolean
}

/** What the results are narrowed to. */
export type SearchFilters = { kind: SearchKind | null; projectId: string | null }

/** Longest search that is read; the rest is ignored. */
export const MAX_SEARCH_LENGTH = 400

/** Most words looked for at once. */
const MAX_TERMS = 10

/** Most results listed. */
export const MAX_SEARCH_RESULTS = 120

/** Rows shown before anything is typed, and how many of them can be one kind. */
const MAX_RECENT = 8
const MAX_RECENT_OF_KIND = 3

/** Words that name a kind, for a search such as "structure cards". */
const KIND_WORDS: Record<SearchKind, readonly string[]> = {
  lesson: ["lesson", "lessons", "unit", "units"],
  chat: ["chat", "chats"],
  file: ["file", "files", "source", "sources", "pdf", "slides"],
  card: ["card", "cards", "flashcard", "flashcards"],
  question: ["question", "questions"],
  exam: ["exam", "exams", "paper", "papers"],
  recording: ["recording", "recordings", "podcast", "podcasts", "audiobook"],
  lab: ["lab", "labs"],
  project: ["project", "projects", "module", "modules"],
  setting: ["setting", "settings"],
  guide: ["guide", "help"],
}
const KIND_OF_WORD = new Map(
  SEARCH_KINDS.flatMap((kind) => KIND_WORDS[kind].map((word) => [word, kind] as const))
)

/** Words that say nothing about what is being looked for. */
const STOP_WORDS = new Set(
  "a an the is are was were do does did of in on to for from with and or i my me it that this what why how when which who whom whose where can could should would will explain need needs have has had be been between about tell show find".split(
    " "
  )
)

/** Writing systems without spaces, where a match can start inside a run of letters. */
const SPACELESS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}]/u

/** How much each type counts for before its words are looked at. */
const WEIGHTS: Record<SearchTarget["type"], number> = {
  project: 4,
  setting: 3,
  section: 2.6,
  lesson: 2.4,
  chat: 1.8,
  file: 1.5,
  lab: 1.4,
  recording: 1.4,
  card: 1,
  exam: 1,
  guide: 0.6,
  question: 0.4,
}

/** What a word in the title is worth. A question or card's title is its whole text, so it is worth less. */
const TITLE_WORTH: Partial<Record<SearchTarget["type"], number>> = { question: 4, card: 6 }

/** Cuts a word's ending, so "structures" also finds "structure" and "structured". */
export function searchStem(word: string): string {
  if (word.length > 5) {
    for (const [ending, least] of [
      [/(?:ization|isation|izing|ising|ized|ised|ize|ise)$/, 5],
      [/(?:ing|(?<!e)ed|es)$/, 4],
    ] as const) {
      const cut = word.replace(ending, "")
      if (cut !== word && cut.length >= least) return cut
    }
  }
  return word.length > 3 && /[^siu]s$/.test(word) ? word.slice(0, -1) : word
}

/** Splits text into the words that can be searched for, in lower case. */
function wordsOf(text: string): string[] {
  return (text.toLowerCase().replace(/[‘’]/g, "'").match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}+#']*|[∀∃∑∫√≤≥≠]/gu) ?? []).map(
    (word) => word.replace(/'+$/, "")
  )
}

/** Whether what was typed reads as a question, or as something to be explained. */
export function readsAsQuestion(text: string): boolean {
  const line = text.trim()
  return (
    /\S\s*\?$/.test(line) ||
    /^(?:why|how|what|when|which|who|where|explain|compare|does|do|is|are|can|should)\b.*\s\S+\s\S+/iu.test(line)
  )
}

/** Reads what was typed. */
export function readSearch(input: string): SearchQuery {
  const text = input.slice(0, MAX_SEARCH_LENGTH).replace(/\s+/g, " ").trim()
  const question = readsAsQuestion(text)
  let words = wordsOf(text)
  let kind: SearchKind | null = null
  if (words.length > 1 && !question)
    for (const at of [words.length - 1, 0]) {
      const named = KIND_OF_WORD.get(words[at])
      if (!named) continue
      kind = named
      words = words.filter((_, index) => index !== at)
      break
    }
  const telling = words.filter((word) => !STOP_WORDS.has(word))
  const terms = [...new Set((telling.length ? telling : words).map(searchStem))].slice(0, MAX_TERMS)
  return { text, terms, kind, question }
}

/** The same search without taking a word as naming a kind, for when that finds nothing. */
export function withoutKind(query: SearchQuery): SearchQuery {
  if (!query.kind) return query
  const terms = [...new Set(wordsOf(query.text).filter((word) => !STOP_WORDS.has(word)).map(searchStem))]
  return { ...query, kind: null, terms: terms.slice(0, MAX_TERMS) }
}

/** What was typed without the word that named a kind, once a filter does that instead. */
export function withoutKindWord({ text, kind }: Pick<SearchQuery, "text" | "kind">): string {
  if (!kind) return text
  const words = text.split(" ")
  // The last word is read before the first, as `readSearch` does.
  const last = wordsOf(words.at(-1) ?? "").some((word) => KIND_OF_WORD.get(word) === kind)
  return (last ? words.slice(0, -1) : words.slice(1)).join(" ")
}

/** Writes a term for a regular expression, taking either kind of apostrophe. */
function termSource(term: string): string {
  // `#` is left alone: escaping a character that needs none is an error in a Unicode expression.
  const letters = term.replace(/[+.*?^${}()|[\]\\]/g, "\\$&").replace(/'/g, "['’]")
  return SPACELESS.test(term) ? letters : `(?<![\\p{L}\\p{N}])${letters}`
}

/** Finds a term where a word starts with it. */
export function termTest(term: string): RegExp {
  return new RegExp(termSource(term), "iu")
}

/** Finds every whole word that starts with one of the terms, or null when there are none. */
export function wordsMatcher(terms: readonly string[]): RegExp | null {
  if (!terms.length) return null
  // The longest first, so a term isn't cut short by one it starts with.
  const longest = [...terms].sort((a, b) => b.length - a.length)
  return new RegExp(`(?:${longest.map(termSource).join("|")})[\\p{L}\\p{N}\\p{M}]*`, "giu")
}

/** Finds the words a search result's link carries, on the page it opens. */
export function linkedWordsMatcher(words: string | null | undefined): RegExp | null {
  return words ? wordsMatcher(readSearch(words).terms) : null
}

/** One stretch of text, and whether it is a word that was searched for. */
export type MarkedText = { text: string; hit: boolean }

/** Splits text into the words searched for and what is between them. */
export function markText(text: string, terms: readonly string[]): MarkedText[] {
  const matcher = wordsMatcher(terms)
  if (!matcher || !text) return text ? [{ text, hit: false }] : []
  const parts: MarkedText[] = []
  let from = 0
  for (const match of text.matchAll(matcher)) {
    if (!match[0]) continue
    if (match.index > from) parts.push({ text: text.slice(from, match.index), hit: false })
    from = match.index + match[0].length
    parts.push({ text: match[0], hit: true })
  }
  if (from < text.length) parts.push({ text: text.slice(from), hit: false })
  return parts
}

/**
 * Cuts text down to the part around the words searched for: the stretch with
 * the most different ones in it, or the start when none are.
 * @param before - How much to keep before the first of them.
 * @param length - Most characters to return, besides the ellipsis at either end.
 */
export function passageAround(text: string, terms: readonly string[], before = 36, length = 190): string {
  const line = text.replace(/\s+/g, " ").trim()
  const spots = terms
    .flatMap((term, index) =>
      [...line.matchAll(new RegExp(termSource(term), "giu"))].slice(0, 40).map((match) => ({ at: match.index, index }))
    )
    .sort((a, b) => a.at - b.at)
  let best = 0
  let most = 0
  spots.forEach((spot, first) => {
    const within = new Set<number>()
    for (let next = first; next < spots.length && spots[next].at < spot.at + length - before; next += 1)
      within.add(spots[next].index)
    if (within.size > most) {
      most = within.size
      best = spot.at
    }
  })
  let from = Math.max(0, best - before)
  if (from) {
    // Starts on a whole word, unless the text has no spaces to start after.
    const space = line.indexOf(" ", from)
    from = space >= 0 && space < best ? space + 1 : best
  }
  let to = Math.min(line.length, from + length)
  if (to < line.length) {
    const space = line.lastIndexOf(" ", to)
    if (space > best) to = space
  }
  // Never half of a character that takes two units.
  if (/[\uDC00-\uDFFF]/.test(line[from] ?? "")) from += 1
  if (/[\uD800-\uDBFF]/.test(line[to - 1] ?? "")) to -= 1
  return `${from ? "…" : ""}${line.slice(from, to)}${to < line.length ? "…" : ""}`
}

/**
 * How many of the words something has to have. A question is written in more
 * words than it is about, so half are enough.
 */
export function termsNeeded(query: Pick<SearchQuery, "terms" | "question">): number {
  return query.question ? Math.ceil(query.terms.length / 2) : query.terms.length
}

/** Finds what matches and scores it: a word in a title counts for more than one in the text. */
function matching(entries: readonly SearchEntry[], query: SearchQuery): SearchResult[] {
  if (!query.terms.length) return []
  const tests = query.terms.map((term) => ({ term, test: termTest(term) }))
  const read = entries.map((entry) => ({
    entry,
    places: tests.map(({ term, test }) =>
      test.test(entry.title)
        ? "title"
        : entry.keywords && test.test(entry.keywords)
          ? "keywords"
          : (entry.text && test.test(entry.text)) || entry.found?.includes(term)
            ? "text"
            : null
    ),
  }))
  // With several words, a rare one says more than a common one.
  const worth = tests.map((_, index) =>
    tests.length > 1
      ? Math.log((entries.length + 1) / (1 + read.filter(({ places }) => places[index]).length)) / 5 + 0.1
      : 1
  )
  const needed = termsNeeded(query)
  const start = query.text.toLowerCase()
  const results: SearchResult[] = []
  for (const { entry, places } of read) {
    const hits = places.filter(Boolean).length
    if (hits < needed) continue
    let title = 0
    let text = 0
    places.forEach((place, index) => {
      if (place === "text") text += worth[index]
      else if (place) title += worth[index] * (place === "keywords" ? 0.6 : 1)
    })
    const { type } = entry.target
    const parts = entry.target.type === "file" ? (entry.target.parts?.length ?? 0) : 0
    results.push({
      entry,
      inTitle: places.includes("title"),
      score:
        (hits < tests.length ? 0.4 : 1) * title * (TITLE_WORTH[type] ?? 10) +
        text * 4 +
        WEIGHTS[type] +
        Math.min(4, parts) +
        (entry.title.toLowerCase().startsWith(start) ? 4 : 0),
    })
  }
  // The newer of two equal matches is likelier to be the one wanted.
  return results.sort((a, b) => b.score - a.score || b.entry.at - a.entry.at)
}

/** Lets each kind have two results before any has more, so one kind can't fill the list. */
function mixed(results: readonly SearchResult[]): SearchResult[] {
  const counts = new Map<SearchKind, number>()
  const first: SearchResult[] = []
  const rest: SearchResult[] = []
  for (const result of results) {
    const count = (counts.get(result.entry.kind) ?? 0) + 1
    counts.set(result.entry.kind, count)
    ;(count <= 2 ? first : rest).push(result)
  }
  return [...first, ...rest]
}

/** Lists what was used last, no more than a few of each kind. */
function recent(entries: readonly SearchEntry[]): SearchEntry[] {
  const counts = new Map<SearchKind, number>()
  return entries
    .filter(({ kind, at }) => at > 0 && !["card", "question", "project"].includes(kind))
    .sort((a, b) => b.at - a.at)
    .filter(({ kind, target }) => {
      if (target.type === "section") return false
      const count = (counts.get(kind) ?? 0) + 1
      counts.set(kind, count)
      return count <= MAX_RECENT_OF_KIND
    })
    .slice(0, MAX_RECENT)
}

/** What a search found, with what it can be narrowed to. */
export type SearchFound = {
  results: SearchResult[]
  /** Whether the results are only what was used last, since nothing was asked for. */
  recent: boolean
  /** Kinds with a result in the chosen project, in filter order. */
  kinds: SearchKind[]
  /** Projects with a result of the chosen kind. */
  projectIds: Set<string>
  /** The search as it was used in the end. */
  query: SearchQuery
}

/**
 * Finds and orders everything that matches.
 *
 * @param entries - Everything there is to find, each key once.
 * @param asked - The search, from `readSearch`.
 * @param filters - What the learner narrowed the results to.
 */
export function searchEntries(
  entries: readonly SearchEntry[],
  asked: SearchQuery,
  filters: SearchFilters
): SearchFound {
  const plain = (list: readonly SearchEntry[]): SearchResult[] =>
    [...list].sort((a, b) => b.at - a.at).map((entry) => ({ entry, score: 0, inTitle: false }))
  let query = asked
  let matches = query.text ? matching(entries, query) : plain(entries)
  if (query.kind) {
    const named = matches.filter(({ entry }) => entry.kind === query.kind)
    if (named.length) matches = named
    else {
      query = withoutKind(query)
      matches = matching(entries, query)
    }
  }
  const inProject = matches.filter(({ entry }) => !filters.projectId || entry.projectId === filters.projectId)
  const ofKind = matches.filter(({ entry }) => !filters.kind || entry.kind === filters.kind)
  const shown = inProject.filter(({ entry }) => !filters.kind || entry.kind === filters.kind)
  const isRecent = !query.text && !filters.kind && !filters.projectId
  const results = isRecent
    ? plain(recent(entries))
    : filters.kind || !query.text
      ? shown
      : mixed(shown)
  const kinds = new Set(inProject.map(({ entry }) => entry.kind))
  return {
    results: results.slice(0, MAX_SEARCH_RESULTS),
    recent: isRecent,
    kinds: SEARCH_KINDS.filter((kind) => kinds.has(kind)),
    projectIds: new Set(ofKind.flatMap(({ entry }) => (entry.projectId ? [entry.projectId] : []))),
    query,
  }
}

/** Names the parts of a file that match, such as "pages 2, 4, 11 and more". Empty without any. */
export function partsLabel(target: Extract<SearchTarget, { type: "file" }>): string {
  const { part, parts } = target
  if (!part || !parts?.length) return ""
  if (parts.length === 1) return `${part} ${parts[0]}`
  if (parts.length > 3) return `${part}s ${parts.slice(0, 3).join(", ")} and more`
  return `${part}s ${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`
}

/**
 * The words to give a full-text index for a search. It matches whole words,
 * and the start of the last one, so each term goes in with its usual endings.
 * Empty when the search is too short to look inside anything for.
 */
export function indexWords(query: Pick<SearchQuery, "text" | "terms">): string {
  const typed = wordsOf(query.text)
  const words = query.terms.flatMap((term) => {
    const whole = typed.filter((word) => searchStem(word) === term)
    return term.length > 1 ? [...whole, term, `${term}s`] : whole
  })
  // The last word may still be being typed, and only the last one matches by its start.
  const last = query.terms.at(-1)
  const list = [...new Set(words.filter((word) => word.length > 1 && word !== last))].slice(0, 14)
  if (last && last.length > 1) list.push(last)
  return list.join(" ")
}
