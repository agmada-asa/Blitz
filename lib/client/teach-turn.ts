/**
 * Sends one Teach turn through the shared chat route.
 *
 * The Teach screen renders replies from Convex, which the route updates
 * several times a second, so this helper only drives the request and reports
 * whether the turn finished or why it failed. The session's smaller requests
 * are here too: scoring a quiz, warming the tutor up and compacting.
 */

import { readChatStream } from "../chat-stream.ts"
import { TEACH_MOVED_ON } from "../teach-focus.ts"
import type { TeachRedoStyle } from "../teach.ts"

/** Outcome of one Teach turn request. */
export type TeachTurnResult =
  | { ok: true }
  | { ok: false; error: string; paused?: boolean; movedOn?: boolean }

/** Creates a unique message identity so retries never send a turn twice. */
export function createClientMessageId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

/**
 * Posts a learner message, or continues a paused reply, and waits for the
 * stream to end.
 *
 * @param input.chatId The unit's Teach session.
 * @param input.message Learner text or a quick reply; ignored when continuing.
 * @param input.continuationOf Paused assistant message to resume in place.
 * @param input.after The reply this message answers; the server refuses it,
 *   with `movedOn`, once a newer message exists.
 * @param input.redo A finished section reply to teach again in its place, and
 *   how to explain it this time; `message` is then ignored.
 * @param input.signal Aborts the browser request; the server keeps the saved partial reply.
 */
export async function sendTeachTurn(input: {
  spoken?: boolean
  chatId: string
  message: string
  continuationOf?: string
  after?: string
  redo?: { messageId: string; style: TeachRedoStyle }
  signal?: AbortSignal
}): Promise<TeachTurnResult> {
  let response: Response
  try {
    response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chatId: input.chatId,
        spoken: input.spoken === true,
        message: input.message,
        clientMessageId: createClientMessageId(),
        projectIds: [],
        attachments: [],
        ...(input.continuationOf ? { continuationOf: input.continuationOf } : {}),
        ...(input.after ? { after: input.after } : {}),
        ...(input.redo ? { redo: input.redo } : {}),
      }),
      ...(input.signal ? { signal: input.signal } : {}),
    })
  } catch {
    if (input.signal?.aborted) return { ok: false, error: "", paused: true }
    return { ok: false, error: "Blitz could not reach the tutor. Try again." }
  }
  if (!response.ok || !response.body) {
    const payload = (await response.json().catch(() => null)) as {
      error?: unknown
    } | null
    return {
      ok: false,
      error:
        typeof payload?.error === "string"
          ? payload.error
          : "The tutor could not start. Try again.",
    }
  }
  let failure: string | undefined
  try {
    await readChatStream(response.body, (value) => {
      if (
        value &&
        typeof value === "object" &&
        "type" in value &&
        value.type === "error" &&
        "message" in value &&
        typeof value.message === "string"
      )
        failure = value.message
    })
  } catch {
    if (input.signal?.aborted) return { ok: false, error: "", paused: true }
    return { ok: false, error: "The connection to the tutor dropped. Try again." }
  }
  if (!failure) return { ok: true }
  return failure === TEACH_MOVED_ON
    ? { ok: false, error: failure, movedOn: true }
    : { ok: false, error: failure }
}

/**
 * Scores a lesson quiz on the server and records it as study evidence.
 *
 * @param input.chatId The unit's Teach session.
 * @param input.messageId The reply the quiz is in.
 * @param input.quizId The quiz within that reply.
 * @param input.selectedOptionIds What the learner picked.
 * @param input.confidence Set when the learner said it was a guess.
 * @returns Whether the answer was right.
 * @throws With words to show when the answer could not be saved.
 */
export async function answerTeachQuiz(input: {
  chatId: string
  messageId: string
  quizId: string
  selectedOptionIds: string[]
  confidence?: "guess"
}): Promise<{ correct: boolean }> {
  const response = await fetch("/api/teach/answer", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chatId: input.chatId,
      messageId: input.messageId,
      quizId: input.quizId,
      selectedOptionIds: input.selectedOptionIds,
      clientEventId: createClientMessageId(),
      ...(input.confidence ? { confidence: input.confidence } : {}),
    }),
  })
  const payload = (await response.json().catch(() => null)) as {
    correct?: unknown
    error?: unknown
  } | null
  if (!response.ok || typeof payload?.correct !== "boolean")
    throw new Error(
      typeof payload?.error === "string"
        ? payload.error
        : "Your answer could not be saved."
    )
  return { correct: payload.correct }
}

/**
 * Asks the server to start the reply provider before a new session's first
 * turn. Fire and forget: a failure only means the first reply starts the
 * runtime itself.
 *
 * @param chatId The unit's Teach session.
 */
export function prewarmTeachSession(chatId: string): void {
  void fetch("/api/teach/prewarm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chatId }),
  }).catch(() => undefined)
}

/**
 * Compacts a Teach session's model context now.
 *
 * @param chatId The unit's Teach session.
 * @returns An error to show, or undefined once it compacted.
 */
export async function compactTeachSession(chatId: string): Promise<string | undefined> {
  try {
    const response = await fetch("/api/teach/compact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chatId }),
    })
    if (response.ok) return undefined
    const payload = (await response.json().catch(() => null)) as { error?: unknown } | null
    return typeof payload?.error === "string"
      ? payload.error
      : "The session couldn't be compacted. Try again."
  } catch {
    return "Blitz could not reach the tutor. Try again."
  }
}
