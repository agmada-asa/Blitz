"use client"

/**
 * The state of one adaptive drill: up to ten questions, missed and weak
 * material first. The deck is fetched once a round, so answering never
 * reshuffles it part way. Drills and a unit's Test tab both use it.
 */

import { useConvex } from "convex/react"
import { useCallback, useEffect, useRef, useState } from "react"

import type { BarSegment } from "@/components/progress/progress-path"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { createClientMessageId } from "@/lib/client/teach-turn"
import type { AnswerResponse } from "@/lib/learning/client-contracts"
import {
  answerValue,
  checkedAnswer,
  questionFromQuiz,
  type CheckedAnswer,
  type StudyQuestion,
} from "@/lib/study-question"

/** Questions asked in one drill. */
const DRILL_LENGTH = 10

/** Which questions a drill draws from. */
export type DrillScope = {
  projectId: string
  /** Limits it to one unit. */
  unitId?: string
  /** Only weak topics. */
  focus?: "weak"
  /** Only these concepts. */
  conceptIds?: string[]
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
export function useDrill({ projectId, unitId, focus, conceptIds }: DrillScope, enabled = true) {
  const convex = useConvex()
  const [round, setRound] = useState<Round | null>(null)
  const [failed, setFailed] = useState(false)
  const [index, setIndex] = useState(0)
  /** Whether each answered question was right, by item. */
  const [results, setResults] = useState<Record<string, boolean>>({})
  const [load, setLoad] = useState(0)
  // Right answers in a row. It starts from the run the server is scoring, so
  // one carried in from Review keeps its bonus.
  const [run, setRun] = useState(0)
  // A stable key, so a new array with the same concepts doesn't refetch the deck.
  const conceptKey = conceptIds?.join(",") ?? ""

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
        ...(focus ? { focus } : {}),
        ...(concepts.length ? { conceptIds: concepts } : {}),
        limit: DRILL_LENGTH,
        now,
      }),
      convex.query(api.progress.today, { tzOffsetMinutes: new Date().getTimezoneOffset(), now }),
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
  }, [convex, projectId, unitId, focus, conceptKey, load, wanted])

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
    setRound(null)
    setLoad((value) => value + 1)
  }

  /** Asks this round's incorrectly answered questions again, in the same order. */
  function retryIncorrect(): void {
    setRound({ questions: incorrect, startedAt: Date.now() })
    setIndex(0)
    setResults({})
  }

  /** The header's line: one segment per question, amber where it was answered incorrectly. */
  const segments: BarSegment[] = questions.map(({ itemId }) => ({
    key: itemId,
    fill: itemId in results ? 1 : 0,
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
