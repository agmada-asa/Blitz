/**
 * Defines the interactive Markdown block protocol shared by model prompts, the server, and web renderers.
 *
 * Tutors and chat replies embed quizzes, step-by-step worked examples, graphs of functions and data,
 * sandboxed visualisations, and follow-up suggestions as fenced code blocks (```quiz, ```steps, ```graph,
 * ```viz, ```followups). This module
 * parses and validates those fences into normalized blocks, finds quizzes in stored messages for
 * server-side scoring, summarizes blocks for read-aloud, builds the sandboxed visualisation document,
 * and documents the protocol for model instructions. It has no React or browser dependencies so it can
 * run in route handlers and Node tests.
 */
import { lexer, type Token, type Tokens } from "marked"
import {
  countClozeBlanks,
  evaluateAnswer,
  type Question,
} from "./learning/core.ts"
import {
  compileExpression,
  ExpressionError,
  RESERVED_EXPRESSION_NAMES,
} from "./graph-expression.ts"
import { repairBrokenFenceClosers } from "./markdown.ts"

/** Fence languages that render as interactive blocks instead of code. */
export const INTERACTIVE_BLOCK_LANGUAGES = [
  "quiz",
  "steps",
  "graph",
  "viz",
  "followups",
] as const

/** One of the fence languages listed in `INTERACTIVE_BLOCK_LANGUAGES`. */
export type InteractiveBlockLanguage =
  (typeof INTERACTIVE_BLOCK_LANGUAGES)[number]

/** A quiz choice with a stable normalized id ("a", "b", … or "true" / "false"). */
export type QuizOption = { id: string; text: string }

/** Every quiz format. Choice formats submit option ids; the rest submit a list of strings. */
export type QuizType =
  | "single-choice"
  | "multiple-answer"
  | "true-false"
  | "cloze"
  | "ordering"
  | "matching"
  | "code-output"

/**
 * A validated quiz with normalized options. `correctOptionIds` always
 * references `options` ids: the correct set for choice questions, every id in
 * the correct order for ordering, and the matching id per prompt for matching.
 * Cloze and code output leave it empty and use `acceptedAnswers`.
 */
export type QuizBlock = {
  kind: "quiz"
  /** Model-assigned id, unique within a message, 1–64 characters of `[A-Za-z0-9_-]`. */
  id: string
  /** Concept the question checks, used for progress tracking. */
  concept: string
  type: QuizType
  /** Markdown prompt. Cloze prompts mark blanks as `{{1}}`, `{{2}}`, … */
  question: string
  /** Choices, ordering items in display order, or matching right-hand items. */
  options: QuizOption[]
  correctOptionIds: string[]
  /** Matching only: left-hand items, each answered with one option id. */
  prompts?: string[]
  /** Cloze: accepted answers per blank. Code output: one entry of accepted outputs. */
  acceptedAnswers?: string[][]
  /** Markdown explanation shown after answering; empty when the model gave none. */
  explanation: string
}

/** A worked example revealed one step at a time; step bodies are Markdown. */
export type StepsBlock = {
  kind: "steps"
  title?: string
  steps: Array<{ title?: string; body: string }>
}

/** Model-authored HTML that must only ever render inside a sandboxed iframe. */
export type VizBlock = { kind: "viz"; title?: string; html: string }

/** A slider the learner drags to change a named constant used by a graph's functions. */
export type GraphParam = {
  name: string
  label: string
  min: number
  max: number
  step: number
  value: number
}

/** A curve y = f(x). `expr` has been checked to parse using `x` and the graph's parameter names. */
export type GraphFunction = { label: string; expr: string; dashed: boolean }

/** A series of data points, drawn as joined points when `line` is true and as dots otherwise. */
export type GraphPoints = {
  label: string
  data: Array<[number, number]>
  line: boolean
}

/**
 * A graph of functions and data on one pair of axes, drawn natively rather than as model HTML. The
 * x range is always resolved; a missing y range is fitted to the curves and points when drawn.
 */
export type GraphBlock = {
  kind: "graph"
  title?: string
  x: { label?: string; min: number; max: number }
  y: { label?: string; min?: number; max?: number }
  functions: GraphFunction[]
  points: GraphPoints[]
  params: GraphParam[]
}

/** Suggested follow-up prompts the learner can send with one click. */
export type FollowupsBlock = { kind: "followups"; items: string[] }

/** Any validated interactive block. */
export type InteractiveBlock =
  QuizBlock | StepsBlock | GraphBlock | VizBlock | FollowupsBlock

/** Parse result; `error` explains the first validation failure for logs and debugging. */
export type ParsedInteractiveBlock =
  { ok: true; block: InteractiveBlock } | { ok: false; error: string }

/** Upper bound on raw `viz` HTML so a runaway reply cannot create an unbounded iframe document. */
export const VIZ_HTML_MAX_CHARS = 60_000

/** Limits that keep blocks readable and bounded; exported so prompts and tests agree with parsing. */
export const INTERACTIVE_BLOCK_LIMITS = {
  quizIdPattern: /^[A-Za-z0-9_-]{1,64}$/,
  conceptChars: 120,
  questionChars: 1000,
  optionChars: 1000,
  explanationChars: 2000,
  minOptions: 2,
  maxOptions: 6,
  maxSteps: 12,
  stepBodyChars: 4000,
  stepTitleChars: 200,
  titleChars: 200,
  maxFollowups: 4,
  followupChars: 120,
  minOrderItems: 3,
  maxOrderItems: 8,
  /** Two pairs still make an answerable question, so they are accepted; prompts ask for 3 to 6. */
  minPairs: 2,
  maxPairs: 6,
  maxMatchExtras: 2,
  maxBlanks: 6,
  maxAcceptedAnswers: 6,
  blankAnswerChars: 200,
  outputChars: 1000,
  /** Functions and point series together; matches the number of chart colours. */
  maxGraphSeries: 6,
  maxGraphParams: 4,
  maxGraphPoints: 500,
  graphLabelChars: 60,
  graphParamNamePattern: /^[A-Za-z][A-Za-z0-9_]{0,15}$/,
} as const

/**
 * Narrows a lowercase fence language to a supported interactive block language.
 * @param language First word of a fence info string, already lowercased by the caller.
 * @returns True when the fence should be parsed as an interactive block.
 */
export function isInteractiveBlockLanguage(
  language: string
): language is InteractiveBlockLanguage {
  return (INTERACTIVE_BLOCK_LANGUAGES as readonly string[]).includes(language)
}

/**
 * Splits a fence info string into its language (first word, lowercased) and optional title (the rest).
 * @param infoString Full info string, for example "viz Recursion tree".
 * @returns The language and a whitespace-collapsed title, or no title when nothing follows the language.
 */
export function splitFenceInfo(infoString: string): {
  language: string
  title?: string
} {
  const trimmed = infoString.trim()
  const match = /^(\S*)\s*([\s\S]*)$/.exec(trimmed)
  const language = (match?.[1] ?? "").toLowerCase()
  const title = (match?.[2] ?? "").replace(/\s+/g, " ").trim()
  return {
    language,
    title: title
      ? title.slice(0, INTERACTIVE_BLOCK_LIMITS.titleChars)
      : undefined,
  }
}

/** Thrown by field validators; converted to `{ ok: false }` at the parse boundary. */
class BlockValidationError extends Error {}

/**
 * Validates a required string field after trimming.
 * @param value Untrusted value from model JSON.
 * @param field Field name used in the error message.
 * @param max Maximum trimmed length.
 * @returns The trimmed string.
 * @throws BlockValidationError when the value is not a non-empty string within the limit.
 */
function requiredText(value: unknown, field: string, max: number): string {
  if (typeof value !== "string")
    throw new BlockValidationError(`${field} must be a string`)
  const text = value.trim()
  if (!text) throw new BlockValidationError(`${field} must not be empty`)
  if (text.length > max)
    throw new BlockValidationError(`${field} must be at most ${max} characters`)
  return text
}

/**
 * Validates an optional string field, treating missing, null, and blank values as absent.
 * @param value Untrusted value from model JSON.
 * @param field Field name used in the error message.
 * @param max Maximum trimmed length.
 * @returns The trimmed string, or undefined when absent or blank.
 * @throws BlockValidationError when present but not a string, or longer than the limit.
 */
function optionalText(
  value: unknown,
  field: string,
  max: number
): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== "string")
    throw new BlockValidationError(`${field} must be a string`)
  const text = value.trim()
  if (!text) return undefined
  if (text.length > max)
    throw new BlockValidationError(`${field} must be at most ${max} characters`)
  return text
}

/**
 * Parses a fence body as JSON.
 * @param source Raw fence body.
 * @returns The parsed value.
 * @throws BlockValidationError when the body is not valid JSON.
 */
function parseJson(source: string): unknown {
  try {
    return JSON.parse(source)
  } catch {
    throw new BlockValidationError("body is not valid JSON")
  }
}

/**
 * Lists the keys of a JSON object's top level in the order written, repeats included, by scanning
 * the raw text (JSON.parse drops repeated keys silently).
 * @param json Text of one JSON object that is already known to parse.
 * @returns Every top-level key as written.
 */
function topLevelKeys(json: string): string[] {
  const keys: string[] = []
  let depth = 0
  for (let index = 0; index < json.length; index += 1) {
    const char = json[index]
    if (char === '"') {
      // Read the whole string, honouring escapes, and keep it when it is a top-level key.
      let end = index + 1
      while (end < json.length && json[end] !== '"') end += json[end] === "\\" ? 2 : 1
      const rest = json.slice(end + 1).trimStart()
      if (depth === 1 && rest.startsWith(":")) keys.push(JSON.parse(json.slice(index, end + 1)))
      index = end
    } else if (char === "{" || char === "[") depth += 1
    else if (char === "}" || char === "]") depth -= 1
  }
  return keys
}

/** Prompt shown for a matching question written without one. */
const MATCHING_DEFAULT_QUESTION = "Match each item to its pair."

/**
 * Parses a quiz body as JSON, repairing two slips models make in lesson text: a mangled closing
 * fence left as the body's last line (such as "``】"), and the quiz's fields split across several
 * JSON objects written one after another. Anything else still fails, so a real error is not hidden.
 * @param source Raw quiz fence body.
 * @returns The parsed value, with split objects merged into one.
 * @throws BlockValidationError when the body is not valid JSON even after those repairs, or when
 * split objects give the same field different values.
 */
function parseQuizJson(source: string): unknown {
  try {
    return JSON.parse(source)
  } catch {
    // Fall through to the repairs below.
  }
  // A closing fence broken by stray characters leaves backticks or tildes with no letters or JSON
  // punctuation after them; strip such lines from the end.
  const body = source.replace(/(?:\n[ \t]*[`~]{1,3}[^\w{}[\]"\n]*)+\s*$/, "")
  try {
    return JSON.parse(body)
  } catch {
    // Fall through to merging split objects.
  }
  if (/\}\s*\n\s*\{/.test(body)) {
    try {
      const fragments = body.split(/(?<=\})\s*\n\s*(?=\{)/)
      const parts: unknown[] = fragments.map((fragment) => JSON.parse(fragment))
      if (parts.every((part) => part && typeof part === "object" && !Array.isArray(part))) {
        // Split objects must complement each other. A field given twice with different values
        // (two answers, say) means two quizzes or a confused one, so guessing would be unsafe.
        const merged: Record<string, unknown> = {}
        for (const [index, part] of (parts as Record<string, unknown>[]).entries()) {
          // JSON.parse keeps only the last of a key repeated inside one object, hiding the
          // conflict, so repeats are found in the raw text.
          const keys = topLevelKeys(fragments[index])
          if (new Set(keys).size !== keys.length)
            throw new BlockValidationError("quiz body repeats a field")
          for (const [key, value] of Object.entries(part)) {
            if (key in merged && JSON.stringify(merged[key]) !== JSON.stringify(value))
              throw new BlockValidationError(`quiz body gives "${key}" twice with different values`)
            merged[key] = value
          }
        }
        return merged
      }
    } catch (error) {
      if (error instanceof BlockValidationError) throw error
      // Not a sequence of objects either; report the original error.
    }
  }
  throw new BlockValidationError("body is not valid JSON")
}

/**
 * Asserts that a value is a plain JSON object.
 * @param value Parsed JSON value.
 * @param label Block label used in the error message.
 * @returns The value typed as a record.
 * @throws BlockValidationError for arrays, null, and primitives.
 */
function asObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new BlockValidationError(`${label} must be a JSON object`)
  return value as Record<string, unknown>
}

/**
 * Returns the normalized option id for a zero-based index ("a", "b", …).
 * @param index Zero-based option index, below `maxOptions`.
 * @returns A single lowercase letter.
 */
function optionId(index: number): string {
  return String.fromCharCode(97 + index)
}

/**
 * Validates that a value is an in-range integer option index.
 * @param value Untrusted index from model JSON.
 * @param optionCount Number of available options.
 * @returns The index.
 * @throws BlockValidationError when the value is not an integer within range.
 */
function optionIndex(value: unknown, optionCount: number): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 0 ||
    value >= optionCount
  )
    throw new BlockValidationError(
      `answer must reference an option index from 0 to ${optionCount - 1}`
    )
  return value
}

/**
 * Hashes text to a 32-bit seed (FNV-1a) so a quiz shuffles the same way on
 * every parse, in the browser and on the server.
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
 * Returns a deterministic, never-identity permutation of a list, seeded by
 * text. Ordering and matching questions are written in answer order, so the
 * displayed order must differ from it.
 * @param items Items in answer order; at least two for a non-identity result.
 * @param seedText Text that fixes the permutation.
 * @returns A new array in display order.
 */
export function stableShuffle<T>(items: readonly T[], seedText: string): T[] {
  const result = seededShuffle(items, seedText)
  // A shuffle that lands on the answer order gives the answer away; rotate it.
  if (result.length > 1 && result.every((item, index) => item === items[index]))
    result.push(result.shift()!)
  return result
}

/**
 * Fisher–Yates shuffle driven by a Mulberry32 generator seeded from text, so
 * the same items and seed give the same order in the browser and on the server.
 * @param items Items to shuffle; not modified.
 * @param seedText Text that fixes the permutation.
 * @returns A new array; every order, including the original, is possible.
 */
function seededShuffle<T>(items: readonly T[], seedText: string): T[] {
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
 * Puts single-choice and multiple-answer options in a shuffled display order.
 *
 * Models tend to write the correct option first, so showing options in the
 * order they were written makes the first option almost always right. Ids
 * keep the written order ("a" is the first option written, which `answer: 0`
 * names), so answers recorded before shuffling, exam edits that map options by
 * position, and stored answer keys all keep pointing at the same text.
 *
 * The order depends only on the question and the set of option texts, not on
 * the order they arrive in, so a question re-parsed from its displayed options
 * (an exam edit) keeps its order.
 * @param options Options labelled in written order.
 * @param question Question text, part of the seed so questions sharing options still differ.
 * @returns The same options in display order.
 */
function shuffleChoiceOptions(options: readonly QuizOption[], question: string): QuizOption[] {
  const byText = [...options].sort((left, right) =>
    left.text < right.text ? -1 : left.text > right.text ? 1 : 0
  )
  return seededShuffle(byText, [question, ...byText.map((option) => option.text)].join("\n"))
}

/**
 * Gives shuffled option texts ids in display order ("a" is shown first), so
 * the ids carry no hint of the answer order the model wrote them in.
 * @param texts Unique option texts, already shuffled for display.
 * @returns Options in display order.
 */
function labelInDisplayOrder(texts: readonly string[]): QuizOption[] {
  return texts.map((text, index) => ({ id: optionId(index), text }))
}

/**
 * Finds the id of an option by its text; texts are validated as unique.
 * @param options Labelled options.
 * @param text Option text to find.
 * @returns The option's id.
 */
function idForText(options: readonly QuizOption[], text: string): string {
  return options.find((option) => option.text === text)!.id
}

/**
 * Validates one accepted-answer entry: a string or a list of alternatives.
 * @param value Untrusted value from model JSON.
 * @param field Field name used in error messages.
 * @param max Maximum characters per alternative.
 * @returns One to `maxAcceptedAnswers` distinct trimmed alternatives.
 * @throws BlockValidationError when the entry is empty, too long, or not text.
 */
function acceptedList(value: unknown, field: string, max: number): string[] {
  const limits = INTERACTIVE_BLOCK_LIMITS
  const raw = Array.isArray(value) ? value : [value]
  if (raw.length < 1 || raw.length > limits.maxAcceptedAnswers)
    throw new BlockValidationError(
      `${field} must list 1 to ${limits.maxAcceptedAnswers} accepted answers`
    )
  const answers = raw.map((entry, index) =>
    requiredText(entry, `${field}[${index}]`, max)
  )
  return [...new Set(answers)]
}

/**
 * Validates the formats answered with a list of strings: cloze, ordering,
 * matching, and code output.
 * @param data Parsed quiz object.
 * @param base Shared validated fields.
 * @returns The normalized quiz block.
 * @throws BlockValidationError describing the first invalid field.
 */
function parseStructuredQuiz(
  data: Record<string, unknown>,
  base: Pick<QuizBlock, "kind" | "id" | "concept" | "question" | "explanation">
): QuizBlock {
  const limits = INTERACTIVE_BLOCK_LIMITS
  const type = data.type
  if (type === "cloze") {
    const blanks = countClozeBlanks(base.question)
    if (blanks < 1 || blanks > limits.maxBlanks)
      throw new BlockValidationError(
        `a cloze question needs 1 to ${limits.maxBlanks} blanks written {{1}}, {{2}}, …`
      )
    for (let number = 1; number <= blanks; number += 1)
      if (!new RegExp(`\\{\\{\\s*${number}\\s*\\}\\}`).test(base.question))
        throw new BlockValidationError("cloze blanks must be numbered from {{1}} without gaps")
    const answer =
      blanks === 1 && !Array.isArray(data.answer) ? [data.answer] : data.answer
    // A single blank may list its alternatives directly: ["O(n)", "linear"].
    const entries =
      blanks === 1 && Array.isArray(answer) && answer.every((entry) => typeof entry === "string")
        ? [answer]
        : answer
    if (!Array.isArray(entries) || entries.length !== blanks)
      throw new BlockValidationError("answer must give accepted answers for each blank")
    return {
      ...base,
      type,
      options: [],
      correctOptionIds: [],
      acceptedAnswers: entries.map((entry, index) =>
        acceptedList(entry, `answer[${index}]`, limits.blankAnswerChars)
      ),
    }
  }
  if (type === "code-output") {
    // Prompts ask for a fenced program, but models sometimes give the code inline or describe a
    // trace in prose. The question is still answerable, so it keeps exact output grading (case
    // and line breaks matter) rather than being dropped.
    return {
      ...base,
      type,
      options: [],
      correctOptionIds: [],
      acceptedAnswers: [acceptedList(data.answer, "answer", limits.outputChars)],
    }
  }
  if (type === "ordering") {
    if (
      !Array.isArray(data.options) ||
      data.options.length < limits.minOrderItems ||
      data.options.length > limits.maxOrderItems
    )
      throw new BlockValidationError(
        `options must list ${limits.minOrderItems} to ${limits.maxOrderItems} items in the correct order`
      )
    const texts = data.options.map((option, index) =>
      requiredText(option, `options[${index}]`, limits.optionChars)
    )
    if (new Set(texts).size !== texts.length)
      throw new BlockValidationError("options must be unique")
    const options = labelInDisplayOrder(
      stableShuffle(texts, `${base.id}:${base.question}`)
    )
    return {
      ...base,
      type,
      options,
      correctOptionIds: texts.map((text) => idForText(options, text)),
    }
  }
  if (type === "matching") {
    if (
      !Array.isArray(data.pairs) ||
      data.pairs.length < limits.minPairs ||
      data.pairs.length > limits.maxPairs
    )
      throw new BlockValidationError(
        `pairs must contain ${limits.minPairs} to ${limits.maxPairs} [item, match] pairs`
      )
    const pairs = data.pairs.map((pair, index) => {
      if (!Array.isArray(pair) || pair.length !== 2)
        throw new BlockValidationError(`pairs[${index}] must be [item, match]`)
      return [
        requiredText(pair[0], `pairs[${index}][0]`, limits.optionChars),
        requiredText(pair[1], `pairs[${index}][1]`, limits.optionChars),
      ] as const
    })
    const extras =
      data.extras === undefined || data.extras === null
        ? []
        : Array.isArray(data.extras)
          ? data.extras.map((extra, index) =>
              requiredText(extra, `extras[${index}]`, limits.optionChars)
            )
          : (() => {
              throw new BlockValidationError("extras must be an array of strings")
            })()
    if (extras.length > limits.maxMatchExtras)
      throw new BlockValidationError(`extras must contain at most ${limits.maxMatchExtras} entries`)
    const prompts = pairs.map((pair) => pair[0])
    if (new Set(prompts).size !== prompts.length)
      throw new BlockValidationError("matching items must be unique")
    // Several items may share a match (two structures that are both O(1)); the picker lists it
    // once and lets more than one item choose it.
    const matches = [...new Set([...pairs.map((pair) => pair[1]), ...extras])]
    // With a single distinct match every picker has one choice, so there is nothing to answer.
    if (matches.length < 2)
      throw new BlockValidationError("matching needs at least 2 different matches to choose from")
    const options = labelInDisplayOrder(
      stableShuffle(matches, `${base.id}:${base.question}`)
    )
    return {
      ...base,
      type,
      prompts,
      options,
      correctOptionIds: pairs.map((pair) => idForText(options, pair[1])),
    }
  }
  throw new BlockValidationError("unknown quiz type")
}

/**
 * Validates and normalizes a quiz body.
 * @param source Raw JSON fence body.
 * @returns The normalized quiz block.
 * @throws BlockValidationError describing the first invalid field.
 */
function parseQuiz(source: string): QuizBlock {
  const limits = INTERACTIVE_BLOCK_LIMITS
  const data = asObject(parseQuizJson(source), "quiz")

  if (typeof data.id !== "string" || !limits.quizIdPattern.test(data.id))
    throw new BlockValidationError(
      "id must be 1–64 letters, digits, underscores, or hyphens"
    )
  const concept = requiredText(data.concept, "concept", limits.conceptChars)
  // A matching question's pairs say everything the learner needs, so a missing prompt gets a
  // generic one instead of losing the question.
  const question =
    data.type === "matching" &&
    (data.question === undefined || data.question === null || data.question === "")
      ? MATCHING_DEFAULT_QUESTION
      : requiredText(data.question, "question", limits.questionChars)
  // A missing explanation should not cost the learner the whole question.
  const explanation =
    optionalText(data.explanation, "explanation", limits.explanationChars) ?? ""
  const type = data.type
  if (
    type === "cloze" ||
    type === "ordering" ||
    type === "matching" ||
    type === "code-output"
  )
    return parseStructuredQuiz(data, {
      kind: "quiz",
      id: data.id,
      concept,
      question,
      explanation,
    })
  if (
    type !== "single-choice" &&
    type !== "multiple-answer" &&
    type !== "true-false"
  )
    throw new BlockValidationError(
      'type must be "single-choice", "multiple-answer", "true-false", "cloze", "ordering", "matching", or "code-output"'
    )

  const base = { kind: "quiz" as const, id: data.id, concept, question }

  // True or false questions ignore any supplied options and use fixed ids.
  if (type === "true-false") {
    if (typeof data.answer !== "boolean")
      throw new BlockValidationError(
        "answer must be true or false for a true-false question"
      )
    return {
      ...base,
      type,
      options: [
        { id: "true", text: "True" },
        { id: "false", text: "False" },
      ],
      correctOptionIds: [data.answer ? "true" : "false"],
      explanation,
    }
  }

  // Choice questions need a small set of distinct options.
  if (!Array.isArray(data.options))
    throw new BlockValidationError("options must be an array of strings")
  if (
    data.options.length < limits.minOptions ||
    data.options.length > limits.maxOptions
  )
    throw new BlockValidationError(
      `options must contain ${limits.minOptions} to ${limits.maxOptions} entries`
    )
  const texts = data.options.map((option, index) =>
    requiredText(option, `options[${index}]`, limits.optionChars)
  )
  if (new Set(texts).size !== texts.length)
    throw new BlockValidationError("options must be unique")
  const options = texts.map((text, index) => ({ id: optionId(index), text }))

  let indices: number[]
  if (type === "single-choice") {
    // A one-element array is a common model variation of a single index.
    const answer =
      Array.isArray(data.answer) && data.answer.length === 1
        ? data.answer[0]
        : data.answer
    indices = [optionIndex(answer, options.length)]
  } else {
    if (!Array.isArray(data.answer))
      throw new BlockValidationError(
        "answer must be an array of option indices for a multiple-answer question"
      )
    indices = data.answer.map((value) => optionIndex(value, options.length))
    if (new Set(indices).size !== indices.length)
      throw new BlockValidationError("answer indices must be unique")
    // At least two correct and at least one incorrect, otherwise it is not a real multiple-answer question.
    if (indices.length < 2 || indices.length >= options.length)
      throw new BlockValidationError(
        "a multiple-answer question needs at least 2 correct options and at least 1 incorrect option"
      )
    indices = [...indices].sort((left, right) => left - right)
  }

  return {
    ...base,
    type,
    options: shuffleChoiceOptions(options, question),
    correctOptionIds: indices.map(optionId),
    explanation,
  }
}

/**
 * Validates a worked example body.
 * @param source Raw JSON fence body.
 * @param title Optional title from the fence info string.
 * @returns The steps block.
 * @throws BlockValidationError describing the first invalid field.
 */
function parseSteps(source: string, title: string | undefined): StepsBlock {
  const limits = INTERACTIVE_BLOCK_LIMITS
  const data = asObject(parseJson(source), "steps")
  if (!Array.isArray(data.steps))
    throw new BlockValidationError("steps must be an array")
  if (data.steps.length < 1 || data.steps.length > limits.maxSteps)
    throw new BlockValidationError(
      `steps must contain 1 to ${limits.maxSteps} entries`
    )
  const steps = data.steps.map((value, index) => {
    const step = asObject(value, `steps[${index}]`)
    const stepTitle = optionalText(
      step.title,
      `steps[${index}].title`,
      limits.stepTitleChars
    )
    const body = requiredText(
      step.body,
      `steps[${index}].body`,
      limits.stepBodyChars
    )
    return stepTitle ? { title: stepTitle, body } : { body }
  })
  return title ? { kind: "steps", title, steps } : { kind: "steps", steps }
}

/**
 * Validates a visualisation body. The HTML itself is not sanitized; renderers must sandbox it.
 * @param source Raw HTML fence body.
 * @param title Optional title from the fence info string.
 * @returns The visualisation block with the HTML unchanged apart from surrounding whitespace.
 * @throws BlockValidationError when the HTML is empty or too long.
 */
function parseViz(source: string, title: string | undefined): VizBlock {
  const html = source.trim()
  if (!html) throw new BlockValidationError("viz HTML must not be empty")
  if (html.length > VIZ_HTML_MAX_CHARS)
    throw new BlockValidationError(
      `viz HTML must be at most ${VIZ_HTML_MAX_CHARS} characters`
    )
  return title ? { kind: "viz", title, html } : { kind: "viz", html }
}

/**
 * Validates a finite number field.
 * @param value Untrusted value from model JSON.
 * @param field Field name used in the error message.
 * @returns The number.
 * @throws BlockValidationError when the value is missing, not a number, or not finite.
 */
function finiteNumber(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value))
    throw new BlockValidationError(`${field} must be a finite number`)
  return value
}

/**
 * Validates an optional finite number field.
 * @returns The number, or undefined when missing or null.
 * @throws BlockValidationError when present but not a finite number.
 */
function optionalFiniteNumber(
  value: unknown,
  field: string
): number | undefined {
  return value === undefined || value === null
    ? undefined
    : finiteNumber(value, field)
}

/**
 * Validates an optional JSON array field.
 * @returns The array, or an empty array when missing or null.
 * @throws BlockValidationError when present but not an array.
 */
function optionalArray(value: unknown, field: string): unknown[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value))
    throw new BlockValidationError(`${field} must be an array`)
  return value
}

/**
 * Validates a graph's slider parameters.
 * @param value Untrusted `params` value.
 * @returns Parameters with defaults filled in and each starting value clamped to its range.
 * @throws BlockValidationError on a bad name, range, or step.
 */
function parseGraphParams(value: unknown): GraphParam[] {
  const limits = INTERACTIVE_BLOCK_LIMITS
  const entries = optionalArray(value, "params")
  if (entries.length > limits.maxGraphParams)
    throw new BlockValidationError(
      `params must contain at most ${limits.maxGraphParams} entries`
    )
  const names = new Set<string>()
  return entries.map((entry, index) => {
    const field = `params[${index}]`
    const param = asObject(entry, field)
    const name = requiredText(param.name, `${field}.name`, 16)
    if (
      !limits.graphParamNamePattern.test(name) ||
      name === "x" ||
      RESERVED_EXPRESSION_NAMES.has(name)
    )
      throw new BlockValidationError(
        `${field}.name must be a short name other than x, a constant, or a function`
      )
    if (names.has(name))
      throw new BlockValidationError(`${field}.name "${name}" is repeated`)
    names.add(name)
    const min = finiteNumber(param.min, `${field}.min`)
    const max = finiteNumber(param.max, `${field}.max`)
    if (min >= max)
      throw new BlockValidationError(`${field}.min must be less than max`)
    const step =
      optionalFiniteNumber(param.step, `${field}.step`) ?? (max - min) / 100
    if (step <= 0 || step > max - min)
      throw new BlockValidationError(
        `${field}.step must be positive and no larger than the range`
      )
    const start = optionalFiniteNumber(param.value, `${field}.value`) ?? min
    return {
      name,
      label:
        optionalText(param.label, `${field}.label`, limits.graphLabelChars) ??
        name,
      min,
      max,
      step,
      value: Math.min(max, Math.max(min, start)),
    }
  })
}

/**
 * Validates a graph body: functions and point series on shared axes, with optional sliders.
 * @param source Raw JSON fence body.
 * @param title Optional title from the fence info string.
 * @returns The graph block with labels defaulted and the x range resolved.
 * @throws BlockValidationError describing the first invalid field, including expressions that do not
 * parse or use names other than `x`, the parameters, and the built-in constants and functions.
 */
function parseGraph(source: string, title: string | undefined): GraphBlock {
  const limits = INTERACTIVE_BLOCK_LIMITS
  const data = asObject(parseJson(source), "graph")
  const params = parseGraphParams(data.params)
  const variables = ["x", ...params.map((param) => param.name)]

  const functions = optionalArray(data.functions, "functions").map(
    (entry, index): GraphFunction => {
      const field = `functions[${index}]`
      // A bare string is accepted as shorthand for {"expr": "…"}.
      const fn = typeof entry === "string" ? { expr: entry } : asObject(entry, field)
      const expr = requiredText(fn.expr, `${field}.expr`, 300)
      try {
        compileExpression(expr, variables)
      } catch (error) {
        if (error instanceof ExpressionError)
          throw new BlockValidationError(`${field}.expr: ${error.message}`)
        throw error
      }
      return {
        label:
          optionalText(fn.label, `${field}.label`, limits.graphLabelChars) ??
          expr.slice(0, limits.graphLabelChars),
        expr,
        dashed: fn.dashed === true,
      }
    }
  )

  const points = optionalArray(data.points, "points").map(
    (entry, index): GraphPoints => {
      const field = `points[${index}]`
      const series = asObject(entry, field)
      const values = optionalArray(series.data, `${field}.data`)
      if (!values.length || values.length > limits.maxGraphPoints)
        throw new BlockValidationError(
          `${field}.data must contain 1 to ${limits.maxGraphPoints} [x, y] pairs`
        )
      return {
        label:
          optionalText(series.label, `${field}.label`, limits.graphLabelChars) ??
          `Series ${index + 1}`,
        data: values.map((pair, pairIndex) => {
          if (!Array.isArray(pair) || pair.length !== 2)
            throw new BlockValidationError(
              `${field}.data[${pairIndex}] must be an [x, y] pair`
            )
          return [
            finiteNumber(pair[0], `${field}.data[${pairIndex}][0]`),
            finiteNumber(pair[1], `${field}.data[${pairIndex}][1]`),
          ]
        }),
        line: series.line === true,
      }
    }
  )

  if (!functions.length && !points.length)
    throw new BlockValidationError("graph needs at least one function or point series")
  if (functions.length + points.length > limits.maxGraphSeries)
    throw new BlockValidationError(
      `graph can show at most ${limits.maxGraphSeries} functions and point series in total`
    )

  // The x range may be left out when only data is plotted; it then spans the data.
  const xAxis = data.x === undefined || data.x === null ? {} : asObject(data.x, "x")
  const xs = points.flatMap((series) => series.data.map(([x]) => x))
  let xMin = optionalFiniteNumber(xAxis.min, "x.min")
  let xMax = optionalFiniteNumber(xAxis.max, "x.max")
  if (xMin === undefined || xMax === undefined) {
    if (functions.length || !xs.length)
      throw new BlockValidationError("x.min and x.max are required to plot functions")
    // Pad a range fitted to the data so the first and last points are not cut in half at the edges.
    const low = Math.min(...xs)
    const high = Math.max(...xs)
    const pad = high > low ? (high - low) * 0.04 : 1
    xMin ??= low - pad
    xMax ??= high + pad
  }
  if (xMin >= xMax)
    throw new BlockValidationError("x.min must be less than x.max")

  const yAxis = data.y === undefined || data.y === null ? {} : asObject(data.y, "y")
  const yMin = optionalFiniteNumber(yAxis.min, "y.min")
  const yMax = optionalFiniteNumber(yAxis.max, "y.max")
  if (yMin !== undefined && yMax !== undefined && yMin >= yMax)
    throw new BlockValidationError("y.min must be less than y.max")

  const xLabel = optionalText(xAxis.label, "x.label", limits.graphLabelChars)
  const yLabel = optionalText(yAxis.label, "y.label", limits.graphLabelChars)
  return {
    kind: "graph",
    ...(title ? { title } : {}),
    x: { ...(xLabel ? { label: xLabel } : {}), min: xMin, max: xMax },
    y: {
      ...(yLabel ? { label: yLabel } : {}),
      ...(yMin !== undefined ? { min: yMin } : {}),
      ...(yMax !== undefined ? { max: yMax } : {}),
    },
    functions,
    points,
    params,
  }
}

/**
 * Validates a follow-up suggestion list.
 * @param source Raw JSON fence body.
 * @returns The follow-ups block.
 * @throws BlockValidationError describing the first invalid entry.
 */
function parseFollowups(source: string): FollowupsBlock {
  const limits = INTERACTIVE_BLOCK_LIMITS
  const data = parseJson(source)
  if (!Array.isArray(data))
    throw new BlockValidationError("followups must be a JSON array of strings")
  if (data.length < 1 || data.length > limits.maxFollowups)
    throw new BlockValidationError(
      `followups must contain 1 to ${limits.maxFollowups} entries`
    )
  return {
    kind: "followups",
    items: data.map((item, index) =>
      requiredText(item, `followups[${index}]`, limits.followupChars)
    ),
  }
}

/**
 * Parses and validates one fenced interactive block. Never throws.
 * @param infoString Full fence info string (e.g. "viz Recursion tree"); the first word is the language
 * and the remainder is an optional title used by `steps`, `graph`, and `viz`.
 * @param source Fence body.
 * @returns The normalized block, or an error describing why the fence is not a valid block.
 */
export function parseInteractiveBlock(
  infoString: string,
  source: string
): ParsedInteractiveBlock {
  const { language, title } = splitFenceInfo(infoString)
  try {
    switch (language) {
      case "quiz":
        return { ok: true, block: parseQuiz(source) }
      case "steps":
        return { ok: true, block: parseSteps(source, title) }
      case "graph":
        return { ok: true, block: parseGraph(source, title) }
      case "viz":
        return { ok: true, block: parseViz(source, title) }
      case "followups":
        return { ok: true, block: parseFollowups(source) }
      default:
        return {
          ok: false,
          error: `"${language}" is not an interactive block language`,
        }
    }
  } catch (error) {
    return {
      ok: false,
      error: `Invalid ${language} block: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
}

/**
 * Reports whether a Marked code token's raw text ends with a closing fence. While a reply streams, an
 * unclosed fence is still being written, so renderers wait instead of drawing partial content.
 * @param raw The `raw` text of a fenced code token.
 * @returns True for a fenced block with a matching closing fence; false for unclosed or indented code.
 */
export function isClosedCodeFence(raw: string): boolean {
  const opening = /^ {0,3}(`{3,}|~{3,})/.exec(raw)
  if (!opening) return false
  const lines = raw.replace(/\s+$/, "").split("\n")
  if (lines.length < 2) return false
  const closing = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(lines[lines.length - 1])
  return Boolean(
    closing &&
    closing[1][0] === opening[1][0] &&
    closing[1].length >= opening[1].length
  )
}

/**
 * Collects fenced code tokens in document order, including fences nested in lists and blockquotes.
 * @param tokens Marked block tokens.
 * @returns Every code token in reading order.
 */
function codeTokens(tokens: Token[]): Tokens.Code[] {
  return tokens.flatMap((token): Tokens.Code[] => {
    if (token.type === "code") return [token as Tokens.Code]
    if (token.type === "list")
      return (token as Tokens.List).items.flatMap((item) =>
        codeTokens(item.tokens)
      )
    return "tokens" in token && token.tokens ? codeTokens(token.tokens) : []
  })
}

/**
 * Finds every valid quiz block in a Markdown message, in order. Invalid quizzes are skipped and, when
 * ids repeat, only the first quiz with that id is kept, matching what the learner can answer.
 * @param markdown Complete Markdown message.
 * @returns Valid quiz blocks in document order.
 */
export function findQuizBlocks(markdown: string): QuizBlock[] {
  const quizzes: QuizBlock[] = []
  const seen = new Set<string>()
  // Repaired the same way as for rendering, so the quizzes found match the quizzes shown.
  for (const token of codeTokens(lexer(repairBrokenFenceClosers(markdown), { gfm: true }))) {
    if (splitFenceInfo(token.lang ?? "").language !== "quiz") continue
    const parsed = parseInteractiveBlock(token.lang ?? "", token.text)
    if (!parsed.ok || parsed.block.kind !== "quiz") continue
    if (seen.has(parsed.block.id)) continue
    seen.add(parsed.block.id)
    quizzes.push(parsed.block)
  }
  return quizzes
}

/**
 * Returns the fields a quiz is saved with as a learning item (everything but
 * `kind` and `id`), matching `quizValidator` in `convex/quizFields.ts`.
 * @param block A validated quiz.
 * @returns A plain object safe to send to Convex.
 */
export function quizPayload(block: QuizBlock) {
  return {
    concept: block.concept,
    type: block.type,
    question: block.question,
    options: block.options,
    correctOptionIds: block.correctOptionIds,
    ...(block.prompts ? { prompts: block.prompts } : {}),
    ...(block.acceptedAnswers ? { acceptedAnswers: block.acceptedAnswers } : {}),
    explanation: block.explanation,
  }
}

/** The parts of a structured question needed to collect an answer, without its answer key. */
export type StructuredAnswerShape = {
  type: QuizType
  question: string
  options: readonly QuizOption[]
  prompts?: readonly string[]
}

/**
 * Shows a cloze prompt's numbered blanks as `____(1)`, which reads as a gap in
 * prose and in code alike and does not form Markdown emphasis.
 * @param question Cloze prompt with `{{n}}` blanks.
 * @returns The prompt for display.
 */
export function clozeDisplayText(question: string): string {
  return question.replace(/\{\{\s*(\d{1,2})\s*\}\}/g, "____($1)")
}

/**
 * Returns the empty answer a structured question starts from: the displayed
 * order for ordering, and one empty value per pair, blank, or output.
 * @param shape The question being answered.
 * @returns A fresh answer list.
 */
export function initialStructuredAnswer(shape: StructuredAnswerShape): string[] {
  switch (shape.type) {
    case "ordering":
      return shape.options.map((option) => option.id)
    case "matching":
      return (shape.prompts ?? []).map(() => "")
    case "cloze":
      return Array.from({ length: Math.max(1, countClozeBlanks(shape.question)) }, () => "")
    default:
      return [""]
  }
}

/**
 * Reports whether a structured answer can be checked: every pair matched,
 * at least one blank filled, or some output typed. Ordering is always ready.
 * @param type Question format.
 * @param value Current answer list.
 */
export function structuredAnswerReady(type: QuizType, value: readonly string[]): boolean {
  if (type === "ordering") return value.length > 1
  if (type === "matching") return value.length > 0 && value.every(Boolean)
  return value.some((entry) => entry.trim().length > 0)
}

/** Quiz formats answered by choosing options rather than typing or arranging. */
export function isChoiceQuiz(type: QuizType): type is "single-choice" | "multiple-answer" | "true-false" {
  return type === "single-choice" || type === "multiple-answer" || type === "true-false"
}

/**
 * Converts a structured quiz into the learning core's question shape, so the
 * browser grades it with the same rules as the server.
 * @param block A cloze, ordering, matching, or code-output quiz.
 * @returns The core question.
 */
export function structuredQuestion(block: QuizBlock): Question {
  const base = { id: block.id, conceptId: block.concept, prompt: block.question }
  switch (block.type) {
    case "cloze":
      return { ...base, type: "cloze", acceptedAnswers: block.acceptedAnswers ?? [] }
    case "code-output":
      return { ...base, type: "code-output", acceptedOutputs: block.acceptedAnswers?.[0] ?? [] }
    case "ordering":
      return { ...base, type: "ordering", options: block.options, correctOrder: block.correctOptionIds }
    case "matching":
      return {
        ...base,
        type: "matching",
        prompts: block.prompts ?? [],
        options: block.options,
        correctOptionIds: block.correctOptionIds,
      }
    default:
      throw new Error("Choice quizzes are graded by option set")
  }
}

/**
 * Grades a learner's answer against a quiz. A multiple-answer question is correct only when the
 * selection matches every correct option and no incorrect one; structured formats use the learning
 * core's rules (typed blanks and output are normalized, order and pairs must match exactly).
 * @param block Validated quiz block.
 * @param selectedOptionIds Option ids chosen by the learner, in any order, with duplicates ignored;
 * or, for structured formats, the typed or arranged answer list.
 * @returns True when the answer is correct.
 */
export function gradeQuizAnswer(
  block: QuizBlock,
  selectedOptionIds: readonly string[]
): boolean {
  if (!isChoiceQuiz(block.type))
    return evaluateAnswer(structuredQuestion(block), selectedOptionIds).isCorrect
  const selected = new Set(selectedOptionIds)
  return (
    selected.size === block.correctOptionIds.length &&
    block.correctOptionIds.every((id) => selected.has(id))
  )
}

/**
 * Summarizes a block as plain text for read-aloud and copying. Quiz answers and explanations are never
 * included so listening does not give away the answer.
 * @param block A validated interactive block.
 * @returns Plain text, or an empty string for follow-up suggestions.
 */
export function interactiveBlockSpeechText(block: InteractiveBlock): string {
  switch (block.kind) {
    case "quiz": {
      if (block.type === "ordering")
        return `Question: ${block.question} Put these in order: ${block.options.map((option) => option.text).join("; ")}.`
      if (block.type === "matching")
        return `Question: ${block.question} Match each of: ${(block.prompts ?? []).join("; ")}. With one of: ${block.options.map((option) => option.text).join("; ")}.`
      if (block.type === "cloze")
        return `Question: ${block.question.replace(/\{\{\s*(\d+)\s*\}\}/g, "blank $1")}`
      if (block.type === "code-output")
        return `Question: ${block.question} Type the output.`
      const options =
        block.type === "true-false"
          ? "True or false."
          : block.options
              .map(
                (option, index) =>
                  `${String.fromCharCode(65 + index)}. ${option.text}`
              )
              .join("; ") + "."
      const prompt =
        block.type === "multiple-answer" ? " Choose all that apply." : ""
      return `Question: ${block.question}${prompt} Options: ${options}`
    }
    case "steps": {
      const steps = block.steps.map(
        (step, index) =>
          `Step ${index + 1}${step.title ? `: ${step.title}` : ""}.\n${step.body}`
      )
      return [block.title, ...steps].filter(Boolean).join("\n\n")
    }
    case "graph": {
      const plotted = [...block.functions, ...block.points]
        .map((series) => series.label)
        .join("; ")
      return `[Graph${block.title ? `: ${block.title}` : ""}. Plots ${plotted}.]`
    }
    case "viz":
      return block.title
        ? `[Interactive visualisation: ${block.title}]`
        : "[Interactive visualisation]"
    case "followups":
      return ""
  }
}

/** Theme values injected into a visualisation document so it matches the surrounding app. */
export type VizTheme = {
  dark: boolean
  background: string
  foreground: string
  card: string
  muted: string
  mutedForeground: string
  border: string
  input: string
  ring: string
  brand: string
  brandForeground: string
  primary: string
  primaryForeground: string
  accent: string
  accentForeground: string
  radius: string
  fontFamily: string
}

/** Message type posted by the visualisation document with its content height in CSS pixels. */
export const VIZ_HEIGHT_MESSAGE = "blitz-viz-height"
/** Message type posted by the parent with an updated `VizTheme` after a theme change. */
export const VIZ_THEME_MESSAGE = "blitz-viz-theme"

/** Content Security Policy applied to every visualisation: inline code only, no network access. */
export const VIZ_CONTENT_SECURITY_POLICY =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:"

/** Fallback palette used when a computed theme value is missing or unsafe to embed in CSS. */
const fallbackVizTheme: Omit<VizTheme, "dark"> = {
  background: "#fafafa",
  foreground: "#111111",
  card: "#ffffff",
  muted: "#f1f1f1",
  mutedForeground: "#666666",
  border: "#dedede",
  input: "#dedede",
  ring: "#3b82f6",
  brand: "#2563eb",
  brandForeground: "#ffffff",
  primary: "#111111",
  primaryForeground: "#ffffff",
  accent: "#e9f1ff",
  accentForeground: "#174ea6",
  radius: "0.75rem",
  fontFamily: "system-ui, sans-serif",
}

/**
 * Restricts a theme value to characters that cannot close the style element or a CSS declaration.
 * @param value Computed style value from the parent page.
 * @param fallback Value used when the input is empty or contains other characters.
 * @returns A value safe to embed in a CSS custom property.
 */
function safeCssValue(value: string, fallback: string): string {
  const trimmed = value.trim()
  return trimmed && /^[#\w\s(),.%/"'+-]+$/.test(trimmed) ? trimmed : fallback
}

/**
 * Normalizes a theme to safe CSS custom property declarations.
 * @param theme Theme values read from the parent page.
 * @returns CSS declarations for `:root`, including `color-scheme`.
 */
export function vizThemeDeclarations(theme: VizTheme): string {
  const values: Array<[string, keyof typeof fallbackVizTheme]> = [
    ["--background", "background"],
    ["--foreground", "foreground"],
    ["--card", "card"],
    ["--muted", "muted"],
    ["--muted-foreground", "mutedForeground"],
    ["--border", "border"],
    ["--input", "input"],
    ["--ring", "ring"],
    ["--brand", "brand"],
    ["--brand-foreground", "brandForeground"],
    ["--primary", "primary"],
    ["--primary-foreground", "primaryForeground"],
    ["--accent", "accent"],
    ["--accent-foreground", "accentForeground"],
    ["--radius", "radius"],
    ["--font-sans", "fontFamily"],
  ]
  return [
    `color-scheme: ${theme.dark ? "dark" : "light"};`,
    ...values.map(
      ([property, key]) =>
        `${property}: ${safeCssValue(theme[key] ?? "", fallbackVizTheme[key])};`
    ),
    // Outline controls sit on the page in light mode and on a faint input tint
    // in dark mode, as the app's outline buttons and inputs do.
    `--control: ${
      theme.dark
        ? "color-mix(in oklab, var(--input) 30%, transparent)"
        : "var(--background)"
    };`,
    `--control-hover: ${
      theme.dark
        ? "color-mix(in oklab, var(--input) 50%, transparent)"
        : "var(--muted)"
    };`,
  ].join(" ")
}

/**
 * Script injected before the model HTML. It reports content height to the parent whenever layout
 * changes and applies theme updates posted by the parent, so theme switches keep interactive state.
 */
const vizBridgeScript = `(function () {
  var last = -1;
  function measure() {
    var body = document.body;
    if (!body) return;
    var root = document.getElementById("blitz-viz-root") || body;
    var style = getComputedStyle(body);
    var height = Math.ceil(
      root.getBoundingClientRect().bottom + window.scrollY +
      parseFloat(style.paddingBottom || "0") + parseFloat(style.marginBottom || "0")
    );
    if (height !== last) {
      last = height;
      parent.postMessage({ type: "${VIZ_HEIGHT_MESSAGE}", height: height }, "*");
    }
  }
  function start() {
    measure();
    if (typeof ResizeObserver === "function") {
      var observer = new ResizeObserver(measure);
      observer.observe(document.body);
      var root = document.getElementById("blitz-viz-root");
      if (root) observer.observe(root);
    }
    window.addEventListener("load", measure);
    window.addEventListener("resize", measure);
  }
  window.addEventListener("message", function (event) {
    var data = event.data;
    if (event.source !== parent || !data || data.type !== "${VIZ_THEME_MESSAGE}" || typeof data.css !== "string") return;
    var style = document.getElementById("blitz-viz-theme");
    if (style) style.textContent = ":root { " + data.css + " }";
  });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();`

/**
 * Base styles so visualisations match the app: its font, colours and control
 * styles (outline and primary buttons, inputs, focus rings), plus a few classes
 * the prompt names (`row`, `cell`, `on`, `off`, `note`) so models lay out values
 * and controls without styling them themselves. Everything sits in `:where()`
 * so a visualisation's own rules still win.
 */
const vizBaseStyles = `
*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; background: var(--background); color: var(--foreground); }
body { padding: 16px; font-family: var(--font-sans); font-size: 15px; line-height: 1.5; overflow-wrap: anywhere; -webkit-font-smoothing: antialiased; }
#blitz-viz-root { display: flow-root; }
:where(p, ul, ol) { margin: 0 0 8px; }
:where(h1, h2, h3, h4) { margin: 0 0 8px; font-size: 15px; font-weight: 600; }
:where(canvas, img, video) { max-width: 100%; height: auto; }
:where(svg) { max-width: 100%; font-family: var(--font-sans); }
:where(code, kbd, pre, .mono) { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; }
:where(button, input, select, textarea) { font: inherit; color: inherit; }
:where(button) { display: inline-flex; align-items: center; justify-content: center; gap: 6px; max-width: 100%; min-height: 32px; padding: 4px 10px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--control); font-size: 14px; font-weight: 500; white-space: normal; cursor: pointer; transition: background-color 150ms, border-color 150ms, color 150ms; }
:where(button:hover) { background: var(--control-hover); }
:where(button:active) { transform: translateY(1px); }
:where(button:disabled) { opacity: 0.5; cursor: default; pointer-events: none; }
:where(button.primary) { border-color: transparent; background: var(--primary); color: var(--primary-foreground); }
:where(button.primary:hover) { background: color-mix(in oklab, var(--primary) 80%, transparent); }
:where(button[aria-pressed="true"], button.on) { border-color: var(--brand); background: var(--accent); color: var(--accent-foreground); }
:where(input:not([type]), input[type="text"], input[type="number"], select, textarea) { min-height: 32px; padding: 4px 10px; border: 1px solid var(--input); border-radius: var(--radius); background: var(--control); font-size: 14px; }
:where(input[type="range"], input[type="checkbox"], input[type="radio"]) { accent-color: var(--brand); }
:where(label) { font-size: 14px; }
:where(table) { border-collapse: collapse; font-size: 14px; font-variant-numeric: tabular-nums; }
:where(th, td) { padding: 6px 10px; border-bottom: 1px solid var(--border); text-align: left; }
:where(th) { color: var(--muted-foreground); font-weight: 500; }
:where(:focus-visible) { outline: 2px solid var(--ring); outline-offset: 2px; }
:where(.row) { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
:where(.row + .row, .row + p, p + .row, .row + .note, .note + .row) { margin-top: 12px; }
:where(.cell) { display: inline-flex; flex-direction: column; align-items: center; justify-content: center; min-width: 40px; min-height: 40px; padding: 6px 10px; border: 1px solid var(--border); border-radius: calc(var(--radius) * 0.8); background: var(--card); font-size: 14px; font-variant-numeric: tabular-nums; transition: background-color 200ms, border-color 200ms, color 200ms, opacity 200ms; }
:where(.cell.on) { border-color: var(--brand); background: var(--accent); color: var(--accent-foreground); }
:where(.cell.off) { border-style: dashed; background: transparent; color: var(--muted-foreground); }
:where(.note) { color: var(--muted-foreground); font-size: 14px; }
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; transition-duration: 0.01ms !important; scroll-behavior: auto !important; }
}`

/**
 * Builds the `srcdoc` for a visualisation iframe. The CSP meta tag comes first so it governs all model
 * content; links target a blocked popup context; meta refresh tags are removed so the frame cannot
 * redirect itself on load. The returned document must only be used with `sandbox="allow-scripts"`.
 * @param html Model-authored visualisation HTML.
 * @param theme Current app theme used for the initial styles.
 * @param fontDataUrl The app font as a woff2 data URL. The frame may load fonts
 *   only from data: URLs, so without it the frame falls back to a system font.
 * @returns A complete HTML document string.
 */
export function buildVizDocument(
  html: string,
  theme: VizTheme,
  fontDataUrl?: string
): string {
  const content = html.replace(
    /<meta\b[^>]*http-equiv\s*=\s*["']?\s*refresh[^>]*>/gi,
    ""
  )
  // Named as the app names it, so the theme's --font-sans resolves to it.
  const fontFace =
    fontDataUrl && /^data:font\/woff2;base64,[A-Za-z0-9+/=]+$/.test(fontDataUrl)
      ? `<style>@font-face { font-family: "Instrument Sans Variable"; font-style: normal; font-weight: 400 700; font-display: block; src: url(${fontDataUrl}) format("woff2"); }</style>`
      : ""
  return [
    "<!doctype html>",
    '<html lang="en"><head>',
    `<meta http-equiv="Content-Security-Policy" content="${VIZ_CONTENT_SECURITY_POLICY}">`,
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<base target="_blank">',
    `<style id="blitz-viz-theme">:root { ${vizThemeDeclarations(theme)} }</style>`,
    fontFace,
    `<style>${vizBaseStyles}</style>`,
    `<script>${vizBridgeScript}</script>`,
    '</head><body><div id="blitz-viz-root">',
    content,
    "</div></body></html>",
  ].join("\n")
}

/**
 * Model instructions documenting this protocol. Kept concise because it is sent with every tutoring
 * request; examples are short and valid so the model copies the exact shapes.
 */
export const INTERACTIVE_BLOCKS_PROMPT = `## Interactive blocks

You can embed interactive elements as fenced code blocks. The first word after the opening fence is the block type; for steps, graph, and viz, any words after it are a title. Bodies must match the formats below exactly. A malformed quiz is dropped and any other malformed block is shown to the learner as raw code, so keep JSON valid (double quotes, no comments, no trailing commas). Never mention these block names or formats to the learner.

### quiz: check understanding
Use after a key idea, roughly one per section. Ask about the idea, not trivia. One question per block.
\`\`\`quiz
{"id":"q1","concept":"Karatsuba multiplication","type":"single-choice","question":"How many recursive multiplications does Karatsuba use per step?","options":["2","3","4"],"answer":1,"explanation":"It computes three products and recovers the middle term by subtraction."}
\`\`\`
- id: unique within the reply, letters, digits, _ or - (max 64). concept: the idea being tested (max 120 chars).
- type "single-choice": 2–6 distinct options, answer is the 0-based index of the correct option.
- type "multiple-answer": 2–6 distinct options, answer is an array of 0-based indices with at least 2 correct and at least 1 incorrect.
- type "true-false": omit options, answer is true or false.
- question max 1000 chars, explanation max 2000 chars (Markdown allowed). Do not reveal the answer outside the block.
Other types, for recall that choices would give away. They take the same id, concept, question, and explanation fields:
\`\`\`quiz
{"id":"q2","concept":"Heaps","type":"cloze","question":"A binary heap with n nodes has height {{1}}.","answer":[["O(log n)","log n"]],"explanation":"Each level doubles the nodes, so the height grows logarithmically."}
\`\`\`
- "cloze": mark 1–6 blanks in the question as {{1}}, {{2}}…; answer is one list of accepted answers per blank, e.g. "answer":[["O(log n)","log n"],["root"]]. Accept common spellings; matching ignores case and spacing.
- "ordering": options are 3–8 steps or items written in the correct order, first to last; no answer field. Never shuffle them yourself: Blitz shuffles them for the learner, and your order is the answer key.
- "matching": a question, then "pairs":[["term","its match"],…] with 3–6 pairs, optional "extras":["unused match"] (max 2); no options or answer.
- "code-output": the question includes a fenced code block (escape its line breaks as \\n inside the JSON string); answer is the exact output, or a list of accepted outputs. Keep programs short and deterministic. With no code to run, use cloze instead.
- Write each quiz as one JSON object on one line, then close the fence with exactly three backticks.

### steps: worked example revealed one step at a time
Use for derivations, proofs, and traces of code, queries or algorithms over real data, where each step depends on the one before. Not for lists of facts, before-and-after comparisons or summaries: write those as prose. At most one per section. 1–12 steps; each body is Markdown (max 4000 chars), title optional.
\`\`\`steps Solving 2x + 3 = 11
{"steps":[{"title":"Isolate the term","body":"Subtract 3: $2x = 8$."},{"title":"Solve","body":"Divide by 2: $x = 4$."}]}
\`\`\`

### Visuals: draw what is easier to see than read
Pick the simplest form that shows the idea, and use one whenever the idea has a shape: a structure with branches (a tree, an index pointing at documents), a flow through stages (a pipeline), a comparison, or a quantity that changes. A mermaid diagram should show branching or several stages; a chain of two or three boxes adds nothing, and data records are clearer as a code block. At most one visual per section.
- graph: any function, rate of growth, curve, or set of measurements. Add a slider when a constant's effect is the point.
- mermaid diagram (a mermaid fenced block): structure and flow (flowcharts, trees, graphs of nodes, state machines, sequence diagrams, ER diagrams). Quote labels that contain punctuation.
- viz: a process the learner steps through or controls, or a picture neither of the above can draw (an algorithm running on an array, a circuit with switchable inputs, a pipeline filling up, a geometric construction).

### graph: plot functions and data
The body is JSON. Write expressions in x with + - * / ^ and brackets, always writing multiplication as * (2*x, not 2x). Available: pi, e, sin, cos, tan, asin, acos, atan, sinh, cosh, tanh, exp, log (natural), ln, log2, log10, sqrt, abs, floor, ceil, round, sign, min, max, pow.
\`\`\`graph Growth rates
{"x":{"label":"n","min":1,"max":32},"y":{"label":"steps","min":0,"max":200},"functions":[{"label":"n log₂ n","expr":"x*log2(x)"},{"label":"n²/k","expr":"x^2/k"}],"params":[{"name":"k","label":"Constant factor k","min":1,"max":10,"step":1,"value":4}]}
\`\`\`
- x: {"label", "min", "max"}; min and max are required with functions, and default to the data's range otherwise. y: {"label", "min", "max"}, all optional; set min and max when sliders change the curves, so the axes stay still.
- functions: up to 6 of {"label", "expr", "dashed": true for a reference curve}. The variable is always x, whatever the axis label.
- points: series of {"label", "data": [[x, y], …] (max 500), "line": true to join them}. Functions and point series total at most 6.
- params: up to 4 sliders {"name", "label", "min", "max", "step", "value"}; use the name in expressions. Names are letters, digits or _, not x or a function name.

### viz: interactive visualisation
Use for a process the learner steps through or controls, or a picture a graph or mermaid diagram cannot draw. Give it controls (sliders, step and reset buttons, toggles) and show what changes. The body is raw, self-contained HTML with inline <style> and <script> (SVG or canvas welcome), under about 200 lines. No external resources: no CDN scripts, fonts, images, or network requests; they are blocked. It runs in an isolated frame that sizes to its content. The frame already has the app's font, colours and control styles, so write plain <button>, <input> and <select> without styling them, with class="primary" on the one main action. For layout, use class="row" for a wrapping line of items or controls, "cell" for a box holding one value (add "on" to highlight it, "off" for one removed or inactive) and "note" for a muted caption. Don't set fonts, font sizes, borders, radii or colours on these. Colour anything you draw yourself (SVG, bars, canvas) with the CSS variables --foreground, --muted, --muted-foreground, --border, --brand and --accent, never fixed colours, so it works in light and dark themes.
\`\`\`viz Growth of n squared
<label>n = <input id="n" type="range" min="1" max="20" value="5"></label>
<p id="out" class="note"></p>
<script>const n=document.getElementById("n"),o=document.getElementById("out");const u=()=>o.textContent="n² = "+n.value*n.value;n.oninput=u;u();</script>
\`\`\`

### followups: suggested next questions
Optionally end a reply with up to 3 short follow-up questions the learner might ask next, each under 120 characters, written as the learner would ask them. Place it last and use at most one per reply.
\`\`\`followups
["Why does this make it faster?","Show another example"]
\`\`\``

/**
 * When a chat reply should use interactive blocks. Teach's protocol already requires quizzes and a
 * concrete example in every section, a visual where the idea has a shape, and follow-ups when the
 * section leaves questions open; ordinary chat sends this instead so its replies use the
 * same blocks whenever the learner is learning, rather than only when they ask for a quiz by name.
 */
export const CHAT_INTERACTIVE_BLOCKS_GUIDANCE = [
  "Chat replies render the same interactive blocks as Teach sessions. Use them whenever the user wants to learn, understand, or revise something: explaining a concept, working through a problem, teaching part of their material, or checking what they know.",
  "In those replies: show a worked problem, derivation, proof, or code trace as a steps block; include a visual whenever the idea has a shape, choosing as the Visuals section describes (a graph for functions and data, a ```mermaid diagram for structure and flow, a viz for a process to step through or control); check each key idea with one or two quiz blocks after it is explained, setting each quiz's concept to the idea's name; and end with a followups block of two or three short questions the learner might ask next.",
  "When the user asks to be taught a section, chapter, or topic, teach it the way a Teach section does: the intuition and why it matters, precise definitions, a worked example, then quizzes and followups. Cover a long request across several replies rather than skipping the blocks.",
  "When the user asks for a quiz, worked example, graph, diagram, or visualisation, always use the matching block.",
  "Leave blocks out of greetings, short factual answers, and replies about changing files, running commands, or other project tasks.",
].join(" ")
