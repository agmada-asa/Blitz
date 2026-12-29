/**
 * What a practice quiz can be asked for: how many questions, and which
 * strengths of topic. The Practice tab writes these into the quiz's address
 * and the quiz page reads them back, so both use this file. Dependency-free
 * so the Convex query can share the limit.
 */

import type { ConceptStrength } from "./drill.ts"

/** Topic strengths from strongest to newest, the order they are shown in. */
export const STRENGTHS: readonly ConceptStrength[] = ["strong", "learning", "weak", "new"]

/** Questions in a quiz unless the learner asks for another amount. */
export const DEFAULT_QUIZ_LENGTH = 10

/** Most questions in one quiz. */
export const MAX_QUIZ_LENGTH = 100

/** Amounts offered when there are enough questions for them. */
const QUIZ_LENGTHS = [DEFAULT_QUIZ_LENGTH, 15, 25, 50, MAX_QUIZ_LENGTH] as const

/** An amount the learner chose: a number, or every question there is. */
export type QuizLength = number | "all"

/**
 * Lists the amounts worth offering. Each is less than the questions there are,
 * and the last is all of them while one quiz can hold that many.
 * @param available Questions matching what the learner chose.
 * @returns The amounts, or none when there is nothing to choose between.
 */
export function quizLengths(available: number): QuizLength[] {
  if (available <= DEFAULT_QUIZ_LENGTH) return []
  if (available > MAX_QUIZ_LENGTH) return [...QUIZ_LENGTHS]
  return [...QUIZ_LENGTHS.filter((length) => length < available), "all"]
}

/**
 * Fits the amount the learner chose to the questions there are, so one of
 * `quizLengths` is always the chosen one.
 * @param wanted The amount last chosen, kept while the choice of topics changes.
 * @param available Questions matching what the learner chose.
 */
export function fitQuizLength(wanted: QuizLength, available: number): QuizLength {
  if (available > MAX_QUIZ_LENGTH) return wanted === "all" ? MAX_QUIZ_LENGTH : wanted
  return wanted === "all" || wanted >= available ? "all" : wanted
}

/**
 * Works out how many questions a quiz asks, which its button says and its
 * address holds.
 * @param wanted The amount last chosen.
 * @param available Questions matching what the learner chose.
 */
export function quizSize(wanted: QuizLength, available: number): number {
  return Math.min(available, wanted === "all" ? MAX_QUIZ_LENGTH : wanted)
}

/** What a quiz's address asks for. */
export type QuizChoice = {
  unitId?: string
  strengths?: readonly ConceptStrength[]
  /** Questions to ask. It holds even when more are written before the quiz starts, or is done again. */
  length?: number
}

/**
 * Writes the address of a quiz, leaving out whatever is the default.
 * @param base Address of a quiz over the whole project.
 */
export function quizHref(base: string, { unitId, strengths, length = DEFAULT_QUIZ_LENGTH }: QuizChoice): string {
  const query = [
    unitId ? `unit=${encodeURIComponent(unitId)}` : "",
    strengths?.length ? `strength=${strengths.join(",")}` : "",
    length === DEFAULT_QUIZ_LENGTH ? "" : `count=${length}`,
  ].filter(Boolean)
  return query.length ? `${base}?${query.join("&")}` : base
}

/**
 * Reads the strengths in a quiz's address, in the order they are shown and
 * without repeats. Words that aren't strengths are dropped.
 * @param value The `strength` parameter; one that is repeated arrives as an array.
 * @returns The strengths, or undefined when none is named.
 */
export function quizStrengthsFrom(value: string | string[] | undefined): ConceptStrength[] | undefined {
  const named = new Set([value ?? ""].flat().flatMap((list) => list.split(",")).map((word) => word.trim()))
  const strengths = STRENGTHS.filter((strength) => named.has(strength))
  return strengths.length ? strengths : undefined
}

/**
 * Reads the number of questions in a quiz's address, up to the most one holds.
 * @param value The `count` parameter; one that is repeated arrives as an array.
 * @returns The default amount when it isn't a whole number above zero.
 */
export function quizLengthFrom(value: string | string[] | undefined): number {
  const text = [value ?? ""].flat()[0]?.trim() ?? ""
  const count = /^\d{1,9}$/.test(text) ? Number(text) : 0
  return count ? Math.min(count, MAX_QUIZ_LENGTH) : DEFAULT_QUIZ_LENGTH
}
