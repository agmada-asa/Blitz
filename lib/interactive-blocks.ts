/**
 * Defines the interactive Markdown block protocol shared by model prompts, the server, and web renderers.
 *
 * Tutors and chat replies embed quizzes, step-by-step worked examples, graphs of functions and data,
 * sandboxed visualisations, and follow-up suggestions as fenced code blocks (```quiz, ```steps, ```graph,
 * ```viz, ```followups). This module
 * parses and validates those fences into normalized blocks, finds quizzes in stored messages for
 * server-side scoring, summarizes blocks for read-aloud, and documents the protocol for model
 * instructions. It has no React or browser dependencies so it can run in route handlers and Node
 * tests. `lib/viz-document.ts` builds the document a visualisation runs in, and `lib/viz-pages.ts`
 * works out which of a chat's pages are current.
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
import { seededShuffle, shuffleChoiceOptions } from "./option-order.ts"

/** Fence languages that render as interactive blocks instead of code. */
export const INTERACTIVE_BLOCK_LANGUAGES = [
  "quiz",
  "steps",
  "graph",
  "viz",
  "followups",
  "lab",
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
export type VizBlock = {
  kind: "viz"
  /** Names the page, so a later reply can change or replace it. */
  id?: string
  title?: string
  html: string
}

/** Changes to a page drawn earlier in the chat, written as the parts of its state that change. */
export type VizUpdateBlock = {
  kind: "viz-update"
  id: string
  title?: string
  changes: Record<string, unknown>
}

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

/** A lab the chat has worked out with the learner, for them to start with a button. */
export type LabBlock = { kind: "lab"; title: string; request: string }

/** Any validated interactive block. */
export type InteractiveBlock =
  | QuizBlock
  | StepsBlock
  | GraphBlock
  | VizBlock
  | VizUpdateBlock
  | FollowupsBlock
  | LabBlock

/** Parse result; `error` explains the first validation failure for logs and debugging. */
export type ParsedInteractiveBlock =
  { ok: true; block: InteractiveBlock } | { ok: false; error: string }

/** Upper bound on raw `viz` HTML so a runaway reply cannot create an unbounded iframe document. */
export const VIZ_HTML_MAX_CHARS = 150_000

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
  labRequestChars: 2000,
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
    // Models usually write the right option first, so options are shown shuffled. Ids keep the
    // written order, so `answer` indices and recorded answers still name the same text.
    options: shuffleChoiceOptions(options, question, explanation),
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
 * Splits a visualisation's title into the id that names the page and the title shown for it.
 * @param text Everything after `viz` in the fence info string, such as "#paths Shortest paths".
 * @returns The id and title, each only when there is one.
 */
export function splitVizTitle(text: string | undefined): { id?: string; title?: string } {
  const named = /^#([A-Za-z0-9_-]{1,64})(?:\s+(.*))?$/.exec(text ?? "")
  if (!named) return text ? { title: text } : {}
  return { id: named[1], ...(named[2] ? { title: named[2] } : {}) }
}

/**
 * Validates a visualisation body. The HTML itself is not sanitized; renderers must sandbox it. A JSON
 * object under a page's id changes that page instead of drawing a new one.
 * @param source Raw fence body.
 * @param info Optional id and title from the fence info string.
 * @returns The page with its HTML unchanged apart from surrounding whitespace, or the changes to one.
 * @throws BlockValidationError when the body is empty or too long, or the changes aren't a JSON object.
 */
function parseViz(source: string, info: string | undefined): VizBlock | VizUpdateBlock {
  const html = source.trim()
  const { id, title } = splitVizTitle(info)
  if (!html) throw new BlockValidationError("viz HTML must not be empty")
  if (html.length > VIZ_HTML_MAX_CHARS)
    throw new BlockValidationError(
      `viz HTML must be at most ${VIZ_HTML_MAX_CHARS} characters`
    )
  if (id && html.startsWith("{")) {
    const changes = parseJson(html)
    if (!changes || typeof changes !== "object" || Array.isArray(changes))
      throw new BlockValidationError("viz changes must be a JSON object")
    return {
      kind: "viz-update",
      id,
      ...(title ? { title } : {}),
      changes: changes as Record<string, unknown>,
    }
  }
  return { kind: "viz", ...(id ? { id } : {}), ...(title ? { title } : {}), html }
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
 * Validates a lab offer.
 * @param source Raw JSON fence body.
 * @returns The lab block.
 * @throws BlockValidationError when the title or request is missing or too long.
 */
function parseLab(source: string): LabBlock {
  const limits = INTERACTIVE_BLOCK_LIMITS
  const data = parseJson(source)
  if (!data || typeof data !== "object" || Array.isArray(data))
    throw new BlockValidationError("lab must be a JSON object")
  const { title, request } = data as Record<string, unknown>
  return {
    kind: "lab",
    title: requiredText(title, "title", limits.titleChars),
    request: requiredText(request, "request", limits.labRequestChars),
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
      case "lab":
        return { ok: true, block: parseLab(source) }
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
export function codeTokens(tokens: Token[]): Tokens.Code[] {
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
- type "single-choice": 2–6 distinct options, answer is the 0-based index of the correct option. Blitz shuffles single-choice and multiple-answer options for the learner, so the explanation names options by their text, never by letter or position.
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
- viz: an interactive page, for a process the learner steps through or controls, or a picture neither of the above can draw (an algorithm running on an array, a circuit with switchable inputs, a pipeline filling up, a geometric construction).

### graph: plot functions and data
The body is JSON. Write expressions in x with + - * / ^ and brackets, always writing multiplication as * (2*x, not 2x). Available: pi, e, sin, cos, tan, asin, acos, atan, sinh, cosh, tanh, exp, log (natural), ln, log2, log10, sqrt, abs, floor, ceil, round, sign, min, max, pow.
\`\`\`graph Growth rates
{"x":{"label":"n","min":1,"max":32},"y":{"label":"steps","min":0,"max":200},"functions":[{"label":"n log₂ n","expr":"x*log2(x)"},{"label":"n²/k","expr":"x^2/k"}],"params":[{"name":"k","label":"Constant factor k","min":1,"max":10,"step":1,"value":4}]}
\`\`\`
- x: {"label", "min", "max"}; min and max are required with functions, and default to the data's range otherwise. y: {"label", "min", "max"}, all optional; set min and max when sliders change the curves, so the axes stay still.
- functions: up to 6 of {"label", "expr", "dashed": true for a reference curve}. The variable is always x, whatever the axis label.
- points: series of {"label", "data": [[x, y], …] (max 500), "line": true to join them}. Functions and point series total at most 6.
- params: up to 4 sliders {"name", "label", "min", "max", "step", "value"}; use the name in expressions. Names are letters, digits or _, not x or a function name.

### viz: interactive page
Any HTML page that runs in the reply: a picture, diagram, simulation, small tool, game or practice exercise. Use one for a process the learner steps through or controls, or a picture a graph or mermaid diagram cannot draw. Make it something to work with: controls (sliders, step and reset buttons, toggles, things to click) that show what changes. Draw anything with a shape, such as a network, a tree or a machine, as a picture whose parts can be pressed, not as a sentence and a row of buttons. The body is raw, self-contained HTML with inline <style> and <script> (SVG or canvas welcome), as long as it needs to be, at most 150,000 characters. Nothing loads from outside: no CDN scripts, fonts, images or requests; no browser storage, new windows, iframes, shadow roots or script elements added by a script, and alert, confirm and prompt don't work. The frame grows to fit its content, about 330px wide on a phone and 640px on a computer, and the learner can open it full screen, where <html> has the class "full". Fit both widths: give an SVG a viewBox and width="100%", make things to press at least 40px, use pointer events so touch works, and give heights in px, since vh follows the frame.
- Room beside the text: on a computer, a page can be up to 1040px wide where the lesson or chat has space. To use it, put everything in one <div class="beside"> with exactly two children, a div with the picture and then a div with its controls and words. They sit side by side where there is space and stack where there isn't, with nothing else to write. Do this when a picture has several controls or words that go with it, and not for a small page, a lone picture or a list.
- Look: the frame has the app's font, colours and control styles, so write plain <button>, <input> and <select> without styling them, with class="primary" on the one main action. For layout, use class="row" for a wrapping line of items or controls, "cell" for a box holding one value (add "on" to highlight it, "off" for one removed or inactive) and "note" for a muted caption. Don't set fonts (in SVG text either), font sizes, borders, radii or colours on these. The page already sits in a card under its title, so don't repeat the title or add another box.
- Colours: colour what you draw yourself with the app's CSS variables, never fixed colours, so it works in light and dark themes: --foreground, --muted, --muted-foreground, --border, --card (the page's background), --brand and --brand-foreground, --accent and --accent-foreground, --success, --warning, --destructive, and --chart-1 to --chart-6 for series. On a canvas, read one with blitz.color("--chart-1").
- Libraries: <script src="blitz:chart"></script> gives Chart (Chart.js), "blitz:three" gives THREE with THREE.OrbitControls, and "blitz:katex" gives katex and renderMathInElement(element). No others exist. Use one only when plain SVG or HTML won't do.
- Progress: when the learner can get somewhere in the page, keep where they are, so it is there when they come back. Put it in one plain object and draw the whole page from it: blitz.start(defaults, state => draw(state)) draws it now, with what was kept. After each change, blitz.save(state, "2 of 6 done") keeps it and draws the page again; the second part is an optional short status shown beside the title. Drawing happens many times, so it must not start timers or add listeners twice, and sliders and text boxes belong in the HTML, not in what it rebuilds, or they lose their grip mid-drag. The state must fit in 8,000 characters of JSON.
- Code: one syntax error leaves the page blank, and nobody can fix it before the learner sees it. Write plain JavaScript, one statement to a line, with short functions, and join strings with + rather than nesting \${} in templates. Before closing the fence, read the script through for unclosed brackets and quotes, names that don't exist, and what happens at the first step, the last step and a wrong choice.
\`\`\`viz Growth of n squared
<label>n = <input id="n" type="range" min="1" max="20"></label>
<p id="out" class="note"></p>
<script>
const n = document.getElementById("n");
const out = document.getElementById("out");
blitz.start({n: 5}, state => {
  n.value = state.n;
  out.textContent = "n² = " + state.n * state.n;
});
n.oninput = () => blitz.save({n: Number(n.value)});
</script>
\`\`\`

### followups: suggested next questions
Optionally end a reply with up to 3 short follow-up questions the learner might ask next, each under 120 characters, written as the learner would ask them. Place it last and use at most one per reply.
\`\`\`followups
["Why does this make it faster?","Show another example"]
\`\`\``

/**
 * What an interactive page can do in a chat beyond a lesson: be changed by a later reply, suggest what
 * to do next, and use the learner's progress. A lesson's pages only keep their place, so Teach isn't
 * told about these.
 */
const CHAT_PAGES_GUIDANCE = `### Interactive pages in this chat
A viz block can be anything the user wants to use here: a diagram, a simulation, a practice tool, a game, a plan. When the user has used a page, their next message carries its state in the attached context, so answer from where they are in it. Say in a sentence or two what the page is for before it.
- Give it an id and then a title when you make one, both on the opening line: \`\`\`viz #paths Shortest paths from A. The id is letters, digits, _ or -, and the title is the heading the learner sees above the page.
- In a page for practice, the learner makes each choice, by pressing the thing they choose, and the page then says whether it was right. After a wrong one it always calls blitz.offer, below, with a question about that choice. Never say which choice comes next, or make it for them with a "Next" button, before they have tried.
- To change what a page shows, reply with the same id and a JSON object as the whole body, holding only the parts of its state that change; for example, a \`\`\`viz #paths block whose body is {"current":"C","note":"C is the closest one left"}. The page moves to your reply and keeps the rest of the learner's progress. So keep everything you might want to change in its state, and draw all of it from there.
- To change how a page works, or to fix it, write it again in full with the same id. That starts it afresh.
- blitz.offer({ask:"Why not B yet?"}) shows a button under the page that sends that exact message to you. A page the learner can get wrong should offer one after a wrong pick, asking about that pick in their words, and a finished page or a plan should offer what to do next. Call it once each time you draw, from the state, so it goes when it no longer fits and is there again when the page reopens: blitz.offer(state.wrong && {ask:"Why not " + state.wrong + " yet?"}). blitz.offer({open:"drill"}) offers a practice quiz; "review", "practice" and {open:"lesson",unit:"the unit's exact title"} work too. Pass up to 3. A page can't send a message or open anything itself.
- The draw function gets a second argument, study: {module, weakTopics:[{topic, unit, right, answered}], due, units:[{title, lesson}]}, the learner's real progress in this chat's module, or undefined when the chat has none: blitz.start(defaults, (state, study) => draw(state, study)). You can't see it yourself, only the page can. A plan, a progress view or anything that picks what to study must be built from it, weakest topics first, never from topics or numbers you chose. When it is undefined or a list is empty, say so in the page and use the module's units instead.`

/**
 * When a typed chat reply should use interactive blocks: only when the learner asks for one, asks to
 * be taught a topic, or the answer is better seen or tried than read. Teach's protocol requires them in every section, so
 * this follows {@link INTERACTIVE_BLOCKS_PROMPT} in chat and overrides its "use whenever" advice.
 * Spoken chat sends neither.
 */
export const CHAT_INTERACTIVE_BLOCKS_GUIDANCE = [
  "## Blocks in this chat",
  "This is a conversation, not a lesson, so the rules here override the advice above on when to use blocks. Most replies need none: answer in ordinary Markdown, at the length the question needs, then stop. Asking what something is, how it works, or to explain it is an ordinary question, not a request for a lesson.",
  "- quiz: only when the user asks to be tested or quizzed, or asks to be taught a whole topic. Never add one to check they understood an answer.",
  "- steps: only when they ask for a worked example or for help with a problem, derivation, or trace that has several dependent steps.",
  "- Visuals: whenever seeing it or trying it out would teach more than reading about it, not only when they ask. A quick or factual answer stays text. At most one, unless they ask for more.",
  "- followups: only when they ask what to do or study next.",
  CHAT_PAGES_GUIDANCE,
  "When they ask to be taught a section, chapter, or topic, teach it: the intuition, precise definitions, a worked example, then one or two quizzes. When they ask for a quiz, worked example, graph, diagram, or visualisation by name, use the matching block.",
].join("\n")

/** The block rule restated beside the message, because attached sources and earlier replies outweigh the full guidance. */
export const CHAT_INTERACTIVE_BLOCKS_REMINDER =
  "Answer the message below directly, in ordinary Markdown, and stop when it is answered. Add an interactive block only if the message asks for one, asks to be taught a topic, or is better seen or tried out than read, even if earlier replies in this chat used them. A new interactive page opens with its id and its title, as in \`\`\`viz #paths Shortest paths from A. An interactive plan, or one that shows progress, takes its topics from the study argument of its draw function, which holds the user's real results, not from the attached sources. If it is about an interactive page already in this chat, change that page rather than making another."
