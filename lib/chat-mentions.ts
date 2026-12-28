/**
 * The rules of @ mentions in chat, for the browser and the server.
 *
 * A mention names something in Blitz: a lesson, file, lab, recording, chat or
 * project. The message keeps it as plain text, `@` and its name, so titles,
 * exports and every AI provider read it as it is; what it points at travels
 * beside the message. This file finds mentions in text, finds the one being
 * typed, and ranks what it could be. It has no state and no side effects.
 */

/** The kinds of thing that can be mentioned. */
export const MENTION_TYPES = ["lesson", "file", "lab", "recording", "chat", "project"] as const

/** One kind of thing that can be mentioned. */
export type MentionType = (typeof MENTION_TYPES)[number]

/** What each kind is called on screen. */
export const MENTION_KINDS: Record<MentionType, string> = {
  lesson: "Lesson",
  file: "File",
  lab: "Lab",
  recording: "Recording",
  chat: "Chat",
  project: "Project",
}

/** Something mentioned in a message. */
export type ChatMention = {
  type: MentionType
  /** Its ID. A recording's is only unique within its project. */
  id: string
  /** What follows the `@` in the message. */
  label: string
  /** The project it is in. Missing for a chat outside every project. */
  projectId?: string
}

/** Something that can be mentioned, as the list shows it. */
export type MentionOption = ChatMention & {
  /** Where it is: a file's unit, otherwise the project's title. Empty for a project. */
  where: string
  /** The unit it belongs to, or is, so things from one lesson sort together. */
  unitId?: string
  /** When it was last used or added, newest first when nothing is typed. */
  at: number
}

/** Most different things one message can mention. */
export const MAX_MENTIONS = 8

/** Longest name put in a message. A longer one ends in an ellipsis. */
export const MAX_MENTION_LABEL = 80

/** Longest text after an `@` that is still taken as a search. */
const MAX_MENTION_QUERY = 40

/** Rows shown before anything is typed, and how many of them can be one kind. */
const MAX_RECENT = 8
const MAX_RECENT_OF_KIND = 3

/** Rows shown for a search. */
const MAX_FOUND = 30

/** Words that ask for one kind, matched from their third letter on. */
const KIND_WORDS: Record<MentionType, readonly string[]> = {
  lesson: ["lessons", "units"],
  file: ["files", "sources"],
  lab: ["labs"],
  recording: ["recordings", "podcasts", "audiobooks"],
  chat: ["chats"],
  project: ["projects", "modules"],
}

/** Identifies what a mention points at, whatever it is called. */
export function mentionKey({ type, id, projectId }: Pick<ChatMention, "type" | "id" | "projectId">): string {
  // Only a recording needs its project; the rest have IDs of their own.
  return type === "recording" ? `${type}:${projectId ?? ""}:${id}` : `${type}:${id}`
}

/** Fits a title on one line of a message, cutting a very long one. */
export function mentionLabel(title: string): string {
  const line = title.replace(/\s+/g, " ").trim()
  const characters = [...line]
  if (characters.length <= MAX_MENTION_LABEL) return line
  return `${characters.slice(0, MAX_MENTION_LABEL - 1).join("").trimEnd()}…`
}

/** A letter, digit or combining mark, which would make a name part of a longer word. */
const WORD = /[\p{L}\p{N}\p{M}_]/u

/** Whether an `@` at this position could start a mention, rather than sit inside an email address. */
function opensMention(text: string, at: number): boolean {
  return text[at] === "@" && (at === 0 || /[\s([{"'“‘]/.test(text[at - 1]))
}

/** One stretch of a message: plain text, or a mention with its `@`. */
export type MentionSegment<Mention> = { text: string; mention?: Mention }

/**
 * Splits a message into plain text and the mentions in it. Where one name
 * starts another, as "Week 1" does "Week 1 notes", the longer one wins.
 *
 * @param mentions - What the message may mention; ones whose name isn't in it are ignored.
 * @returns The whole text in order, with no empty stretches.
 */
export function splitMentions<Mention extends { label: string }>(
  text: string,
  mentions: readonly Mention[]
): MentionSegment<Mention>[] {
  if (!mentions.length || !text.includes("@")) return text ? [{ text }] : []
  const longestFirst = [...mentions].sort((a, b) => b.label.length - a.label.length)
  const segments: MentionSegment<Mention>[] = []
  let plainFrom = 0
  for (let at = text.indexOf("@"); at >= 0; at = text.indexOf("@", at + 1)) {
    if (at < plainFrom || !opensMention(text, at)) continue
    const mention = longestFirst.find(({ label }) => {
      if (!label || !text.startsWith(label, at + 1)) return false
      const next = String.fromCodePoint(text.codePointAt(at + 1 + label.length) ?? 32)
      return !WORD.test(next)
    })
    if (!mention) continue
    if (at > plainFrom) segments.push({ text: text.slice(plainFrom, at) })
    plainFrom = at + 1 + mention.label.length
    segments.push({ text: text.slice(at, plainFrom), mention })
  }
  if (plainFrom < text.length) segments.push({ text: text.slice(plainFrom) })
  return segments
}

/** Lists what a message mentions, each thing once, in the order it is named. */
export function mentionsIn<Mention extends ChatMention>(
  text: string,
  mentions: readonly Mention[]
): Mention[] {
  const found = new Map<string, Mention>()
  for (const { mention } of splitMentions(text, mentions))
    if (mention && !found.has(mentionKey(mention))) found.set(mentionKey(mention), mention)
  return [...found.values()]
}

/** A mention being typed. */
export type MentionQuery = {
  /** Where its `@` is. */
  start: number
  /** What has been typed after it, up to the cursor. */
  query: string
}

/**
 * Finds the mention being typed at the cursor.
 *
 * @param cursor - Position of the cursor in the text.
 * @param mentions - Mentions already in the text, which aren't searched for again.
 * @returns Nothing when the cursor isn't after an `@` that could start one.
 */
export function mentionQueryAt(
  text: string,
  cursor: number,
  mentions: readonly { label: string }[]
): MentionQuery | undefined {
  const start = text.lastIndexOf("@", cursor - 1)
  if (start < 0 || cursor <= start || !opensMention(text, start)) return undefined
  const query = text.slice(start + 1, cursor)
  if (query.length > MAX_MENTION_QUERY || /^\s|\n/.test(query)) return undefined
  let from = 0
  for (const segment of splitMentions(text, mentions)) {
    // Finished, unless the cursor is back inside the name to change it.
    if (segment.mention && from === start && cursor >= from + segment.text.length) return undefined
    from += segment.text.length
  }
  return { start, query }
}

/**
 * Finds the mention that ends at the cursor, so one press of Backspace can
 * select all of it rather than break its name.
 */
export function mentionEndingAt(
  text: string,
  cursor: number,
  mentions: readonly { label: string }[]
): { start: number; end: number } | undefined {
  let start = 0
  for (const segment of splitMentions(text, mentions)) {
    const end = start + segment.text.length
    if (segment.mention && end === cursor) return { start, end }
    if (end >= cursor) return undefined
    start = end
  }
  return undefined
}

/** Finds the first place in a title where the search starts a word. */
function wordStart(title: string, needle: string): boolean {
  for (let at = title.indexOf(needle); at >= 0; at = title.indexOf(needle, at + 1))
    if (at === 0 || !WORD.test(title[at - 1])) return true
  return false
}

/** Scores how well an option's name or place matches a search; 0 is no match. */
function textScore({ label, where }: MentionOption, needle: string): number {
  const title = label.toLowerCase()
  if (title.startsWith(needle)) return 30
  if (wordStart(title, needle)) return 20
  if (title.includes(needle)) return 8
  const place = where.toLowerCase()
  if (place.includes(needle)) return 3
  const words = needle.split(" ")
  return words.length > 1 && words.every((word) => title.includes(word) || place.includes(word)) ? 2 : 0
}

/** Splits "lab linked" into the kind it asks for and the rest, when its first word is a kind. */
function kindAsked(needle: string): { types: MentionType[]; rest: string } | undefined {
  const [word, ...rest] = needle.split(" ")
  if (word.length < 3) return undefined
  const types = MENTION_TYPES.filter((type) => KIND_WORDS[type].some((kind) => kind.startsWith(word)))
  return types.length ? { types, rest: rest.join(" ") } : undefined
}

/** What the message is already about, whose things come first. */
export type MentionSurroundings = {
  /** The chat's own project. */
  projectId?: string
  /** What the message mentions so far. */
  mentioned: readonly (ChatMention & { unitId?: string })[]
}

/** Scores how close an option is to what the message is about. */
function nearness(option: MentionOption, { projectId, mentioned }: MentionSurroundings): number {
  if (option.unitId && mentioned.some(({ unitId }) => unitId === option.unitId)) return 15
  const near = option.projectId === projectId || mentioned.some((item) => item.projectId === option.projectId)
  return option.projectId && near ? 5 : 0
}

/**
 * Picks what to list for what has been typed after the `@`.
 *
 * With nothing typed it is what was used last, with a few of each kind so that
 * one busy kind doesn't fill the list. A search matches any part of a name,
 * the place it is in, and a kind: `lab` lists labs, `lab graph` the ones about
 * graphs. Things already mentioned come last, since a sentence can name one
 * twice, and are left out until something is typed.
 *
 * @returns The best first.
 */
export function findMentions(
  options: readonly MentionOption[],
  query: string,
  surroundings: MentionSurroundings
): MentionOption[] {
  const mentioned = new Set(surroundings.mentioned.map(mentionKey))
  const needle = query.replace(/\s+/g, " ").trim().toLowerCase()
  /** Orders by score, then the most recently used. */
  const ranked = (scored: { option: MentionOption; score: number }[]) =>
    scored
      .sort((a, b) => b.score - a.score || b.option.at - a.option.at)
      .map(({ option }) => option)

  if (!needle) {
    const shown = new Map<MentionType, number>()
    const left = options.filter((option) => !mentioned.has(mentionKey(option)))
    return ranked(left.map((option) => ({ option, score: nearness(option, surroundings) })))
      .filter(({ type }) => {
        const count = (shown.get(type) ?? 0) + 1
        shown.set(type, count)
        return count <= MAX_RECENT_OF_KIND
      })
      .slice(0, MAX_RECENT)
  }

  const kind = kindAsked(needle)
  return ranked(
    options.flatMap((option) => {
      let score = textScore(option, needle)
      if (kind?.types.includes(option.type)) {
        const rest = kind.rest ? textScore(option, kind.rest) : 1
        if (rest) score = Math.max(score, 40 + rest)
      }
      if (!score) return []
      if (mentioned.has(mentionKey(option))) return [{ option, score: score - 100 }]
      // A chat is often named after what it was about, which is more likely what is meant.
      const lesser = option.type === "chat" ? 0.5 : 0
      return [{ option, score: score + nearness(option, surroundings) - lesser }]
    })
  ).slice(0, MAX_FOUND)
}

/**
 * Names a mention so that its text can only mean one thing in its message.
 * When something else with the same name is already mentioned, the place it is
 * in goes after it, and then a number. Something named twice keeps its name.
 *
 * @param mentioned - What the message mentions already.
 */
export function distinctMention(
  option: MentionOption,
  mentioned: readonly ChatMention[]
): ChatMention {
  const { type, id, projectId } = option
  const taken = new Set(mentioned.map((item) => item.label))
  const name = mentionLabel(option.label)
  const placed = option.where ? `${name} (${mentionLabel(option.where)})` : name
  let label = taken.has(name) ? placed : name
  for (let number = 2; taken.has(label); number += 1) label = `${placed} ${number}`
  label = mentioned.find((item) => mentionKey(item) === mentionKey(option))?.label ?? label
  return { type, id, label, ...(projectId ? { projectId } : {}) }
}

/** The page something mentioned opens on. */
export function mentionHref({ type, id, projectId }: Omit<ChatMention, "label">): string | undefined {
  const part = encodeURIComponent(id)
  if (type === "chat") return `/chat?chatId=${part}`
  if (type === "project") return `/projects/${part}`
  if (!projectId) return undefined
  const page = { lesson: "learn", file: "sources", lab: "labs", recording: "listen" }[type]
  return `/projects/${encodeURIComponent(projectId)}/${page}/${part}`
}

/**
 * Reads the mentions sent with a message.
 *
 * @param value - Untrusted JSON; nothing at all means none.
 * @throws When one has the wrong shape, or there are more than `MAX_MENTIONS`.
 */
export function parseMentions(value: unknown): ChatMention[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error("Mentions are invalid")
  if (value.length > MAX_MENTIONS) throw new Error(`Mention at most ${MAX_MENTIONS} things in one message`)
  const mentions = value.map((item: unknown): ChatMention => {
    const { type, id, label, projectId } = (item ?? {}) as Record<string, unknown>
    if (
      !MENTION_TYPES.some((known) => known === type) ||
      typeof id !== "string" ||
      !/^[A-Za-z0-9_-]{1,200}$/.test(id) ||
      typeof label !== "string" ||
      !label.trim() ||
      label.length > 255 ||
      (projectId !== undefined && (typeof projectId !== "string" || !/^[A-Za-z0-9_-]{1,200}$/.test(projectId))) ||
      (type === "recording" && !projectId)
    )
      throw new Error("Mention is invalid")
    return {
      type: type as MentionType,
      id,
      label: label.trim(),
      ...(projectId ? { projectId: projectId as string } : {}),
    }
  })
  const seen = new Map(mentions.map((mention) => [mentionKey(mention), mention]))
  return [...seen.values()]
}
