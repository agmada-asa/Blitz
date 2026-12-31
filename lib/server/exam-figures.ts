/**
 * Checks that the figures in a paper's questions can be drawn, before the paper
 * is saved, so a learner never meets a broken one in the middle of an exam.
 */
import DOMPurify from "dompurify"

import { EXAM_LIMITS, type ExamQuestion } from "../exam.ts"
import { codeTokens, isInteractiveBlockLanguage, parseInteractiveBlock, splitFenceInfo } from "../interactive-blocks.ts"
import { parseMarkdown } from "../markdown.ts"

/** Stands in for a past paper's figure that can't be drawn. A quotation, so it is never taken for the question itself. */
const MISSING_FIGURE =
  "> A figure here could not be redrawn. Look at it in the original paper."

/** Stands in for one in an answer, which the model drew itself. */
const MISSING_ANSWER_FIGURE = "> A diagram here could not be drawn."

/** What Mermaid's own errors about a diagram start with. Anything else it throws is about where it is running. */
const SYNTAX_ERROR = /^(?:Parse|Lexical|Syntax) error|^No diagram type detected|^Diagrams beginning with/

/**
 * Whether Mermaid can read a diagram. Some kinds need a browser to be read in
 * full, so one it can't tell about counts as fine.
 */
async function canReadDiagram(source: string): Promise<boolean> {
  // Mermaid cleans labels as it reads them, which needs a page to do it in. Here nothing is drawn,
  // so every label can come out empty.
  if (!DOMPurify.isSupported) {
    DOMPurify.addHook ??= () => {}
    DOMPurify.sanitize ??= (() => "") as unknown as typeof DOMPurify.sanitize
  }
  const { default: mermaid } = await import("mermaid")
  try {
    await mermaid.parse(source)
    return true
  } catch (error) {
    return !SYNTAX_ERROR.test(error instanceof Error ? error.message : String(error))
  }
}

/** Whether a fenced block is something an exam can show: code, or a figure that can be drawn. */
async function canShow(info: string, source: string): Promise<boolean> {
  const { language } = splitFenceInfo(info)
  if (language === "mermaid") return canReadDiagram(source)
  if (language === "graph") return parseInteractiveBlock(info, source).ok
  // Quizzes, interactive pages and the like have no place in an exam.
  return !isInteractiveBlockLanguage(language)
}

/**
 * Finds the blocks in some Markdown that an exam can't show.
 * @returns Each one as it is written, fences included.
 */
async function brokenFigures(markdown: string): Promise<string[]> {
  const broken: string[] = []
  for (const token of codeTokens(parseMarkdown(markdown, { math: true })))
    if (!(await canShow(token.lang ?? "", token.text))) broken.push(token.raw.trimEnd())
  return broken
}

/**
 * Deals with every figure in a paper that can't be drawn.
 *
 * A past paper's question is kept, with a note to look at the original, as the
 * learner has it. A mock question is dropped, since nothing else has its
 * figure. One in an answer or explanation is left out with a note.
 *
 * @param questions - A reply's valid questions, whose ids may then have gaps.
 * @returns The questions to save, and how many were dropped.
 */
export async function checkExamFigures(
  questions: readonly ExamQuestion[],
  kind: "past" | "mock"
): Promise<{ questions: ExamQuestion[]; dropped: number }> {
  const kept: ExamQuestion[] = []
  for (const question of questions) {
    const checked = { ...question }
    let answerable = true
    for (const field of ["prompt", "modelAnswer", "explanation"] as const) {
      const text = checked[field]
      if (!text) continue
      const figures = await brokenFigures(text)
      if (!figures.length) continue
      if (field === "prompt" && kind === "mock") answerable = false
      const note = field === "prompt" ? MISSING_FIGURE : MISSING_ANSWER_FIGURE
      // One inside a list is indented there, so it isn't found as it was read and stays. The page
      // says that it can't be drawn.
      const noted = figures.reduce((shown, figure) => shown.replace(figure, () => note), text)
      if (noted.length <= EXAM_LIMITS.promptChars) checked[field] = noted
    }
    if (answerable) kept.push(checked)
  }
  return { questions: kept, dropped: questions.length - kept.length }
}
