/**
 * Drafts what an Ask Blitz chat starts with on every screen that has one: the
 * unsent message in the composer and, where there is no learning item to
 * attach, the text attached beside it. The question messages build on
 * `missedQuestionPrompt` in `lib/drill.ts`.
 *
 * Messages name their topic early, because a chat searches the project's
 * material with the first few words of the message. Pure, so every draft can
 * be tested without a browser.
 */

import { cutText } from "./cut-text.ts"
import { missedQuestionPrompt, quizAnswerText, type QuizAnswerKey } from "./drill.ts"
import { inlineMathToText } from "./math-text.ts"
import { withoutCitationLabels, type RefreshCard } from "./refresh.ts"

/** Most characters of a topic, question number or unit name used in a message. */
const MAX_NAME_CHARACTERS = 120

/** Most characters of a revealed answer quoted in a message. */
const MAX_QUOTE_CHARACTERS = 300

/** Units named in a message before the rest are counted instead. */
const MAX_NAMED_UNITS = 3

/**
 * Most characters attached about one topic. A chat turn reads 24,000
 * characters of an attachment, and one exam question at its longest fits here.
 */
const MAX_TOPIC_CHARACTERS = 22_000

/** Puts text on one line and shortens it to `maximum` characters. */
function oneLine(text: string, maximum = MAX_NAME_CHARACTERS): string {
  const line = text.replace(/\s+/g, " ").trim()
  return line.length > maximum ? `${cutText(line, maximum - 1)}…` : line
}

/**
 * Names up to three units, such as "Week 4; Week 5; and 2 more units". Unit
 * titles often hold commas and "and" themselves, so semicolons separate them.
 */
function unitList(titles: readonly string[]): string {
  const named = titles.slice(0, MAX_NAMED_UNITS).map((title) => oneLine(title, 80))
  const others = titles.length - named.length
  return [...named, ...(others ? [`and ${others} more unit${others === 1 ? "" : "s"}`] : [])].join("; ")
}

/** Writes "n of m marks". */
function marksText(awarded: number, available: number): string {
  return `${awarded} of ${available} mark${available === 1 ? "" : "s"}`
}

/** A topic the learner is getting wrong, on the Practice screen or an exam's results. */
export type AskTopic = {
  title: string
  /** Title of the project the topic belongs to. */
  projectTitle: string
  /** Every unit that teaches the topic, weakest first; empty when none matched. */
  unitTitles: readonly string[]
  /** How it has gone so far, such as "2 of 5 answers right". */
  score: string
  /** The exam the topic was tested in, when asked from its results. */
  examTitle?: string
  /** That exam's questions on the topic that lost marks. */
  questions?: readonly AskExamQuestion[]
}

/** Drafts the unsent message for a topic that isn't sticking. */
export function topicPrompt(topic: Pick<AskTopic, "title" | "unitTitles">): string {
  const units = unitList(topic.unitTitles)
  return `I'm not getting "${oneLine(topic.title)}"${units ? ` (${units})` : ""}. Explain it a different way with a fresh example, then check me with a new question.`
}

/**
 * Describes a topic for the chat to read: where it is taught, how the learner
 * has done, and the exam questions on it that lost marks, as many as fit.
 */
export function topicContext(topic: AskTopic): string {
  const lines = [
    `Topic: ${oneLine(topic.title)}`,
    topic.projectTitle ? `Project: ${oneLine(topic.projectTitle)}` : "",
    topic.unitTitles.length ? `Taught in: ${topic.unitTitles.map((title) => oneLine(title)).join("; ")}` : "",
    topic.examTitle ? `Exam: ${oneLine(topic.examTitle)}` : "",
    `Result so far: ${topic.score}`,
  ].filter(Boolean)
  let text = lines.join("\n")
  const questions = topic.questions ?? []
  for (const [index, question] of questions.entries()) {
    const next = `${text}\n\n${examQuestionContext(question)}`
    if (index && next.length > MAX_TOPIC_CHARACTERS) {
      const left = questions.length - index
      return `${text}\n\n${left} more question${left === 1 ? "" : "s"} on this topic lost marks.`
    }
    text = next
  }
  return text
}

/** One reviewed exam question, as `exam.paperSession` returns it. */
export type AskExamQuestion = {
  /** Label printed on the paper, such as "3" or "2b". */
  number: string
  type: "single-choice" | "multiple-answer" | "true-false" | "written"
  concept: string
  prompt: string
  marks: number
  /** Null until a written answer has been marked. */
  awardedMarks: number | null
  outcome: string
  options: ReadonlyArray<{ id: string; text: string }>
  selectedOptionIds: readonly string[]
  correctOptionIds: readonly string[]
  explanation: string | null
  /** The learner's written answer; empty when left blank. */
  text: string
  feedback: string | null
  modelAnswer: string | null
  markScheme: ReadonlyArray<{ point: string; marks: number }>
  answerSource: "solutions" | "inferred" | null
}

/** Returns whether a submitted question scored less than its full marks. */
export function lostMarks(question: Pick<AskExamQuestion, "outcome" | "awardedMarks" | "marks">): boolean {
  return (
    question.outcome === "incorrect" ||
    question.outcome === "unanswered" ||
    (question.outcome === "marked" && (question.awardedMarks ?? 0) < question.marks)
  )
}

/** The answer key of a choice question on an exam. */
function examAnswerKey(question: AskExamQuestion): QuizAnswerKey {
  return {
    // Written questions never reach here; the type only narrows for the caller.
    type: question.type === "written" ? "single-choice" : question.type,
    options: [...question.options],
    correctOptionIds: [...question.correctOptionIds],
  }
}

/** Drafts the unsent message for an exam question that lost marks. */
export function examQuestionPrompt(question: AskExamQuestion): string {
  if (question.type !== "written")
    return missedQuestionPrompt(
      examAnswerKey(question),
      question.selectedOptionIds,
      question.outcome === "unanswered" ? "I left this question blank." : undefined
    )
  const about = `On "${oneLine(question.concept)}"`
  if (question.outcome === "unanswered" || !question.text.trim())
    return `${about} I left question ${oneLine(question.number, 20)} blank. Show me how to build an answer that gets full marks, step by step.`
  return `${about} I got ${marksText(question.awardedMarks ?? 0, question.marks)} for question ${oneLine(question.number, 20)}. Show me what my answer was missing and how to write it for full marks.`
}

/**
 * Writes out an exam question with the learner's answer and how it was
 * marked. Every part is already bounded where exams are saved, so one
 * question always fits in a chat attachment.
 */
export function examQuestionContext(question: AskExamQuestion): string {
  const written = question.type === "written"
  const key = examAnswerKey(question)
  // The options are listed in full above, so an answer that repeats one can be cut short.
  const answer = written ? question.text.trim() : quizAnswerText(key, question.selectedOptionIds)
  const right = written ? "" : quizAnswerText(key, question.correctOptionIds)
  const marks =
    question.outcome === "pending"
      ? `not marked yet, out of ${question.marks}`
      : marksText(question.awardedMarks ?? 0, question.marks)
  return [
    `Question ${question.number} (${marks}, on ${oneLine(question.concept)})`,
    question.prompt.trim(),
    question.options.length ? `Options:\n${question.options.map((option) => `- ${option.text}`).join("\n")}` : "",
    `Learner's answer: ${answer || "left blank"}`,
    question.feedback ? `Marker's feedback: ${question.feedback}` : "",
    right ? `Correct answer: ${right}` : "",
    question.explanation ? `Explanation: ${question.explanation}` : "",
    question.markScheme.length
      ? `Mark scheme:\n${question.markScheme.map((point) => `- ${point.point} (${point.marks})`).join("\n")}`
      : "",
    question.modelAnswer ? `Model answer: ${question.modelAnswer}` : "",
    question.answerSource === "inferred"
      ? "No official solutions covered this question, so its answer was worked out by Blitz and could be wrong."
      : "",
  ]
    .filter(Boolean)
    .join("\n\n")
}

/** An exam the learner has sat, as an agent reads about it. */
export type SatExam = {
  title: string
  kind: "past" | "mock"
  /** Marks for the latest attempt. */
  awarded: number
  available: number
  /** How marking its written answers stands; null when nothing needed marking. */
  gradingStatus: "running" | "completed" | "failed" | "not_needed" | null
  /** Marks for each attempt before the latest, oldest first. */
  earlier: ReadonlyArray<{ awarded: number; available: number; /** False while marks are missing. */ marked: boolean }>
  /** The latest attempt's topics, weakest first. */
  topics: ReadonlyArray<{ concept: string; awarded: number; available: number }>
}

/** Sums up an exam the learner has sat, to go above its questions (`examQuestionContext`). */
export function satExamContext(exam: SatExam): string {
  const attempts = exam.earlier.length + 1
  return [
    `Exam: ${oneLine(exam.title)} (${exam.kind === "mock" ? "mock exam" : "past paper"})`,
    `Result: ${marksText(exam.awarded, exam.available)}${attempts > 1 ? ` on attempt ${attempts}, the latest, which the questions below are from` : ""}`,
    exam.earlier.length
      ? `Earlier attempts: ${exam.earlier.map(({ awarded, available, marked }) => `${marksText(awarded, available)}${marked ? "" : " (not all marked)"}`).join("; ")}`
      : "",
    exam.gradingStatus === "running" ? "Its written answers are still being marked, so the result will change." : "",
    exam.gradingStatus === "failed" ? "Marking its written answers failed, so the result leaves them out." : "",
    exam.topics.length
      ? `Topics, weakest first:\n${exam.topics.map(({ concept, awarded, available }) => `- ${oneLine(concept)}: ${marksText(awarded, available)}`).join("\n")}`
      : "",
  ]
    .filter(Boolean)
    .join("\n")
}

/** Drafted before an answer, so asking never gives the answer away. */
export const HINT_PROMPT = "Give me a hint for this question without telling me the answer."

/**
 * Drafts the unsent message for a question that has been answered: why the
 * right answer is right, and where a wrong one went astray.
 * @param key The question with the answer key its scored answer revealed.
 * @param answer Option ids, or the typed text, as the question submitted it.
 */
export function answeredQuestionPrompt(
  key: QuizAnswerKey,
  answer: readonly string[],
  correct: boolean
): string {
  if (!correct) return missedQuestionPrompt(key, answer)
  return `I answered "${quizAnswerText(key, answer)}", which is right. Explain why, and what could catch me out.`
}

/** Drafts the unsent message for an answer shown after the learner thought of their own. */
export function shownAnswerPrompt(answer: string): string {
  return `The answer is "${oneLine(answer, MAX_QUOTE_CHARACTERS)}". Explain why, with an example.`
}

/** Drafted for a question a test ended without an answer to. */
export const UNANSWERED_PROMPT = "I didn't answer this question. Explain how to work it out."

/**
 * Drafts the unsent message for a written answer that has been compared with
 * the model answer: what it left out, and what it got wrong.
 */
export function writtenAnswerPrompt(answer: string): string {
  return `I wrote: "${oneLine(answer, MAX_QUOTE_CHARACTERS)}". What did I leave out or get wrong, compared with the model answer?`
}

/** Most topics named in the message about a finished round. */
const MAX_NAMED_TOPICS = 5

/**
 * Drafts the unsent message for a finished drill or test: help with what was
 * answered incorrectly, naming each topic once.
 * @returns Undefined when everything was right, so the learner starts from an empty box.
 */
export function roundPrompt(concepts: readonly string[]): string | undefined {
  const topics = [...new Set(concepts.map((concept) => oneLine(concept, 80)))]
  if (!topics.length) return undefined
  const others = topics.length - MAX_NAMED_TOPICS
  const named = topics.slice(0, MAX_NAMED_TOPICS).join("; ")
  return `I answered these incorrectly: ${named}${others > 0 ? `; and ${others} more` : ""}. Explain each one briefly, then check me with a new question.`
}

/** Drafts the unsent message for a recap in Review, which has nothing to answer. */
export function recapPrompt(title: string): string {
  return `Explain "${oneLine(title)}" another way, with a fresh example.`
}

/** A Refresh card the learner asks about, with where in the module it comes from. */
export type AskRefreshCard = {
  card: RefreshCard
  projectTitle: string
  unitTitle: string
  /** Title of the part of the unit the card belongs to. */
  partTitle: string
}

/** Drafts the unsent message for a Refresh card whose idea hasn't come back. */
export function refreshCardPrompt({ card, unitTitle }: Pick<AskRefreshCard, "card" | "unitTitle">): string {
  return `Remind me about "${oneLine(inlineMathToText(card.front))}" (${oneLine(unitTitle, 80)}). Explain it a different way with a fresh example, then check me with a new question.`
}

/**
 * Writes out a Refresh card for the chat to read: both sides, how the
 * learner's own lesson explained the idea, and the source passages that
 * explanation cites. Decks cap every part when they are written, so a card
 * always fits in a chat attachment.
 */
export function refreshCardContext({ card, projectTitle, unitTitle, partTitle }: AskRefreshCard): string {
  const cited = [...new Set(card.citations.map((citation) => `${citation.filename}, ${citation.label}`))]
  return [
    `Flashcard: ${card.front}`,
    `Project: ${oneLine(projectTitle)}\nUnit: ${oneLine(unitTitle)}\nPart: ${oneLine(partTitle)}`,
    `Answer on the back: ${card.idea}`,
    card.example ? `Example: ${card.example}` : "",
    card.watchOut ? `Common mistake: ${card.watchOut}` : "",
    `How the learner's lesson explained it:\n${withoutCitationLabels(card.passage, card.citations)}`,
    cited.length ? `The lesson cited: ${cited.join("; ")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n")
}

/** A lab as it stands when the learner asks about it. */
export type AskLab = {
  title: string
  summary: string
  /** Text on the lab's screen, as the lab reported it; empty when it didn't answer. */
  screen: string
}

/** Describes a lab for the chat to read: what it is, and what the learner is looking at in it. */
export function labContext(lab: AskLab): string {
  return [
    `Lab: ${oneLine(lab.title)}`,
    lab.summary ? `What it is: ${oneLine(lab.summary, 300)}` : "",
    lab.screen.trim()
      ? `On the lab's screen now:\n${cutText(lab.screen.trim(), MAX_TOPIC_CHARACTERS)}`
      : "",
  ]
    .filter(Boolean)
    .join("\n")
}
