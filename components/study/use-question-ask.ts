"use client"

/**
 * Connects the shared question screen to Ask Blitz. The question on screen is
 * the subject, whether the learner presses Hint, Ask Blitz under the answer or
 * the button in the header, and the message drafted for it follows how far
 * they have got, so a hint is never asked for after the answer is out. With no
 * question on screen, the header's button asks about the page instead.
 */

import { useCallback, useRef } from "react"

import {
  projectAskSubject,
  useAskBlitz,
  type AskSubject,
} from "@/components/projects/ask-blitz-pane"
import type { Id } from "@/convex/_generated/dataModel"
import { roundPrompt } from "@/lib/ask-blitz"
import type { StudyQuestion } from "@/lib/study-question"

/** Describes a question as something to ask about, attached as its learning item. */
export function questionAskSubject(question: StudyQuestion, prompt: string): AskSubject {
  return {
    key: question.itemId,
    card: {
      id: question.itemId as Id<"learningItems">,
      projectId: question.projectId as Id<"projects">,
      title: question.concept,
      sourceLabel: question.unitTitle,
      prompt,
    },
  }
}

/** Describes a finished round, with the topics answered incorrectly drafted into the message. */
export function roundAskSubject({
  projectId,
  projectTitle,
  page,
  correct,
  total,
  incorrect,
}: {
  projectId: string
  projectTitle: string
  /** The page's name, such as "Practice quiz". */
  page: string
  correct: number
  total: number
  incorrect: readonly StudyQuestion[]
}): AskSubject {
  const id = projectId as Id<"projects">
  if (!total) return projectAskSubject({ id, title: projectTitle, page })
  const key = `round:${page}`
  return {
    key,
    passage: {
      id: key,
      projectId: id,
      projectTitle,
      title: page,
      text: [
        `Project: ${projectTitle}`,
        `The learner finished: ${page}. ${correct} of ${total} correct.`,
        ...incorrect.map(
          (question) => `Answered incorrectly: ${question.concept} (${question.unitTitle}): ${question.question}`
        ),
      ].join("\n"),
      prompt: roundPrompt(incorrect.map(({ concept }) => concept)),
    },
  }
}

/**
 * Tracks the pane for a run of questions.
 * @param question The question on screen, if there is one.
 * @param page What the header's button asks about when there isn't.
 */
export function useQuestionAsk(question: StudyQuestion | undefined, page: AskSubject) {
  const ask = useAskBlitz()
  const { redraft } = ask
  const draft = useRef("")
  const questionId = question?.itemId

  /** Keeps the message for the question on screen, updating a pane that is open on it. */
  const noteDraft = useCallback(
    (prompt: string): void => {
      draft.current = prompt
      if (questionId) redraft(questionId, prompt)
    },
    [questionId, redraft]
  )

  /** Opens the pane on the question, from the button that was pressed. */
  function askQuestion(trigger: HTMLElement): void {
    if (question) ask.ask(questionAskSubject(question, draft.current), trigger)
  }

  /** Opens or closes the pane, for the header's button. */
  function toggle(trigger: HTMLElement): void {
    ask.toggle(question ? questionAskSubject(question, draft.current) : page, trigger)
  }

  return { ask, noteDraft, askQuestion, toggle }
}
