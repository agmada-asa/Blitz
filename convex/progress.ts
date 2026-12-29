/**
 * Supplies Home's habit summary: today's XP against the daily goal, the
 * streak, the last seven days, what to continue, and how much is waiting to
 * be reviewed. XP comes from answered questions and Teach milestones.
 *
 * The app reads Home's summary in two halves, so that answering or the minute
 * changing does not reread months of history: `todayHistory` covers the days
 * before today, `todayLive` covers what can change today, and
 * `summarizeToday` in `lib/progress.ts` joins them. `today` returns the joined
 * summary in one query for the MCP server, reminders and older tabs.
 */

import { v } from "convex/values"

import { mutation, query, type QueryCtx } from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import { receivedLessonStarted } from "./units"
import { answersToStrong, conceptStrength } from "../lib/drill"
import { readiness as moduleReadiness } from "../lib/learning/fsrs"
import {
  addStudy,
  COMBO_FULL_RUN,
  COMBO_GAP_MS,
  computeStreak,
  DAILY_GOAL_RANGE,
  DEFAULT_DAILY_GOAL_XP,
  DEFAULT_REMINDER_HOUR,
  localDayKey,
  REVIEW_SESSION_SIZE,
  scoreAnswers,
  summarizeSession,
  summarizeToday,
} from "../lib/progress"

/** Days of history read to compute the streak. */
const HISTORY_DAYS = 120

const DAY_MS = 86_400_000

/** Recent chats inspected to find the Teach session to continue. */
const RECENT_CHATS = 60

/** Returns the saved study preferences, filling in defaults. */
async function preferences(ctx: Pick<QueryCtx, "db">) {
  const saved = await ctx.db
    .query("studyPreferences")
    .withIndex("by_scope", (q) => q.eq("scope", "global"))
    .unique()
  return {
    goal: saved?.dailyGoalXp ?? DEFAULT_DAILY_GOAL_XP,
    reminderHour:
      saved?.reminderHour === undefined ? DEFAULT_REMINDER_HOUR : saved.reminderHour,
  }
}

/** Clamps a browser's `Date#getTimezoneOffset()` to real offsets. */
function clampOffset(tzOffsetMinutes: number): number {
  return Math.max(-840, Math.min(840, Math.round(tzOffsetMinutes)))
}

/** The answer fields XP is scored from. */
function timedAnswer(event: Doc<"studyEvents">) {
  return {
    id: String(event._id),
    occurredAt: event.occurredAt,
    correct: event.outcome === "correct",
  }
}

/**
 * Reads the answers and Teach milestones from `since`.
 * @param before When set, only what happened before it, so later activity does not re-run the query.
 */
async function activityBetween(ctx: Pick<QueryCtx, "db">, since: number, before?: number) {
  const answers = await ctx.db
    .query("studyEvents")
    .withIndex("by_eventType_occurredAt", (q) => {
      const from = q.eq("eventType", "answer").gte("occurredAt", since)
      return before === undefined ? from : from.lt("occurredAt", before)
    })
    .collect()
  const milestones = await ctx.db
    .query("learningActivity")
    .withIndex("by_occurredAt", (q) => {
      const from = q.gte("occurredAt", since)
      return before === undefined ? from : from.lt("occurredAt", before)
    })
    .collect()
  return {
    answers: answers.map(timedAnswer),
    milestones: milestones.map(({ kind, occurredAt }) => ({ kind, occurredAt })),
  }
}

/**
 * Reads the answers and Teach milestones from the streak window and totals
 * XP per local day.
 * @param tzOffsetMinutes The browser's `Date#getTimezoneOffset()`, clamped to real offsets.
 * @param now Client clock.
 */
async function studyHistory(ctx: Pick<QueryCtx, "db">, tzOffsetMinutes: number, now: number) {
  const offset = clampOffset(tzOffsetMinutes)
  const { answers, milestones } = await activityBetween(ctx, now - HISTORY_DAYS * DAY_MS)
  const { days, scored } = addStudy({ days: [], carry: null }, answers, milestones, offset)
  return { offset, xpByDay: new Map(days), scoredAnswers: scored }
}

/** Returns the most recently used Teach session that still has sections to go. */
async function resumeLesson(ctx: Pick<QueryCtx, "db">) {
  const chats = await ctx.db
    .query("workspaceChats")
    .withIndex("by_updatedAt")
    .order("desc")
    .take(RECENT_CHATS)
  for (const chat of chats) {
    if (chat.purpose !== "teach" || !chat.unitId || chat.isArchived || !chat.projectId) continue
    const total = chat.teachOutline?.sections.length ?? 0
    const index = chat.teachSectionIndex ?? 0
    if (total && index >= total) continue
    // A lesson that came in a file is nothing to go back to until it is begun.
    if (chat.teachReceivedSectionIds && !receivedLessonStarted(chat)) continue
    const unit = await ctx.db.get(chat.unitId)
    const project = await ctx.db.get(chat.projectId)
    if (!unit || !project) continue
    return {
      projectId: project._id as string,
      projectTitle: project.title,
      /** The project's look, for its icon on the card. */
      projectColour: project.colour,
      projectIcon: project.icon,
      unitId: unit._id as string,
      unitTitle: unit.title,
      detail: total
        ? `Section ${index + 1} of ${total}: ${chat.teachOutline!.sections[index].title}`
        : "Started",
      /** Sections in the unit's outline; 0 before the outline arrives. */
      sectionCount: total,
      /** Zero-based section being taught. */
      sectionIndex: index,
      /** Ids of sections actually taught, for the segmented bar. */
      taughtSectionIds: chat.teachTaughtSectionIds ?? [],
      /** Section ids in outline order. */
      sectionIds: chat.teachOutline?.sections.map((section) => section.id) ?? [],
    }
  }
  return null
}

/**
 * Counts the unit concepts due for review, reading only reviews that are due.
 * Only concepts from units count; older generated lessons are not part of
 * Teach, and archived modules are out of the daily review.
 * @param limit Stop counting here; `Infinity` for the exact total.
 */
async function countDue(ctx: Pick<QueryCtx, "db">, now: number, limit: number) {
  const projects = await ctx.db.query("projects").collect()
  let due = 0
  for (const project of projects) {
    if (project.archivedAt !== undefined || due >= limit) continue
    const range = ctx.db
      .query("conceptReviews")
      .withIndex("by_project_dueAt", (q) => q.eq("projectId", project._id).lte("dueAt", now))
    // A capped count takes one row at a time, so nothing past the cap is read.
    for await (const review of limit === Infinity ? await range.collect() : range) {
      if (review.attemptCount <= 0) continue
      const concept = await ctx.db.get(review.conceptId)
      if (concept?.unitId && ++due >= limit) break
    }
  }
  return due
}

/**
 * Returns Home's summary for the learner's local day.
 * @param tzOffsetMinutes The browser's `Date#getTimezoneOffset()`, so days follow local midnight.
 */
export const today = query({
  args: {
    tzOffsetMinutes: v.number(),
    /** Client clock rounded to the minute, so the day rolls over at local midnight. */
    now: v.number(),
  },
  handler: async (ctx, { tzOffsetMinutes, now }) => {
    const activity = await activityBetween(ctx, now - HISTORY_DAYS * DAY_MS)
    return summarizeToday(
      { days: [], carry: null },
      {
        ...activity,
        ...(await preferences(ctx)),
        resume: await resumeLesson(ctx),
        dueConcepts: await countDue(ctx, now, Infinity),
      },
      clampOffset(tzOffsetMinutes),
      now
    )
  },
})

/**
 * The finished days of Home's summary: XP per local day before today, and the
 * run carried over midnight. Its reads end where today starts, so it runs
 * again only when the day changes or an older answer arrives late.
 * @param dayStart When the learner's today began; see `localDayStart`.
 */
export const todayHistory = query({
  args: { dayStart: v.number(), tzOffsetMinutes: v.number() },
  handler: async (ctx, { dayStart, tzOffsetMinutes }) => {
    const { answers, milestones } = await activityBetween(
      ctx,
      dayStart - HISTORY_DAYS * DAY_MS,
      dayStart
    )
    const { days, carry } = addStudy(
      { days: [], carry: null },
      answers,
      milestones,
      clampOffset(tzOffsetMinutes)
    )
    return { days, carry }
  },
})

/**
 * What can change during a day in Home's summary: today's answers and
 * milestones, the preferences, the lesson to continue, and the concepts due,
 * counted no further than one review session (all Home and Review show).
 * @param dayStart When the learner's today began; see `localDayStart`.
 * @param now Client clock rounded to the minute, so reviews fall due as time passes.
 */
export const todayLive = query({
  args: { dayStart: v.number(), now: v.number() },
  handler: async (ctx, { dayStart, now }) => {
    const { answers, milestones } = await activityBetween(ctx, dayStart)
    return {
      answers: answers.map(({ occurredAt, correct }) => ({ occurredAt, correct })),
      milestones,
      ...(await preferences(ctx)),
      resume: await resumeLesson(ctx),
      dueConcepts: await countDue(ctx, now, REVIEW_SESSION_SIZE),
    }
  },
})

/** Saves the daily XP goal, bounded to a sensible range. */
export const setDailyGoal = mutation({
  args: { xp: v.number() },
  handler: async (ctx, { xp }) => {
    const value = Math.round(xp)
    if (!Number.isFinite(value) || value < DAILY_GOAL_RANGE.min || value > DAILY_GOAL_RANGE.max)
      throw new Error(`Choose a goal between ${DAILY_GOAL_RANGE.min} and ${DAILY_GOAL_RANGE.max} XP`)
    const existing = await ctx.db
      .query("studyPreferences")
      .withIndex("by_scope", (q) => q.eq("scope", "global"))
      .unique()
    if (existing) await ctx.db.patch(existing._id, { dailyGoalXp: value, updatedAt: Date.now() })
    else
      await ctx.db.insert("studyPreferences", {
        scope: "global",
        dailyGoalXp: value,
        updatedAt: Date.now(),
      })
  },
})

/** Returns the saved daily goal and reminder hour for Settings. */
export const dailyGoalSetting = query({
  args: {},
  handler: async (ctx) => {
    const { goal, reminderHour } = await preferences(ctx)
    return { xp: goal, reminderHour }
  },
})

/** Saves the desktop reminder hour (0–23), or turns reminders off with null. */
export const setReminderHour = mutation({
  args: { hour: v.union(v.number(), v.null()) },
  handler: async (ctx, { hour }) => {
    if (hour !== null && (!Number.isInteger(hour) || hour < 0 || hour > 23))
      throw new Error("Choose an hour between 0 and 23")
    const existing = await ctx.db
      .query("studyPreferences")
      .withIndex("by_scope", (q) => q.eq("scope", "global"))
      .unique()
    if (existing)
      await ctx.db.patch(existing._id, { reminderHour: hour, updatedAt: Date.now() })
    else
      await ctx.db.insert("studyPreferences", {
        scope: "global",
        dailyGoalXp: DEFAULT_DAILY_GOAL_XP,
        reminderHour: hour,
        updatedAt: Date.now(),
      })
  },
})

/**
 * Longest session a module-wide summary covers; older starts are clamped to
 * this, because those summaries scan every project's events by time. Unit
 * summaries read by concept and unit instead, so they cover the whole unit
 * however many days it took.
 */
const MAX_SESSION_MS = 12 * 60 * 60 * 1000

/** Reads the answers from `start` on for the concepts of one unit. */
async function unitAnswerEvents(
  ctx: Pick<QueryCtx, "db">,
  projectId: Id<"projects">,
  unitId: Id<"units">,
  start: number
) {
  const concepts = await ctx.db
    .query("concepts")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .collect()
  const events = await Promise.all(
    concepts
      .filter((concept) => concept.unitId === unitId)
      .map((concept) =>
        ctx.db
          .query("studyEvents")
          .withIndex("by_project_concept_occurredAt", (q) =>
            q.eq("projectId", projectId).eq("conceptId", concept._id).gte("occurredAt", start)
          )
          .collect()
      )
  )
  return events.flat().filter((event) => event.eventType === "answer")
}

/**
 * Scores some answers as the whole account's history would, reading only the
 * answers around them. A run reaches back through other units' answers, but
 * only until a gap, a wrong answer, or the length that earns the largest bonus,
 * so a few answers before each sitting are enough.
 * @param times When the answers to score happened.
 * @param since Where the scored history starts.
 * @returns Scores by event ID, correct for every answer at one of `times`.
 */
async function scoreInContext(ctx: Pick<QueryCtx, "db">, times: number[], since: number) {
  const ordered = [...times].sort((a, b) => a - b)
  const scores = new Map<string, { xp: number; run: number }>()
  for (let first = 0, last = 0; first < ordered.length; first = last + 1) {
    // One sitting: answers each within the combo gap of the one before.
    last = first
    while (last + 1 < ordered.length && ordered[last + 1] - ordered[last] <= COMBO_GAP_MS) last += 1
    const before = await ctx.db
      .query("studyEvents")
      .withIndex("by_eventType_occurredAt", (q) =>
        q.eq("eventType", "answer").gte("occurredAt", since).lt("occurredAt", ordered[first])
      )
      .order("desc")
      .take(COMBO_FULL_RUN - 1)
    const during = await ctx.db
      .query("studyEvents")
      .withIndex("by_eventType_occurredAt", (q) =>
        q.eq("eventType", "answer").gte("occurredAt", ordered[first]).lte("occurredAt", ordered[last])
      )
      .collect()
    const sitting = scoreAnswers([...before.reverse(), ...during].map(timedAnswer))
    // The rows before only set up the run; their own earlier answers are not read.
    for (const { answer, xp, run } of sitting.slice(before.length))
      scores.set(answer.id, { xp, run })
  }
  return scores
}

/**
 * The XP a unit has earned, from its lesson and from practice: the figure
 * `sessionSummary` gives for the unit since the beginning, without reading the
 * account's history.
 * @param now Client clock; the start of the day is enough.
 */
export const unitXp = query({
  args: { projectId: v.id("projects"), unitId: v.id("units"), now: v.number() },
  handler: async (ctx, { projectId, unitId, now }) => {
    const since = now - HISTORY_DAYS * DAY_MS
    const events = (await unitAnswerEvents(ctx, projectId, unitId, 0)).filter(
      (event) => event.outcome
    )
    const times = events.map((event) => event.occurredAt)
    // As `sessionSummary` does: once a unit has answers older than the streak
    // window, its runs are counted among its own answers alone.
    const scores = times.some((at) => at < since)
      ? null
      : await scoreInContext(ctx, times, since)
    const milestones = await ctx.db
      .query("learningActivity")
      .withIndex("by_unit_kind", (q) => q.eq("unitId", unitId))
      .collect()
    return summarizeSession(
      events.map((event) => ({
        conceptId: String(event.conceptId),
        correct: event.outcome === "correct",
        occurredAt: event.occurredAt,
        scored: scores?.get(String(event._id)),
      })),
      milestones
    ).xp
  },
})

/**
 * Summarises one study session for its end screen: answers, XP, Teach
 * sections, how each concept went and how strong it is now, and where today's
 * goal and streak stand.
 * @param since When the session started; answers and milestones from then on count.
 * @param projectId Module the session belongs to.
 * @param unitId When set, only that unit's concepts and milestones count.
 */
export const sessionSummary = query({
  args: {
    /** Omitted for a Review session, which mixes modules. */
    projectId: v.optional(v.id("projects")),
    unitId: v.optional(v.id("units")),
    since: v.number(),
    tzOffsetMinutes: v.number(),
    now: v.number(),
  },
  handler: async (ctx, { projectId, unitId, since, tzOffsetMinutes, now }) => {
    const start = unitId ? since : Math.max(since, now - MAX_SESSION_MS)
    const { offset, xpByDay, scoredAnswers } = await studyHistory(
      ctx,
      tzOffsetMinutes,
      now
    )
    const scoredById = new Map(
      scoredAnswers.map(({ answer, xp, run }) => [answer.id, { xp, run }])
    )
    const events = unitId && projectId
      ? await unitAnswerEvents(ctx, projectId, unitId, start)
      : await ctx.db
          .query("studyEvents")
          .withIndex("by_eventType_occurredAt", (q) =>
            q.eq("eventType", "answer").gte("occurredAt", start)
          )
          .collect()
    const concepts = new Map<string, { title: string; unitId?: string } | null>()
    const answers = []
    for (const event of events) {
      if ((projectId && event.projectId !== projectId) || !event.outcome) continue
      const key = String(event.conceptId)
      if (!concepts.has(key)) {
        const concept = await ctx.db.get(event.conceptId)
        concepts.set(
          key,
          concept ? { title: concept.title, unitId: concept.unitId && String(concept.unitId) } : null
        )
      }
      const concept = concepts.get(key)
      if (!concept || (unitId && concept.unitId !== String(unitId))) continue
      answers.push({
        conceptId: key,
        correct: event.outcome === "correct",
        occurredAt: event.occurredAt,
        scored: scoredById.get(String(event._id)),
      })
    }
    const milestones = unitId
      ? (
          await ctx.db
            .query("learningActivity")
            .withIndex("by_unit_kind", (q) => q.eq("unitId", unitId))
            .collect()
        ).filter((milestone) => milestone.occurredAt >= start)
      : (
          await ctx.db
            .query("learningActivity")
            .withIndex("by_occurredAt", (q) => q.gte("occurredAt", start))
            .collect()
        ).filter((milestone) => !projectId || milestone.projectId === projectId)
    const totals = summarizeSession(answers, milestones)
    const reviews = projectId
      ? await ctx.db
          .query("conceptReviews")
          .withIndex("by_project_dueAt", (q) => q.eq("projectId", projectId))
          .collect()
      : await ctx.db.query("conceptReviews").collect()
    const reviewByConcept = new Map(reviews.map((review) => [String(review.conceptId), review]))
    const { goal } = await preferences(ctx)
    const todayKey = localDayKey(now, offset)
    const streak = computeStreak(xpByDay, todayKey, goal)
    // When the session's last answer or milestone happened, so its time
    // stops there rather than growing while the summary stays open.
    let lastActivityAt: number | null = null
    for (const item of [...answers, ...milestones])
      lastActivityAt = Math.max(lastActivityAt ?? 0, item.occurredAt)
    return {
      ...totals,
      lastActivityAt,
      concepts: totals.concepts.slice(0, 8).map((tally) => {
        const review = reviewByConcept.get(tally.conceptId)
        const history = {
          attempts: review?.attemptCount ?? 0,
          correct: review?.correctCount ?? 0,
          consecutiveCorrect: review?.consecutiveCorrect ?? 0,
          ...(review?.lastOutcome ? { lastOutcome: review.lastOutcome } : {}),
        }
        return {
          ...tally,
          title: concepts.get(tally.conceptId)?.title ?? "",
          strength: conceptStrength(history),
          /** Right answers in a row still needed for the concept to be strong. */
          toStrong: answersToStrong(history),
        }
      }),
      today: { xp: xpByDay.get(todayKey) ?? 0, goal, streak },
    }
  },
})

/**
 * Estimates how ready a module is for its exam: the share of its unit
 * concepts the learner would likely recall today, from FSRS memory. Concepts
 * never answered count as not recalled, so the figure grows with coverage as
 * well as memory. See `readiness` in `lib/learning/fsrs.ts`.
 * @param now Client clock rounded to the minute, so the estimate decays live.
 */
export const readiness = query({
  args: { projectId: v.id("projects"), now: v.number() },
  handler: async (ctx, { projectId, now }) => {
    const concepts = (
      await ctx.db
        .query("concepts")
        .withIndex("by_project", (q) => q.eq("projectId", projectId))
        .collect()
    ).filter((concept) => concept.unitId)
    const reviews = await ctx.db
      .query("conceptReviews")
      .withIndex("by_project_concept", (q) => q.eq("projectId", projectId))
      .collect()
    const byConcept = new Map(reviews.map((review) => [String(review.conceptId), review]))
    return moduleReadiness(
      concepts.map((concept) => {
        const review = byConcept.get(String(concept._id))
        if (!review || review.attemptCount <= 0) return null
        // Rows written before FSRS have no memory yet; treat the last answer as
        // a fresh first review until `learning:rescheduleReviews` has run.
        return (
          review.memory ?? {
            stability: review.lastOutcome === "correct" ? 2 : 0.2,
            lastReviewAt: review.lastAttemptAt ?? review.updatedAt,
          }
        )
      }),
      now
    )
  },
})
