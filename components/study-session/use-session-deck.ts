"use client"

/**
 * Loads the question deck for a timed test or a set of practice questions, and
 * posts its answers. Decks carry no answer keys: the server returns each one
 * with the scored answer.
 */

import { useEffect, useState } from "react"

import {
  collectSessionDeck,
  makeAnswerSubmission,
  type SessionAnswerResult,
  type SessionQuestion,
  type SessionQuestionPage,
} from "@/lib/learning/session-contracts"
import { answerValue, type StudyQuestion } from "@/lib/study-question"

/** Questions in one session; the session route serves at most this many per page. */
const DECK_SIZE = 20

/**
 * Route requests one load may make while a deck is short. Each request scans
 * up to ten stored pages, so a load reads at most a few hundred items before
 * offering to look further.
 */
const MAX_DECK_REQUESTS = 3

/** Extracts a safe API error message from an unknown JSON response. */
function readError(body: unknown): string {
  if (body && typeof body === "object" && "error" in body && typeof body.error === "string") return body.error
  return "Learning service is unavailable"
}

/** Where a deck stands. */
export type SessionDeck = {
  /** Undefined while loading or after a failure. */
  questions?: readonly SessionQuestion[]
  error?: string
  /** Whether the project may hold more questions than have been found. */
  hasMore: boolean
  /** Whether the deck is short and could still be filled. */
  short: boolean
  /** Loads the same deck again, after a failure. */
  reload: () => void
  /**
   * Carries on from where the last load stopped.
   * @param keep Adds to the questions found so far instead of replacing them.
   */
  loadMore: (keep: boolean) => void
}

/**
 * Loads a project's deck, optionally limited to one topic.
 * @param projectId Mount the caller afresh for another project or topic.
 */
export function useSessionDeck(projectId: string, topicId?: string): SessionDeck {
  const [page, setPage] = useState<SessionQuestionPage>()
  const [error, setError] = useState<string>()
  /** What to load: a new object loads again, from `cursor` when it has one. */
  const [request, setRequest] = useState<{ cursor?: string; existing?: readonly SessionQuestion[] }>({})

  useEffect(() => {
    const controller = new AbortController()
    /** Requests one deck page from the session route. */
    const fetchPage = async (cursor: string | null, count: number): Promise<SessionQuestionPage> => {
      const params = new URLSearchParams({ projectId, limit: String(count) })
      if (topicId) params.set("topicId", topicId)
      if (cursor) params.set("cursor", cursor)
      const response = await fetch(`/api/learning/session?${params.toString()}`, { signal: controller.signal })
      const body = (await response.json()) as unknown
      if (!response.ok) throw new Error(readError(body))
      return body as SessionQuestionPage
    }
    collectSessionDeck(fetchPage, { limit: DECK_SIZE, maxRequests: MAX_DECK_REQUESTS, ...request })
      .then((loaded) => {
        if (!controller.signal.aborted) setPage(loaded)
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return
        setError(reason instanceof Error ? reason.message : "Questions could not be loaded")
      })
    return () => controller.abort()
  }, [projectId, topicId, request])

  /** Shows the loading state and starts another load. */
  function load(next: { cursor?: string; existing?: readonly SessionQuestion[] }): void {
    setPage(undefined)
    setError(undefined)
    setRequest(next)
  }

  const hasMore = Boolean(page && !page.isDone && page.continueCursor)
  return {
    questions: page?.items,
    error,
    hasMore,
    short: hasMore && (page?.items.length ?? 0) < DECK_SIZE,
    reload: () => load({ ...request }),
    loadMore: (keep) =>
      load({ cursor: page?.continueCursor, ...(keep && page ? { existing: page.items } : {}) }),
  }
}

/**
 * Posts one answer for scoring. The same session, question, answer and time
 * always make the same attempt, so a retry after a lost reply isn't counted
 * twice.
 * @param occurredAt When the attempt was made; keep it the same across retries.
 * @throws With a learner-facing message when the answer could not be saved.
 */
export async function postSessionAnswer({
  sessionId,
  source,
  question,
  answer,
  occurredAt,
  confidence,
}: {
  sessionId: string
  /** The question as the deck returned it. */
  source: SessionQuestion
  question: StudyQuestion
  answer: readonly string[]
  occurredAt: number
  confidence?: "guess"
}): Promise<Pick<SessionAnswerResult, "isCorrect" | "feedback">> {
  const submission = makeAnswerSubmission(sessionId, source, answerValue(question.type, answer), occurredAt)
  const response = await fetch("/api/learning/answer", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      projectId: question.projectId,
      itemId: submission.itemId,
      clientEventId: submission.attemptId,
      occurredAt: submission.occurredAt,
      answer: submission.answer,
      ...(confidence ? { confidence } : {}),
    }),
  })
  const body = (await response.json().catch(() => null)) as Partial<SessionAnswerResult> | null
  if (!response.ok) throw new Error(readError(body))
  if (typeof body?.isCorrect !== "boolean" || body.status === "invalid")
    throw new Error("That answer could not be checked. Try again.")
  return { isCorrect: body.isCorrect, feedback: body.feedback }
}

/** Creates an identifier for one attempt at a deck. */
export function createSessionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID()
  return `session_${Date.now()}_${Math.random().toString(36).slice(2)}`
}
