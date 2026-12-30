/**
 * One shape for a question wherever it is asked: a drill, Review,
 * practice questions or a unit's Practice tab. Each of those loads questions from a
 * different place and learns the answer key at a different moment, so this
 * turns them all into a `StudyQuestion` and a `CheckedAnswer` for the shared
 * question screen in `components/study/`.
 *
 * Answers are lists of strings throughout: option ids for choice, ordering and
 * matching questions, typed text for blanks and code output. Pure, so it can be
 * tested without a browser.
 */

import type { QuizAnswerKey } from "./drill.ts"
import type { QuizBlock } from "./interactive-blocks.ts"
import type { LearningAnswer, QuestionFeedCard } from "./learning/client-contracts.ts"
import type { SessionQuestion } from "./learning/session-contracts.ts"
import { parseMarkdown } from "./markdown.ts"

/** The two options of a true or false question, which are never stored. */
const TRUE_FALSE_OPTIONS = [
  { id: "true", text: "True" },
  { id: "false", text: "False" },
]

/** A question ready to be asked, without its answer. */
export type StudyQuestion = {
  itemId: string
  projectId: string
  /** The idea it checks, which results and Ask Blitz name it by. */
  concept: string
  type: QuizBlock["type"]
  /** Markdown; blanks are written as `{{1}}`. */
  question: string
  options: Array<{ id: string; text: string }>
  /** Matching only: the left-hand items. */
  prompts?: string[]
  unitId?: string
  /** Where the question comes from, shown beside its number. */
  unitTitle: string
}

/** What checking an answer returned. */
export type CheckedAnswer = {
  correct: boolean
  answerKey: QuizAnswerKey
  /** Markdown shown under the answer; empty when there is none. */
  explanation: string
}

/** Answer details the server sends once an answer has been scored. */
type ServerFeedback = {
  readonly body?: string
  readonly correctOptionId?: string
  readonly correctOptionIds?: readonly string[]
  readonly correctAnswer?: boolean
  readonly acceptedAnswers?: ReadonlyArray<readonly string[]>
}

/** Turns a drill's quiz, which carries its own answer key, into a question. */
export function questionFromQuiz(entry: {
  itemId: string
  projectId: string
  unitId: string
  unitTitle: string
  quiz: QuizBlock
}): StudyQuestion {
  const { quiz } = entry
  return {
    itemId: entry.itemId,
    projectId: entry.projectId,
    concept: quiz.concept,
    type: quiz.type,
    question: quiz.question,
    options: quiz.options,
    ...(quiz.prompts ? { prompts: quiz.prompts } : {}),
    unitId: entry.unitId,
    unitTitle: entry.unitTitle,
  }
}

/** Turns a Review question card into a question. */
export function questionFromCard(card: QuestionFeedCard): StudyQuestion {
  return {
    itemId: card.id,
    projectId: card.projectId,
    concept: card.title,
    type: card.type,
    question: card.question,
    options: card.type === "true-false" ? TRUE_FALSE_OPTIONS : (card.options ?? []),
    ...(card.prompts ? { prompts: card.prompts } : {}),
    ...(card.unitId ? { unitId: card.unitId } : {}),
    unitTitle: card.sourceLabel,
  }
}

/** Turns a practice question into a question. */
export function questionFromSession(question: SessionQuestion, projectId: string): StudyQuestion {
  return {
    itemId: question.itemId,
    projectId,
    concept: question.title,
    type: question.type,
    question: question.prompt,
    options: question.type === "true-false" ? TRUE_FALSE_OPTIONS : [...(question.options ?? [])],
    ...(question.unitId ? { unitId: question.unitId } : {}),
    unitTitle: question.unitTitle ?? "",
  }
}

/** A question's text in the order it is shown, each part empty when there is none. */
export type QuestionParts = {
  /** Markdown that leads up to the question, such as a scenario and its figures. */
  setup: string
  /** What is being asked, as one paragraph, which is set in bold or as the page's heading. */
  ask: string
  /** Markdown the question is about, such as the code under "What does this print?". */
  after: string
}

/** Ends in a question mark, whatever closes the sentence around it. */
const ASKS = /\?["'”’)\]*_]*\s*$/

/** A last line that asks something straight under a list, with no marker or indent of its own. */
const ASKED_UNDER_LIST = /\n(?![ \t]|[-*+] |\d+[.)] )([^\n]+)$/

/** Starts to ask something, such as "What is the derivative of", without finishing the sentence. */
const STARTS_ASKING = /^(?=[\s\S]*[^.!?\s]\s*$)[\s\S]*(?:^(?:is|are|does|do|did|can|could|would|should|has|have)\b|\b(?:what|which|how|why|who|whose|when|where)\b)/i

/** Carries on a sentence, such as "at $x = 2$?", rather than asking something of its own. */
const CARRIES_ON = /^\s*(?!(?:what|which|how|why|who|whose)\b)[a-z]/

/**
 * Splits a question into what is asked and the Markdown around it, so a
 * paragraph of set-up, a list, a formula or code is never set in bold with it.
 * Lessons, chats, practice and exams all lay a question out from these parts.
 *
 * The last paragraph that ends in a question mark is what is asked, or the
 * last paragraph when none does. When that only finishes a sentence a formula
 * or code interrupted, the part before it is what is asked. A longer question
 * with no paragraph at all, such as code alone, has an empty `ask`.
 */
export function splitQuestion(question: string): QuestionParts {
  const text = question.trim()
  // One line is the question even when it starts like a list or a quote, as "> 5 what?" does.
  if (!text.includes("\n")) return { setup: "", ask: text, after: "" }
  const parts = parseMarkdown(text, { math: true })
    .filter(({ type }) => type !== "space")
    .flatMap(({ type, raw }) => {
      // Markdown counts a line straight under a list as part of its last item.
      const under = type === "list" ? ASKED_UNDER_LIST.exec(raw.trimEnd()) : null
      return under && ASKS.test(under[1]!)
        ? [
            { type, raw: raw.slice(0, under.index) },
            { type: "paragraph", raw: under[1]! },
          ]
        : [{ type, raw }]
    })
  const asks = parts.findLastIndex(({ type, raw }) => type === "paragraph" && ASKS.test(raw))
  const last = asks >= 0 ? asks : parts.findLastIndex(({ type }) => type === "paragraph")
  const [start, between] = [parts[last - 2], parts[last - 1]]
  const interrupted =
    start?.type === "paragraph" &&
    (between?.type === "math" || between?.type === "code") &&
    STARTS_ASKING.test(start.raw.trim()) &&
    CARRIES_ON.test(parts[last]!.raw)
  const at = interrupted ? last - 2 : last
  /** Puts blocks back together as Markdown. */
  const joined = (blocks: typeof parts): string =>
    blocks.map(({ raw }) => raw.replace(/^\n+|\s+$/g, "")).join("\n\n")
  return at < 0
    ? { setup: joined(parts), ask: "", after: "" }
    : {
        setup: joined(parts.slice(0, at)),
        ask: parts[at]!.raw.trim(),
        after: joined(parts.slice(at + 1)),
      }
}

/**
 * Converts a list of strings to the value the learning API scores: a boolean
 * for true or false, one id for a single choice, and the list for the rest.
 */
export function answerValue(type: StudyQuestion["type"], answer: readonly string[]): LearningAnswer {
  if (type === "true-false") return answer[0] === "true"
  return type === "single-choice" ? (answer[0] ?? "") : [...answer]
}

/** Joins a question with the answer key its scored answer revealed. */
export function answerKeyFrom(
  question: Pick<StudyQuestion, "type" | "options" | "prompts">,
  feedback: ServerFeedback | undefined
): QuizAnswerKey {
  const correctOptionIds =
    feedback?.correctOptionIds ??
    (feedback?.correctOptionId !== undefined
      ? [feedback.correctOptionId]
      : feedback?.correctAnswer !== undefined
        ? [String(feedback.correctAnswer)]
        : [])
  return {
    type: question.type,
    options: question.options,
    prompts: question.prompts,
    correctOptionIds: [...correctOptionIds],
    acceptedAnswers: feedback?.acceptedAnswers?.map((accepted) => [...accepted]),
  }
}

/** Builds what the question screen shows from the server's reply to an answer. */
export function checkedAnswer(
  question: StudyQuestion,
  result: { isCorrect: boolean; feedback?: ServerFeedback }
): CheckedAnswer {
  return {
    correct: result.isCorrect,
    answerKey: answerKeyFrom(question, result.feedback),
    explanation: result.feedback?.body ?? "",
  }
}
