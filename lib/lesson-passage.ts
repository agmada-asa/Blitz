/**
 * Plain text rules for a passage quoted from a lesson or a chat reply: which
 * sentence a position falls in, how long a quote may be, and where a saved
 * quote sits in its text. Kept free of the DOM so the rules can be tested;
 * `lib/client/lesson-passage-dom.ts` applies them to what is on screen.
 */

import { cutText } from "./cut-text.ts"

/** Most characters of a quoted passage, matching what a saved annotation accepts. */
export const MAX_PASSAGE_CHARACTERS = 4_000

/** Characters of a quote's opening that are enough to place it when the rest differs. */
const QUOTE_OPENING_CHARACTERS = 30

/** Shortest quote, without its spaces, that may be placed by its opening alone. */
const MIN_CHARACTERS_FOR_OPENING = 20

/**
 * Reduces text to the characters a quote is matched on: no spaces, and plain
 * letters for styled ones, because a browser copies the `a` of a formula as 𝑎.
 *
 * @param text The text to reduce.
 * @returns The characters, and where each one's original starts and ends.
 */
function matchable(text: string): { packed: string; places: { start: number; end: number }[] } {
  let packed = ""
  const places: { start: number; end: number }[] = []
  let start = 0
  for (const character of text) {
    const end = start + character.length
    const plain = character.normalize("NFKC").replace(/\s+/g, "")
    packed += plain
    for (let index = 0; index < plain.length; index += 1) places.push({ start, end })
    start = end
  }
  return { packed, places }
}

/**
 * Finds a saved quote in the text it came from. Spaces and line breaks are
 * ignored, because a quote's differ from the page's, and capitals count only
 * when they tell two places apart.
 *
 * @param text The text to look in.
 * @param quote The quote to find.
 * @param options.byOpening Whether to settle for a long quote's opening words,
 *   for one whose end was cut or reads differently.
 * @param options.accepts Turns down a place the words match but the quote can't
 *   have come from, so the search goes on.
 * @returns Where the quote starts and ends in `text`, or null when it isn't there.
 */
export function findQuote(
  text: string,
  quote: string,
  {
    byOpening = false,
    accepts = () => true,
  }: { byOpening?: boolean; accepts?: (start: number, end: number) => boolean } = {}
): { start: number; end: number } | null {
  const { packed, places } = matchable(text)
  const target = matchable(quote).packed
  if (!target) return null
  if (byOpening && target.length <= MIN_CHARACTERS_FOR_OPENING) return null
  const wanted = byOpening ? target.slice(0, QUOTE_OPENING_CHARACTERS) : target
  for (const [within, sought] of [
    [packed, wanted],
    [packed.toLowerCase(), wanted.toLowerCase()],
  ]) {
    for (let at = within.indexOf(sought); at >= 0; at = within.indexOf(sought, at + 1)) {
      const last = Math.min(at + target.length, places.length) - 1
      const { start } = places[at]
      const { end } = places[last]
      if (accepts(start, end)) return { start, end }
    }
  }
  return null
}

/**
 * Tells whether a quote holds a formula as a browser copies it, in the italic
 * letters of MathML. Annotations saved before maths was kept as TeX do.
 */
export function hasCopiedMath(quote: string): boolean {
  return /[\u{1D400}-\u{1D7FF}\u210E]/u.test(quote)
}

/** Most characters of the surrounding lesson section sent with a question. */
export const MAX_LESSON_SECTION_CHARACTERS = 24_000

/** Message sent when the learner quotes a passage and asks nothing specific. */
export const EXPLAIN_PASSAGE_MESSAGE = "Explain this."

/** Label prefix of the lesson section attached to a side chat turn. */
export const LESSON_SECTION_LABEL_PREFIX = "Lesson section: "

/**
 * Finds the sentence around one position in a block of text.
 *
 * @param text The block's text.
 * @param offset A character position; values outside the text are clamped.
 * @returns The sentence's start and end, excluding surrounding whitespace.
 */
export function sentenceBoundsAt(
  text: string,
  offset: number
): { start: number; end: number } {
  const position = Math.max(0, Math.min(offset, Math.max(0, text.length - 1)))
  const segmenter = new Intl.Segmenter("en", { granularity: "sentence" })
  let start = 0
  let end = text.length
  for (const part of segmenter.segment(text)) {
    const partEnd = part.index + part.segment.length
    if (position < partEnd) {
      start = part.index
      end = partEnd
      break
    }
  }
  // Whitespace between sentences belongs to neither of them.
  while (start < end && /\s/.test(text[start])) start += 1
  while (end > start && /\s/.test(text[end - 1])) end -= 1
  return { start, end }
}

/** Words too common to say what a phrase is about. */
const COMMON_WORDS = new Set(["a", "an", "and", "as", "at", "by", "for", "from", "in", "is", "of", "on", "or", "the", "to", "vs", "with"])

/** Share of a phrase's words a passage needs before it counts as being about the phrase. */
const ENOUGH_WORDS = 0.6

/** Splits text into lower-case words, dropping punctuation and a plural `s`. */
function plainWords(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map((word) =>
    word.length > 3 ? word.replace(/s$/, "") : word
  )
}

/**
 * Picks the passage a phrase, such as a question's topic, is most about.
 *
 * @param passages Blocks of lesson text, in reading order.
 * @param phrase What to look for.
 * @returns The position of the first block holding the whole phrase, otherwise
 *   of the one sharing most of its words, or -1 when none shares enough.
 */
export function findPhrase(passages: readonly string[], phrase: string): number {
  const wanted = plainWords(phrase)
  if (!wanted.length) return -1
  const whole = ` ${wanted.join(" ")} `
  const read = passages.map(plainWords)
  const exact = read.findIndex((words) => ` ${words.join(" ")} `.includes(whole))
  if (exact >= 0) return exact
  const telling = new Set(wanted.filter((word) => !COMMON_WORDS.has(word)))
  if (!telling.size) return -1
  let best = -1
  let bestShare = 0
  read.forEach((words, index) => {
    const share = new Set(words.filter((word) => telling.has(word))).size / telling.size
    if (share >= ENOUGH_WORDS && share > bestShare) {
      best = index
      bestShare = share
    }
  })
  return best
}

/**
 * Tidies captured lesson text for quoting: collapses runs of spaces and blank
 * lines, and cuts anything too long to save with a trailing ellipsis.
 *
 * @param text Text captured from the lesson.
 * @returns The quote, which is empty when the text held nothing readable.
 */
export function normalizePassage(text: string): string {
  const tidy = text
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim()
  return tidy.length > MAX_PASSAGE_CHARACTERS
    ? `${cutText(tidy, MAX_PASSAGE_CHARACTERS - 1).trimEnd()}…`
    : tidy
}
