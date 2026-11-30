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

/** Option wording that only makes sense in a fixed position, such as "All of the above". */
const POSITIONAL_OPTION_PATTERNS: readonly RegExp[] = [
  /\b(all|none|both|neither|any|each) of (the )?(above|below|following|preceding|previous|these|those|options|answers)\b/i,
  /\b(options?|answers?|choices?)\s+\(?[a-f]\)?(\s*(,|and|or|&)\s*\(?[a-f]\)?)*\b/i,
  /^\s*(both|neither|only)?\s*\(?[a-f]\)?\s*(,|and|or|&)\s*\(?[a-f]\)?\s*(only)?\s*[.)]?\s*$/i,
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
 * Orders single-choice or multiple-answer options for display.
 *
 * Ids are expected in written order ("a" is the first option written) and are never changed,
 * so recorded answers and stored answer keys keep pointing at the same text. The display order
 * depends only on the seed and the set of option texts, not the order they arrive in, so
 * reordering already-shuffled options gives the same result. Questions with an option such as
 * "All of the above" or "A and B" are returned unchanged, so callers pass those in written
 * order.
 * @param options Options with ids in written order, in any arrangement.
 * @param seedText Text that tells questions apart, normally the full question.
 * @returns The same options in display order.
 */
export function shuffleChoiceOptions<T extends ChoiceOption>(
  options: readonly T[],
  seedText: string
): T[] {
  if (hasPositionalOption(options.map((option) => option.text))) return [...options]
  const byText = [...options].sort((left, right) =>
    left.text < right.text ? -1 : left.text > right.text ? 1 : 0
  )
  return seededShuffle(byText, [seedText, ...byText.map((option) => option.text)].join("\n"))
}

/**
 * Orders a saved question card's options for display. Cards saved before options were
 * shuffled still hold them in written order, so Convex queries that serve cards pass them
 * through here; for cards saved since, it gives the same order the quiz parser did.
 * Ordering and matching cards are shuffled when parsed and returned unchanged.
 * @param type The card's question type.
 * @param options Stored options, if any.
 * @param question The card's question, used as the seed.
 * @returns Options in display order, or `undefined` when there are none.
 */
export function cardOptionsForDisplay<T extends ChoiceOption>(
  type: string,
  options: readonly T[] | undefined,
  question: string | undefined
): T[] | undefined {
  if (!options) return undefined
  if (type !== "single-choice" && type !== "multiple-answer") return [...options]
  return shuffleChoiceOptions(options, question ?? "")
}

/**
 * Puts options back in the order they were written, which their ids follow.
 * @param options Options with ids "a", "b", … in written order.
 * @returns A new array sorted by id.
 */
export function inWrittenOrder<T extends ChoiceOption>(options: readonly T[]): T[] {
  return [...options].sort((left, right) => left.id.localeCompare(right.id))
}
