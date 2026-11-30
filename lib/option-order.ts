/**
 * Deterministic option shuffling shared by quiz parsing (`lib/interactive-blocks.ts`), exam
 * papers (`lib/exam.ts`) and the Convex queries that serve saved question cards.
 *
 * Models usually write a choice question's correct option first, so options shown in written
 * order give the answer away. Everything here is seeded by text, so the browser, the server and
 * Convex all show a question's options in the same order. It has no imports so Convex can bundle
 * it cheaply.
 */

/** A choice option as quizzes and saved cards store it. */
export type ChoiceOption = { id: string; text: string }

/**
 * Hashes text to a 32-bit seed (FNV-1a).
 * @param text Text to hash.
 * @returns An unsigned 32-bit integer.
 */
function seedFrom(text: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/**
 * Fisher–Yates shuffle driven by a Mulberry32 generator seeded from text, so the same items
 * and seed always give the same order.
 * @param items Items to shuffle; not modified.
 * @param seedText Text that fixes the permutation.
 * @returns A new array; every order, including the original, is possible.
 */
export function seededShuffle<T>(items: readonly T[], seedText: string): T[] {
  const result = [...items]
  let state = seedFrom(seedText) || 1
  /** Mulberry32 step returning a float in [0, 1). */
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(next() * (index + 1))
    ;[result[index], result[swap]] = [result[swap], result[index]]
  }
  return result
}

/**
 * Option wording that only makes sense in a fixed position: "All of the above", "All the
 * above", "Options A and C", "A, B and C", "Neither A nor B". Case-insensitive, as options are
 * short and rarely use a lone letter for anything else.
 */
const POSITIONAL_OPTION_PATTERNS: readonly RegExp[] = [
  /\b(all|none|both|neither|any|each)( of)?( the)? (above|below|following|preceding|previous|these|those|options|answers|choices)\b/i,
  /\b(options?|answers?|choices?)\s+\(?[a-f]\)?(\s*(,|and|or|&|nor)\s*(and\s+|or\s+)?\(?[a-f]\)?)*(?![a-z0-9])/i,
  /^\s*(both|neither|only|all of)?\s*\(?[a-f]\)?(\s*(,|and|or|&|nor)\s*(and\s+|or\s+)?\(?[a-f]\)?)+\s*(only)?\s*[.)]?\s*$/i,
]

/**
 * Wording that names an option by letter: "Option A is correct", "answer (B)", "C is wrong",
 * "The answer is A." Case-sensitive on the letter so ordinary words such as "a" don't match.
 * Tested on text with Markdown emphasis removed, so "**A** is correct" counts too.
 */
const LETTER_REFERENCE_PATTERNS: readonly RegExp[] = [
  /\b(?:[Oo]ptions?|[Aa]nswers?|[Cc]hoices?)\s+\(?[A-F]\)?(?![A-Za-z0-9])/,
  /\(\s*[A-F]\s*\)/,
  /(?:^|[\s"'])[A-F] (?:is|was) (?:the )?(?:correct|incorrect|right|wrong|answer|best|true|false)\b/,
  /\b(?:[Aa]nswer|[Oo]ption|[Cc]hoice)(?: is| was)?\s*:?\s*\(?[A-F]\)?(?=\s*(?:[.,;:!)]|$)|\s+(?:because|since|as)\b)/,
]

/**
 * Wording that names an option by where it sits: "the first option", "the last answer",
 * "the options above". Case-insensitive.
 */
const ORDINAL_REFERENCE_PATTERNS: readonly RegExp[] = [
  /\b(?:first|second|third|fourth|fifth|sixth|last|final|previous|preceding)\s+(?:options?|answers?|choices?)\b/i,
  /\b(?:options?|answers?|choices?)\s+(?:above|below)\b/i,
  /\b(?:above|below)\s+(?:options?|answers?|choices?)\b/i,
]

/**
 * Says whether any option refers to other options by position or letter, so shuffling would
 * change its meaning.
 * @param texts Option texts.
 * @returns True when one or more options are positional.
 */
export function hasPositionalOption(texts: readonly string[]): boolean {
  return texts.some((text) => POSITIONAL_OPTION_PATTERNS.some((pattern) => pattern.test(text)))
}

/**
 * Says whether a question or explanation names options by letter or position, which would point
 * at the wrong option once they are shuffled. Questions and explanations written before options
 * were shuffled often do.
 * @param text Question or explanation text, if any.
 * @returns True when the text refers to an option by letter or position.
 */
export function refersToOptionPositions(text: string | undefined): boolean {
  if (!text) return false
  // "**A** is correct" and "_A_" read as a plain letter once emphasis is gone.
  const plain = text.replace(/[*_`]/g, "")
  return (
    LETTER_REFERENCE_PATTERNS.some((pattern) => pattern.test(plain)) ||
    ORDINAL_REFERENCE_PATTERNS.some((pattern) => pattern.test(plain))
  )
}

/**
 * Orders single-choice or multiple-answer options for display.
 *
 * Ids are expected in written order ("a" is the first option written) and are never changed,
 * so recorded answers and stored answer keys keep pointing at the same text. The display order
 * depends only on the seed and the set of option texts, not the order they arrive in, so
 * reordering already-shuffled options gives the same result. Questions with an option such as
 * "All of the above" or "A and B", or whose question or explanation names options by letter or
 * position ("option B", "the first option"), are returned unchanged, so callers pass those in
 * written order.
 * @param options Options with ids in written order, in any arrangement.
 * @param question The full question. It seeds the order and is checked for position references.
 * @param explanation The question's explanation, checked for position references.
 * @returns The same options in display order.
 */
export function shuffleChoiceOptions<T extends ChoiceOption>(
  options: readonly T[],
  question: string,
  explanation?: string
): T[] {
  if (
    hasPositionalOption(options.map((option) => option.text)) ||
    refersToOptionPositions(question) ||
    refersToOptionPositions(explanation)
  )
    return [...options]
  const byText = [...options].sort((left, right) =>
    left.text < right.text ? -1 : left.text > right.text ? 1 : 0
  )
  return seededShuffle(byText, [question, ...byText.map((option) => option.text)].join("\n"))
}

/** The fields of a saved question card that decide its option order. */
export type SavedCard<T extends ChoiceOption> = {
  type: string
  options?: readonly T[]
  question?: string
  /** The card's explanation (a learning item's `body`). */
  body?: string
}

/**
 * Orders a saved question card's options for display. Cards saved before options were
 * shuffled still hold them in written order, so every Convex query that serves a card's
 * options (feed, review, drill, study session, chat context) passes them through here; for
 * cards saved since, it gives the same order the quiz parser did. Ordering and matching
 * cards are shuffled when parsed and returned unchanged.
 * @param card The saved card.
 * @returns Options in display order, or `undefined` when there are none.
 */
export function cardOptionsForDisplay<T extends ChoiceOption>(card: SavedCard<T>): T[] | undefined {
  if (!card.options) return undefined
  if (card.type !== "single-choice" && card.type !== "multiple-answer") return [...card.options]
  return shuffleChoiceOptions(card.options, card.question ?? "", card.body)
}

/**
 * Puts options back in the order they were written, which their ids follow.
 * @param options Options with ids "a", "b", … in written order.
 * @returns A new array sorted by id.
 */
export function inWrittenOrder<T extends ChoiceOption>(options: readonly T[]): T[] {
  return [...options].sort((left, right) => left.id.localeCompare(right.id))
}
