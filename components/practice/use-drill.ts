"use client"

/**
 * The state of one adaptive drill: ten questions unless more are asked for,
 * missed and weak material first. The deck is fetched once a round, so
 * answering never reshuffles it part way. The practice quiz and a unit's
 * Practice tab both use it.
 */

import { useConvex } from "convex/react"
import { useCallback, useEffect, useRef, useState } from "react"

import type { BarSegment } from "@/components/progress/progress-path"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { loadToday } from "@/hooks/use-today"
import { createClientMessageId } from "@/lib/client/teach-turn"
import type { ConceptStrength } from "@/lib/drill"
import type { AnswerResponse } from "@/lib/learning/client-contracts"
import { DEFAULT_QUIZ_LENGTH } from "@/lib/practice-quiz"
import {
  answerValue,
  checkedAnswer,
  questionFromQuiz,
  type CheckedAnswer,
  type StudyQuestion,
} from "@/lib/study-question"

/** Which questions a drill draws from, and how many it asks. */
export type DrillScope = {
  projectId: string
  /** Limits it to one unit. */
  unitId?: string
  /** Only topics of these strengths. */
  strengths?: ConceptStrength[]
  /** Only these concepts. */
  conceptIds?: string[]
  /** Most questions to ask, `DEFAULT_QUIZ_LENGTH` when left out. */
  length?: number
  /** The question to ask first in the first round, such as one opened from search. */
  firstItemId?: string
}

/** A round in progress. */
type Round = {
  questions: StudyQuestion[]
  /** When it began; results count XP from here. */
  startedAt: number
}

/** What identifies one attempt at a question to the server. */
type AnswerEvent = { clientEventId: string; occurredAt: number }

/**
 * Posts an answer to the shared learning endpoint, which scores it and updates
 * the concept's review state.
 * @param event Identifies this attempt, so sending it again never counts twice.
 * @throws With a learner-facing message when the answer could not be saved.
 */
async function submitAnswer(
  question: StudyQuestion,
  answer: string[],
  event: AnswerEvent,
  confidence?: "guess"
): Promise<CheckedAnswer> {
  const response = await fetch("/api/learning/answer", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      projectId: question.projectId,
      itemId: question.itemId,
      ...event,
      answer: answerValue(question.type, answer),
      ...(confidence ? { confidence } : {}),
    }),
  })
  const payload = (await response.json().catch(() => null)) as
    | (Partial<AnswerResponse> & { error?: unknown })
    | null
  if (!response.ok || typeof payload?.isCorrect !== "boolean" || payload.status === "invalid")
    throw new Error(typeof payload?.error === "string" ? payload.error : "Your answer could not be saved.")
  return checkedAnswer(question, { isCorrect: payload.isCorrect, feedback: payload.feedback })
}

/** The drill's state and what a screen can do with it. */
export type Drill = ReturnType<typeof useDrill>

/**
 * Runs a drill over the given questions.
 * @param enabled Whether the drill is on screen. Questions load the first time
 *   it is, for a drill behind a tab that may never be opened.
 */
export function useDrill(
  { projectId, unitId, strengths, conceptIds, length = DEFAULT_QUIZ_LENGTH, firstItemId }: DrillScope,
  enabled = true
) {
  const convex = useConvex()
  const [round, setRound] = useState<Round | null>(null)
  const [failed, setFailed] = useState(false)
  const [index, setIndex] = useState(0)
  /** Whether each answered question was right, by item. */
  const [results, setResults] = useState<Record<string, boolean>>({})
  const [load, setLoad] = useState(0)
  /** The question asked for, until a round has had it. */
  const [first, setFirst] = useState(firstItemId)
  // Right answers in a row. It starts from the run the server is scoring, so
  // one carried in from Review keeps its bonus.
  const [run, setRun] = useState(0)
  // Stable keys, so a new array with the same contents doesn't refetch the deck.
  const conceptKey = conceptIds?.join(",") ?? ""
  const strengthKey = strengths?.join(",") ?? ""

  // A round under way stays when the drill's tab is left; an empty or failed
  // one is looked up again when the learner comes back to it.
  const wanted = enabled || Boolean(round?.questions.length)

  useEffect(() => {
    if (!wanted) return
    let active = true
    const now = Date.now()
    const concepts = conceptKey ? (conceptKey.split(",") as Id<"concepts">[]) : []
    Promise.all([
      convex.query(api.practice.drill, {
        projectId: projectId as Id<"projects">,
        ...(unitId ? { unitId: unitId as Id<"units"> } : {}),
        ...(strengthKey ? { strengths: strengthKey.split(",") as ConceptStrength[] } : {}),
        ...(concepts.length ? { conceptIds: concepts } : {}),
        ...(first ? { firstItemId: first } : {}),
        limit: length,
        now,
      }),
      loadToday(convex),
    ])
      .then(([questions, today]) => {
        if (!active) return
        setFailed(false)
        setRound({
          questions: questions.map((question) => questionFromQuiz({ ...question, projectId })),
          startedAt: Date.now(),
        })
        setIndex(0)
        setResults({})
        setRun(today.run)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [convex, projectId, unitId, strengthKey, conceptKey, length, first, load, wanted])

  const questions = round?.questions ?? []
  const current = questions[index]
  const incorrect = questions.filter(({ itemId }) => results[itemId] === false)

  // Answers sent but not confirmed. A lost response retries the same attempt
  // instead of counting it twice; a different answer is a new attempt.
  const unconfirmed = useRef(new Map<string, AnswerEvent>())

  /** Scores an answer to the question on screen. */
  const check = useCallback(
    async (answer: string[], confidence?: "guess"): Promise<CheckedAnswer> => {
      if (!current) throw new Error("That question is no longer here.")
      const key = JSON.stringify([current.itemId, answer, confidence ?? null])
      const event = unconfirmed.current.get(key) ?? {
        clientEventId: `drill:${createClientMessageId()}`,
        occurredAt: Date.now(),
      }
      unconfirmed.current.set(key, event)
      const result = await submitAnswer(current, answer, event, confidence)
      unconfirmed.current.clear()
      setResults((previous) => ({ ...previous, [current.itemId]: result.correct }))
      setRun((value) => (result.correct ? value + 1 : 0))
      return result
    },
    [current]
  )

  /** Fetches a fresh deck and starts again. */
  function restart(): void {
    setFailed(false)
    if (round) setFirst(undefined)
    setRound(null)
    setLoad((value) => value + 1)
  }

  /** Asks this round's incorrectly answered questions again, in the same order. */
  function retryIncorrect(): void {
    setRound({ questions: incorrect, startedAt: Date.now() })
    setIndex(0)
    setResults({})
  }

  /** The header's line: one segment per question, filled once answered and amber if incorrect. */
  const segments: BarSegment[] = questions.map(({ itemId }) => ({
    key: itemId,
    fill: itemId in results ? 1 : 0,
    there: 1,
    ...(results[itemId] === false ? { tone: "bg-warning" } : {}),
  }))

  return {
    /** Undefined while loading; empty when nothing matched. */
    questions: round?.questions,
    failed,
    startedAt: round?.startedAt ?? 0,
    index,
    current,
    finished: Boolean(questions.length) && index >= questions.length,
    correctCount: Object.values(results).filter(Boolean).length,
    incorrect,
    run,
    segments,
    check,
    next: () => setIndex((value) => value + 1),
    restart,
    retryIncorrect,
  }
}
