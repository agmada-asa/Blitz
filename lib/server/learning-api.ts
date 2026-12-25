/** Adapts bounded HTTP learning requests to the server-side Convex API. */

import type { ConvexHttpClient } from "convex/browser"
import { serverConvexClient } from "./convex.ts"
import { readReviewFeedPage } from "./review-feed.ts"
import { workspaceChatFailureDetail } from "./workspace-chat-failure.ts"

import { api } from "../../convex/_generated/api.js"
import type { Id } from "../../convex/_generated/dataModel.js"
import type {
  AnswerRequest,
  AnswerResponse,
  EventRequest,
  EventResponse,
  FeedCard,
  FeedResponse,
  LearningAnswer,
  RecallRequest,
  RecallReveal,
} from "../learning/client-contracts.ts"

/** Maximum JSON request body accepted by learning routes. */
export const MAX_LEARNING_REQUEST_BYTES = 32_000

/** Maximum count and length bounds accepted for answer payloads. */
const MAX_ID_LENGTH = 128
const MAX_TEXT_ANSWER_LENGTH = 2_000
const MAX_MULTI_ANSWER_COUNT = 30
/** Longest list entry: typed program output and cloze blanks share the text limit. */
const MAX_MULTI_ANSWER_LENGTH = MAX_TEXT_ANSWER_LENGTH

/** Safe route error that carries an HTTP status without exposing backend details. */
export class LearningApiError extends Error {
  /** HTTP status appropriate for the route response. */
  readonly status: 400 | 503

  /** Creates a public-safe route error. */
  constructor(message: string, status: 400 | 503) {
    super(message)
    this.name = "LearningApiError"
    this.status = status
  }
}

/** Reads one bounded JSON request body without retaining raw request failures. */
export async function readLearningJson(request: Request): Promise<unknown> {
  const declaredLength = request.headers.get("content-length")
  if (declaredLength && Number(declaredLength) > MAX_LEARNING_REQUEST_BYTES) {
    throw new LearningApiError("Request body is too large", 400)
  }
  let bytes: ArrayBuffer
  try {
    bytes = await request.arrayBuffer()
  } catch {
    throw new LearningApiError("Request body could not be read", 400)
  }
  if (bytes.byteLength > MAX_LEARNING_REQUEST_BYTES) {
    throw new LearningApiError("Request body is too large", 400)
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    throw new LearningApiError("Request body must be valid JSON", 400)
  }
}

/** Requires a bounded non-empty identifier from an HTTP payload. */
function boundedId(value: unknown, label: string): string {
  if (typeof value !== "string")
    throw new LearningApiError(`${label} is required`, 400)
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > MAX_ID_LENGTH)
    throw new LearningApiError(`${label} is invalid`, 400)
  return trimmed
}

/** Validates answer values without deciding correctness on the client boundary. */
function parseAnswer(value: unknown): LearningAnswer {
  if (typeof value === "string") {
    const answer = value.trim()
    if (!answer || answer.length > MAX_TEXT_ANSWER_LENGTH)
      throw new LearningApiError("Answer is invalid", 400)
    return answer
  }
  if (typeof value === "boolean") return value
  // Lists hold option ids, an arranged order, or typed blanks; a blank may be
  // left empty, but at least one entry must say something.
  if (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= MAX_MULTI_ANSWER_COUNT &&
    value.every(
      (entry) =>
        typeof entry === "string" &&
        entry.trim().length <= MAX_MULTI_ANSWER_LENGTH
    ) &&
    value.some((entry) => (entry as string).trim().length > 0)
  ) {
    return value.map((entry) => (entry as string).trim())
  }
  throw new LearningApiError("Answer is invalid", 400)
}

/** Validates and normalizes one answer request payload. */
export function parseAnswerRequest(value: unknown): AnswerRequest {
  if (!value || typeof value !== "object")
    throw new LearningApiError("Invalid answer request", 400)
  const input = value as Record<string, unknown>
  if (
    typeof input.occurredAt !== "number" ||
    !Number.isFinite(input.occurredAt)
  )
    throw new LearningApiError("Occurred time is invalid", 400)
  return {
    projectId: boundedId(input.projectId, "Project ID"),
    itemId: boundedId(input.itemId, "Item ID"),
    clientEventId: boundedId(input.clientEventId, "Client event ID"),
    occurredAt: input.occurredAt,
    answer: parseAnswer(input.answer),
    ...(input.confidence === "guess" || input.confidence === "sure"
      ? { confidence: input.confidence }
      : {}),
  }
}

/** Validates one recall request: a reveal, or the learner's own verdict. */
export function parseRecallRequest(value: unknown): RecallRequest {
  if (!value || typeof value !== "object")
    throw new LearningApiError("Invalid recall request", 400)
  const input = value as Record<string, unknown>
  const projectId = boundedId(input.projectId, "Project ID")
  const itemId = boundedId(input.itemId, "Item ID")
  if (input.action === "reveal") return { action: "reveal", projectId, itemId }
  if (input.action !== "grade")
    throw new LearningApiError("Recall action is invalid", 400)
  if (input.outcome !== "correct" && input.outcome !== "incorrect")
    throw new LearningApiError("Recall outcome is invalid", 400)
  if (typeof input.occurredAt !== "number" || !Number.isFinite(input.occurredAt))
    throw new LearningApiError("Occurred time is invalid", 400)
  return {
    action: "grade",
    projectId,
    itemId,
    clientEventId: boundedId(input.clientEventId, "Client event ID"),
    occurredAt: input.occurredAt,
    outcome: input.outcome,
  }
}

/** Validates and normalizes one passive event request payload. */
export function parseEventRequest(value: unknown): EventRequest {
  if (!value || typeof value !== "object")
    throw new LearningApiError("Invalid event request", 400)
  const input = value as Record<string, unknown>
  if (input.eventType !== "skip" && input.eventType !== "exposure")
    throw new LearningApiError("Event type is invalid", 400)
  if (
    typeof input.occurredAt !== "number" ||
    !Number.isFinite(input.occurredAt)
  )
    throw new LearningApiError("Occurred time is invalid", 400)
  return {
    projectId: boundedId(input.projectId, "Project ID"),
    itemId: boundedId(input.itemId, "Item ID"),
    clientEventId: boundedId(input.clientEventId, "Client event ID"),
    occurredAt: input.occurredAt,
    eventType: input.eventType,
  }
}

/** Creates a server-only Convex HTTP client or raises a configuration-safe error. */
function convexClient(): ConvexHttpClient {
  return serverConvexClient(
    () => new LearningApiError("Learning service is unavailable", 503)
  )
}

/** Item IDs remembered in a feed cursor; enough to avoid repeats within a session. */
export const MAX_FEED_SEEN = 300

/**
 * Where a Review feed session has got to: the most recent item IDs shown
 * (at most `MAX_FEED_SEEN`, newest last) and how many cards have been shown
 * in total. The position keeps counting after the ID list is capped, so each
 * card's key stays unique however long the session runs.
 */
export type FeedCursor = { position: number; seen: string[] }

/** Returns whether a value is a bounded list of item IDs. */
function isSeenList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= MAX_FEED_SEEN &&
    value.every((id) => typeof id === "string" && id.length > 0 && id.length <= MAX_ID_LENGTH)
  )
}

/** Encodes a feed position and the latest shown items as an opaque cursor. */
export function encodeFeedCursor(cursor: FeedCursor): string {
  return Buffer.from(
    JSON.stringify({ p: cursor.position, s: cursor.seen.slice(-MAX_FEED_SEEN) })
  ).toString("base64url")
}

/**
 * Decodes a feed cursor. Accepts the current `{ p, s }` form and the older
 * plain ID list, whose position is its length, so a page already open when
 * the format changed keeps loading.
 * @throws LearningApiError (400) for anything else.
 */
export function decodeFeedCursor(cursor: string | undefined): FeedCursor {
  if (!cursor) return { position: 0, seen: [] }
  try {
    const value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown
    if (isSeenList(value)) return { position: value.length, seen: value }
    if (value && typeof value === "object") {
      const { p, s } = value as { p?: unknown; s?: unknown }
      if (
        typeof p === "number" &&
        Number.isSafeInteger(p) &&
        isSeenList(s) &&
        p >= s.length
      )
        return { position: p, seen: s }
    }
  } catch {
    // Fall through to the error below.
  }
  throw new LearningApiError("Feed cursor is invalid", 400)
}

/**
 * Moves a feed cursor past one page of cards. The position never stops
 * growing, so no two cards in a session share a key.
 * @returns The cursor for the next page, keeping the latest `MAX_FEED_SEEN` IDs.
 */
export function advanceFeedCursor(cursor: FeedCursor, cardIds: readonly string[]): FeedCursor {
  return {
    position: cursor.position + cardIds.length,
    seen: [...cursor.seen, ...cardIds].slice(-MAX_FEED_SEEN),
  }
}

/**
 * Loads one page of the Review feed: questions and recaps from units the
 * learner has started, weakest material first. The feed never ends; the
 * cursor carries the items already shown so pages do not repeat them, and
 * the feed position so card keys stay unique. Review filters by module only;
 * the route ignores a `topicId` from older links.
 */
export async function fetchLearningFeed(input: {
  projectId?: string
  limit?: number
  cursor?: string
}): Promise<FeedResponse> {
  const limit = input.limit ?? 20
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 30) {
    throw new LearningApiError("Feed limit must be between 1 and 30", 400)
  }
  const projectId = input.projectId
    ? (boundedId(input.projectId, "Project ID") as Id<"projects">)
    : undefined
  const cursor = decodeFeedCursor(input.cursor)
  try {
    const result = await readReviewFeedPage(convexClient(), {
      projectId,
      seen: cursor.seen,
      position: cursor.position,
      limit,
      now: Date.now(),
    })
    const next = advanceFeedCursor(
      cursor,
      result.cards.map((card) => card.id)
    )
    return {
      cards: result.cards as FeedCard[],
      projects: result.projects,
      topics: result.topics,
      isDone: !result.cards.length,
      continueCursor: result.cards.length ? encodeFeedCursor(next) : null,
    }
  } catch (error) {
    if (error instanceof LearningApiError) throw error
    // The learner is told only that Review didn't load, so keep the reason here.
    console.error("The Review feed could not be read", {
      message: workspaceChatFailureDetail(error) ?? "Unknown error",
    })
    throw new LearningApiError("Learning service is unavailable", 503)
  }
}

/** Sends one answer to Convex for server-side scoring and feedback. */
export async function answerLearningItem(
  input: AnswerRequest
): Promise<AnswerResponse> {
  try {
    const result = await convexClient().mutation(
      api.learning.recordAnswerEvent,
      {
        projectId: input.projectId as Id<"projects">,
        itemId: input.itemId as Id<"learningItems">,
        clientEventId: input.clientEventId,
        occurredAt: input.occurredAt,
        answer: input.answer,
        ...(input.confidence ? { confidence: input.confidence } : {}),
      }
    )
    return {
      ...result,
      eventId: result.eventId ? String(result.eventId) : null,
      feedback: result.feedback
        ? {
            ...result.feedback,
            body: result.feedback.body,
          }
        : undefined,
    } as AnswerResponse
  } catch (error) {
    if (error instanceof LearningApiError) throw error
    throw new LearningApiError("Learning service is unavailable", 503)
  }
}

/** Records skip or exposure without changing review state. */
export async function recordLearningEvent(
  input: EventRequest
): Promise<EventResponse> {
  try {
    const result = await convexClient().mutation(
      api.learning.recordPassiveEvent,
      {
        projectId: input.projectId as Id<"projects">,
        itemId: input.itemId as Id<"learningItems">,
        clientEventId: input.clientEventId,
        occurredAt: input.occurredAt,
        eventType: input.eventType,
      }
    )
    return {
      eventId: String(result.eventId),
      alreadyRecorded: result.alreadyRecorded,
      eventType: result.eventType,
    }
  } catch (error) {
    if (error instanceof LearningApiError) throw error
    throw new LearningApiError("Learning service is unavailable", 503)
  }
}

/**
 * Reveals a question's answer for recall, or records the learner's verdict.
 * @returns The answer text and explanation for `reveal`; `{ recorded: true }` for `grade`.
 */
export async function recallLearningItem(
  input: RecallRequest
): Promise<RecallReveal | { recorded: true }> {
  try {
    const client = convexClient()
    if (input.action === "reveal") {
      const reveal = await client.query(api.learning.revealAnswer, {
        projectId: input.projectId as Id<"projects">,
        itemId: input.itemId as Id<"learningItems">,
      })
      if (!reveal) throw new LearningApiError("This question can't be answered from memory", 400)
      return reveal
    }
    await client.mutation(api.learning.recordRecallEvent, {
      projectId: input.projectId as Id<"projects">,
      itemId: input.itemId as Id<"learningItems">,
      clientEventId: input.clientEventId,
      occurredAt: input.occurredAt,
      outcome: input.outcome,
    })
    return { recorded: true }
  } catch (error) {
    if (error instanceof LearningApiError) throw error
    throw new LearningApiError("Learning service is unavailable", 503)
  }
}

/** Keeps the imported feed type visible to callers that inspect this adapter boundary. */
export type { FeedCard }
