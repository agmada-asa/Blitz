/**
 * Records server-scored study events for learning items and keeps each
 * concept's review summary in step with them.
 *
 * Answers, recall ratings and passive skips or exposures land in the
 * `studyEvents` log; `conceptReviews` is rebuilt from that log so late or
 * out-of-order answers schedule correctly. It also reads cited source
 * passages for the reader. Review cards are chosen by `lib/feed-plan.ts`.
 */

import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import { v } from "convex/values"
import {
  answerOrderMatters,
  evaluateAnswer,
  type AnswerInput,
  type ConceptReviewState,
  type Question,
} from "../lib/learning/core"
import { answersEquivalent, replayReviewEvents } from "../lib/learning/replay"

/** Maximum chunks read while locating one cited passage in a source. */
const CITATION_CHUNK_LIMIT = 2_000

/** Reads a project source passage for a learning-path citation. */
export const readSourceCitation = query({
  args: {
    projectId: v.id("projects"),
    sourceId: v.id("sources"),
    locator: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const source = await ctx.db.get(args.sourceId)
    if (!source || source.projectId !== args.projectId) return null
    const chunks = await ctx.db
      .query("sourceChunks")
      .withIndex("by_source_ordinal", (q) => q.eq("sourceId", source._id))
      .take(CITATION_CHUNK_LIMIT)
    const locator = args.locator?.trim()
    const matchingChunk = locator
      ? chunks.find((chunk) =>
          chunk.references.some(
            (reference) =>
              reference.value === locator ||
              reference.label === locator ||
              `${reference.label} ${reference.value}` === locator
          )
        )
      : undefined
    const text = matchingChunk?.text ?? source.extractedText
    const citationText = matchingChunk?.text ?? source.extractedText
    const pageValue = matchingChunk?.references.find(
      (reference) => reference.kind === "page"
    )?.value
    const page = pageValue ? Number.parseInt(pageValue, 10) : undefined
    return {
      citation: {
        filename: source.filename,
        label: locator || (matchingChunk?.sectionTitle ?? "Source material"),
        text: citationText,
        ...(page && Number.isFinite(page) ? { page } : {}),
      },
      text,
      startOffset: 0,
      endOffset: citationText.length,
      snapshotOnly: false,
      fileUrl: source.relativeKey
        ? `/api/sources/file?projectId=${encodeURIComponent(source.projectId)}&sourceId=${encodeURIComponent(source._id)}&inline=1`
        : undefined,
      mimeType:
        source.mimeType ??
        (source.kind === "pdf" ? "application/pdf" : "text/plain"),
      originalUrl: source.originalUrl,
    }
  },
})

/** Scalar answer values accepted by the event mutation. */
const answer = v.union(v.string(), v.boolean(), v.array(v.string()))

/** How sure the learner was; see `AnswerConfidence` in `lib/learning/fsrs.ts`. */
const answerConfidence = v.union(v.literal("sure"), v.literal("guess"))

/** Maximum clock skew accepted for an offline device timestamp. */
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000

/** Read-only context shared by query and mutation helpers. */
type ReadContext = Pick<QueryCtx, "db">

/** Write context used by the event and summary upserts. */
type WriteContext = Pick<MutationCtx, "db">

/** Checks a bounded text field and returns its trimmed form. */
function boundedText(value: string, label: string, maximum: number): string {
  const trimmed = value.trim()
  if (!trimmed) throw new Error(`${label} is required`)
  if (trimmed.length > maximum) throw new Error(`${label} is too long`)
  return trimmed
}

/** Rejects non-finite or negative values used as client event timestamps. */
function validOccurredAt(value: number, now: number): void {
  if (!Number.isFinite(value) || value < 0 || value > now + MAX_FUTURE_SKEW_MS)
    throw new Error("Event timestamp must be a finite non-negative number")
}

/** Confirms that a project exists before a learning mutation proceeds. */
async function requireProject(
  ctx: ReadContext,
  projectId: Id<"projects">
): Promise<void> {
  if (!(await ctx.db.get(projectId))) throw new Error("Project not found")
}

/** Creates a core question from an item whose answer fields are server-owned. */
function questionFromItem(item: Doc<"learningItems">): Question {
  const base = {
    id: String(item._id),
    conceptId: String(item.conceptId),
    prompt: item.question ?? "",
    context: "feed" as const,
  }
  if (item.type === "single-choice")
    return {
      ...base,
      type: "single-choice",
      options: item.options ?? [],
      correctOptionId: item.correctOptionId ?? "",
    }
  if (item.type === "multiple-answer")
    return {
      ...base,
      type: "multiple-answer",
      options: item.options ?? [],
      correctOptionIds: item.correctOptionIds ?? [],
    }
  if (item.type === "true-false")
    return {
      ...base,
      type: "true-false",
      correctAnswer: item.correctAnswer ?? false,
    }
  if (item.type === "cloze")
    return { ...base, type: "cloze", acceptedAnswers: item.acceptedAnswers ?? [] }
  if (item.type === "code-output")
    return {
      ...base,
      type: "code-output",
      acceptedOutputs: item.acceptedAnswers?.[0] ?? [],
    }
  if (item.type === "ordering")
    return {
      ...base,
      type: "ordering",
      options: item.options ?? [],
      correctOrder: item.correctOptionIds ?? [],
    }
  if (item.type === "matching")
    return {
      ...base,
      type: "matching",
      prompts: item.matchPrompts ?? [],
      options: item.options ?? [],
      correctOptionIds: item.correctOptionIds ?? [],
    }
  throw new Error("Explain items cannot receive answers")
}

/** Finds an existing event for an idempotency key. */
async function findEvent(
  ctx: ReadContext,
  projectId: Id<"projects">,
  clientEventId: string
): Promise<Doc<"studyEvents"> | null> {
  const events = await ctx.db
    .query("studyEvents")
    .withIndex("by_project_clientEventId", (q) =>
      q.eq("projectId", projectId).eq("clientEventId", clientEventId)
    )
    .collect()
  return events[0] ?? null
}

/** Rebuilds answer scheduling and distinct answered-question counts from events. */
async function recomputeReview(
  ctx: ReadContext,
  projectId: Id<"projects">,
  conceptId: Id<"concepts">,
  now: number
): Promise<{
  review: ConceptReviewState
  answeredQuestionCount: number
}> {
  const events = await ctx.db
    .query("studyEvents")
    .withIndex("by_project_concept_occurredAt", (q) =>
      q.eq("projectId", projectId).eq("conceptId", conceptId)
    )
    .collect()
  const scored = events.filter(
    (
      event: Doc<"studyEvents">
    ): event is Doc<"studyEvents"> & {
      outcome: "correct" | "incorrect"
    } => event.eventType === "answer" && event.outcome !== undefined
  )
  return {
    review: replayReviewEvents(
      String(conceptId),
      scored.map((event) => ({
        occurredAt: event.occurredAt,
        receivedAt: event.receivedAt,
        eventId: String(event._id),
        outcome: event.outcome,
        ...(event.confidence ? { confidence: event.confidence } : {}),
      })),
      now
    ),
    answeredQuestionCount: new Set(scored.map((event) => String(event.itemId)))
      .size,
  }
}

/** Converts a persisted review row into the portable core state shape. */
function reviewStateFromDoc(
  review: Doc<"conceptReviews"> | null
): ConceptReviewState | null {
  if (!review) return null
  return {
    conceptId: String(review.conceptId),
    attemptCount: review.attemptCount,
    correctCount: review.correctCount,
    incorrectCount: review.incorrectCount,
    consecutiveCorrect: review.consecutiveCorrect,
    lastAttemptAt: review.lastAttemptAt ?? null,
    dueAt: review.dueAt,
    lastOutcome: review.lastOutcome ?? null,
    memory: review.memory ?? null,
  }
}

/** Returns post-answer explanation and server-owned answer keys for feedback. */
function answerFeedbackForItem(item: Doc<"learningItems">) {
  return {
    body: item.body,
    ...(item.correctOptionId ? { correctOptionId: item.correctOptionId } : {}),
    ...(item.correctOptionIds
      ? { correctOptionIds: item.correctOptionIds }
      : {}),
    ...(item.correctAnswer !== undefined
      ? { correctAnswer: item.correctAnswer }
      : {}),
    ...(item.acceptedAnswers ? { acceptedAnswers: item.acceptedAnswers } : {}),
  }
}

/** Writes recomputed answer progress and review summaries for one concept. */
async function saveReview(
  ctx: WriteContext,
  projectId: Id<"projects">,
  conceptId: Id<"concepts">,
  state: ConceptReviewState,
  answeredQuestionCount: number,
  updatedAt: number
): Promise<Id<"conceptReviews">> {
  const existing = await ctx.db
    .query("conceptReviews")
    .withIndex("by_project_concept", (q) =>
      q.eq("projectId", projectId).eq("conceptId", conceptId)
    )
    .collect()
  const value = {
    projectId,
    conceptId,
    answeredQuestionCount,
    attemptCount: state.attemptCount,
    correctCount: state.correctCount,
    incorrectCount: state.incorrectCount,
    consecutiveCorrect: state.consecutiveCorrect,
    ...(state.lastAttemptAt === null
      ? {}
      : { lastAttemptAt: state.lastAttemptAt }),
    dueAt: state.dueAt,
    ...(state.lastOutcome === null ? {} : { lastOutcome: state.lastOutcome }),
    ...(state.memory ? { memory: state.memory } : {}),
    updatedAt,
  }
  if (existing[0]) {
    await ctx.db.patch(existing[0]._id, value)
    return existing[0]._id
  }
  return ctx.db.insert("conceptReviews", value)
}

/** Records a skip or exposure event without changing concept review state. */
export const recordPassiveEvent = mutation({
  args: {
    clientEventId: v.string(),
    projectId: v.id("projects"),
    itemId: v.id("learningItems"),
    occurredAt: v.number(),
    eventType: v.union(v.literal("skip"), v.literal("exposure")),
  },
  handler: async (ctx, args) => {
    await requireProject(ctx, args.projectId)
    const receivedAt = Date.now()
    validOccurredAt(args.occurredAt, receivedAt)
    const clientEventId = boundedText(
      args.clientEventId,
      "Client event id",
      200
    )
    const item = await ctx.db.get(args.itemId)
    if (!item || item.projectId !== args.projectId)
      throw new Error("Learning item does not belong to project")
    const existing = await findEvent(ctx, args.projectId, clientEventId)
    if (existing) {
      if (
        existing.itemId !== args.itemId ||
        existing.eventType !== args.eventType ||
        existing.occurredAt !== args.occurredAt
      )
        throw new Error("Client event id is already used for another event")
      return {
        eventId: existing._id,
        alreadyRecorded: true,
        eventType: existing.eventType,
      }
    }
    const eventId = await ctx.db.insert("studyEvents", {
      clientEventId,
      projectId: args.projectId,
      itemId: args.itemId,
      conceptId: item.conceptId,
      occurredAt: args.occurredAt,
      receivedAt,
      eventType: args.eventType,
    })
    return { eventId, alreadyRecorded: false, eventType: args.eventType }
  },
})

/** Scores an answer against stored item data, then records only valid scored events. */
export const recordAnswerEvent = mutation({
  args: {
    clientEventId: v.string(),
    projectId: v.id("projects"),
    itemId: v.id("learningItems"),
    occurredAt: v.number(),
    answer,
    /** `guess` when the learner marked the answer as a guess before checking. */
    confidence: v.optional(answerConfidence),
  },
  handler: async (ctx, args) => {
    await requireProject(ctx, args.projectId)
    const receivedAt = Date.now()
    validOccurredAt(args.occurredAt, receivedAt)
    const clientEventId = boundedText(
      args.clientEventId,
      "Client event id",
      200
    )
    const item = await ctx.db.get(args.itemId)
    if (!item || item.projectId !== args.projectId)
      throw new Error("Learning item does not belong to project")
    const existing = await findEvent(ctx, args.projectId, clientEventId)
    if (existing) {
      if (existing.itemId !== args.itemId || existing.eventType !== "answer")
        throw new Error("Client event id is already used for another event")
      if (
        existing.occurredAt !== args.occurredAt ||
        existing.answer === undefined ||
        !answersEquivalent(
          existing.answer as AnswerInput,
          args.answer as AnswerInput,
          answerOrderMatters(item.type)
        )
      )
        throw new Error("Client event id payload conflicts with stored event")
      if (existing.outcome === undefined)
        throw new Error("Stored answer event has no server outcome")
      const review = await ctx.db
        .query("conceptReviews")
        .withIndex("by_project_concept", (q) =>
          q.eq("projectId", args.projectId).eq("conceptId", item.conceptId)
        )
        .collect()
      return {
        status: existing.outcome,
        isCorrect: existing.outcome === "correct",
        eventId: existing._id,
        alreadyRecorded: true,
        review: reviewStateFromDoc(review[0] ?? null),
        feedback: answerFeedbackForItem(item),
      }
    }
    const evaluation = evaluateAnswer(
      questionFromItem(item),
      args.answer as AnswerInput
    )
    if (evaluation.status === "invalid")
      return {
        status: "invalid" as const,
        isCorrect: false,
        eventId: null,
        alreadyRecorded: false,
        review: null,
        reason: evaluation.reason,
      }
    const eventId = await ctx.db.insert("studyEvents", {
      clientEventId,
      projectId: args.projectId,
      itemId: args.itemId,
      conceptId: item.conceptId,
      occurredAt: args.occurredAt,
      receivedAt,
      eventType: "answer",
      answer: args.answer,
      outcome: evaluation.status,
      ...(args.confidence ? { confidence: args.confidence } : {}),
    })
    // Keep the latest outcome on the item, and mark its unit as started.
    if ((item.lastAnsweredAt ?? 0) <= args.occurredAt)
      await ctx.db.patch(item._id, {
        lastOutcome: evaluation.status,
        lastAnsweredAt: args.occurredAt,
      })
    if (item.unitId) {
      const unit = await ctx.db.get(item.unitId)
      if (unit && !unit.startedAt)
        await ctx.db.patch(unit._id, { startedAt: receivedAt })
    }
    const reviewProgress = await recomputeReview(
      ctx,
      args.projectId,
      item.conceptId,
      receivedAt
    )
    await saveReview(
      ctx,
      args.projectId,
      item.conceptId,
      reviewProgress.review,
      reviewProgress.answeredQuestionCount,
      receivedAt
    )
    return {
      status: evaluation.status,
      isCorrect: evaluation.isCorrect,
      eventId,
      alreadyRecorded: false,
      review: reviewProgress.review,
      feedback: answerFeedbackForItem(item),
    }
  },
})

/**
 * Records a self-graded recall attempt: the learner answered a question from
 * memory before seeing its options, then said whether they knew it. This is
 * the only answer whose outcome comes from the learner rather than the
 * server, which is why it is kept apart from `recordAnswerEvent` and marked
 * with `answerMode: "recall"`. It updates review scheduling like any answer.
 */
export const recordRecallEvent = mutation({
  args: {
    clientEventId: v.string(),
    projectId: v.id("projects"),
    itemId: v.id("learningItems"),
    occurredAt: v.number(),
    outcome: v.union(v.literal("correct"), v.literal("incorrect")),
  },
  handler: async (ctx, args) => {
    await requireProject(ctx, args.projectId)
    const receivedAt = Date.now()
    validOccurredAt(args.occurredAt, receivedAt)
    const clientEventId = boundedText(args.clientEventId, "Client event id", 200)
    const item = await ctx.db.get(args.itemId)
    if (!item || item.projectId !== args.projectId)
      throw new Error("Learning item does not belong to project")
    const existing = await findEvent(ctx, args.projectId, clientEventId)
    if (existing) {
      if (existing.itemId !== args.itemId || existing.answerMode !== "recall")
        throw new Error("Client event id is already used for another event")
      return { eventId: existing._id, alreadyRecorded: true }
    }
    const eventId = await ctx.db.insert("studyEvents", {
      clientEventId,
      projectId: args.projectId,
      itemId: args.itemId,
      conceptId: item.conceptId,
      occurredAt: args.occurredAt,
      receivedAt,
      eventType: "answer",
      outcome: args.outcome,
      answerMode: "recall",
    })
    if ((item.lastAnsweredAt ?? 0) <= args.occurredAt)
      await ctx.db.patch(item._id, {
        lastOutcome: args.outcome,
        lastAnsweredAt: args.occurredAt,
      })
    const reviewProgress = await recomputeReview(
      ctx,
      args.projectId,
      item.conceptId,
      receivedAt
    )
    await saveReview(
      ctx,
      args.projectId,
      item.conceptId,
      reviewProgress.review,
      reviewProgress.answeredQuestionCount,
      receivedAt
    )
    return { eventId, alreadyRecorded: false }
  },
})

/**
 * Returns the answer to a single-choice question so the learner can check an
 * answer recalled from memory. Records nothing; the learner's verdict goes
 * through `recordRecallEvent`. Other question types return null.
 */
export const revealAnswer = query({
  args: { projectId: v.id("projects"), itemId: v.id("learningItems") },
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.itemId)
    if (!item || item.projectId !== args.projectId) return null
    if (item.type !== "single-choice" || !item.correctOptionId) return null
    const option = item.options?.find((entry) => entry.id === item.correctOptionId)
    if (!option) return null
    return { answer: option.text, body: item.body }
  },
})

/**
 * Re-runs every concept's review schedule from its answer log. Run once after
 * the switch to FSRS so concepts answered under the old fixed intervals get
 * FSRS due dates: `npx convex run learning:rescheduleReviews`. Safe to repeat;
 * a project is processed per call when the library is large.
 */
export const rescheduleReviews = internalMutation({
  args: { projectId: v.optional(v.id("projects")) },
  handler: async (ctx, args) => {
    const reviews = args.projectId
      ? await ctx.db
          .query("conceptReviews")
          .withIndex("by_project_concept", (q) => q.eq("projectId", args.projectId!))
          .collect()
      : await ctx.db.query("conceptReviews").collect()
    const now = Date.now()
    for (const review of reviews) {
      const progress = await recomputeReview(ctx, review.projectId, review.conceptId, now)
      await saveReview(
        ctx,
        review.projectId,
        review.conceptId,
        progress.review,
        progress.answeredQuestionCount,
        now
      )
    }
    return { rescheduled: reviews.length }
  },
})
