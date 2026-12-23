/**
 * One shape for a question wherever it is asked: a drill, Review, a timed test,
 * practice questions or a unit's Test tab. Each of those loads questions from a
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

/** Turns a timed test or practice question into a question. */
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

/**
 * Splits a question into the line shown as the page's heading and the Markdown
 * under it, so a paragraph of set-up or a block of code is never set in heading
 * type.
 * @returns `heading` as one paragraph, empty when the question opens with
 *   code, and `rest`, empty when there is nothing more.
 */
export function splitQuestion(question: string): { heading: string; rest: string } {
  const text = question.trim()
  const breaks = [text.search(/\n\s*\n/), text.search(/^\s*(```|~~~|[-*] |\d+\. |\|)/m)].filter(
    (index) => index >= 0
  )
  if (!breaks.length) return { heading: text, rest: "" }
  const at = Math.min(...breaks)
  return { heading: text.slice(0, at).trim(), rest: text.slice(at).replace(/^\s*\n/, "").trimEnd() }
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
