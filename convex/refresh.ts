/**
 * Refresher decks: flashcards written from a unit's taught Teach lesson, for
 * going back over the unit before an exam.
 *
 * A run is started here, written in the background by
 * `lib/server/refresh-deck.ts` and saved back here; the Refresh screen follows
 * the unit's newest run and shows its latest ready deck. A deck is marked out
 * of date once the lesson it was written from changes (a section taught,
 * taught again or updated), so the learner can ask for new cards. Rules for the deck itself live in
 * `lib/refresh.ts`.
 */

import { v } from "convex/values"

import { mutation, query, type QueryCtx } from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import { isPracticeQuestion } from "./practice"
import { refreshDeckFields } from "./refreshFields"
import { conceptStrength } from "../lib/drill"
import { MAX_REFRESH_CARDS, refreshConceptKey, refreshLessonKey } from "../lib/refresh"

/** A run older than this is treated as abandoned, matching the provider turn's ten-minute cap. */
const REFRESH_LEASE_MS = 10 * 60 * 1000

/** Returns the unit's most recently used Teach session, if any. */
async function latestTeachChat(ctx: Pick<QueryCtx, "db">, unitId: Id<"units">) {
  return ctx.db
    .query("workspaceChats")
    .withIndex("by_unit_updatedAt", (q) => q.eq("unitId", unitId))
    .order("desc")
    .first()
}

/**
 * Whether a Teach session has taught anything a deck could replay: at least one
 * section taught. A unit finished with every section skipped by the pre-check
 * has nothing to replay, so it doesn't count.
 */
function hasTaughtLesson(chat: Doc<"workspaceChats"> | null): boolean {
  return Boolean(chat?.teachOutline?.sections.length && chat.teachTaughtSectionIds?.length)
}

/**
 * Loads a Teach session's messages, oldest first, in the shape the lesson
 * reader in `lib/refresh.ts` takes.
 */
async function lessonMessages(ctx: Pick<QueryCtx, "db">, chatId: Id<"workspaceChats">) {
  const messages = await ctx.db
    .query("workspaceChatMessages")
    .withIndex("by_chat_createdAt", (q) => q.eq("chatId", chatId))
    .order("asc")
    .collect()
  return messages.map((message) => ({
    id: String(message._id),
    role: message.role,
    status: message.status,
    content: message.content,
    clientMessageId: message.clientMessageId ?? null,
    replacesMessageId: message.replacesMessageId ? String(message.replacesMessageId) : null,
    redoSectionId: message.redoSectionId ?? null,
    createdAt: message.createdAt,
    citations: message.citations ?? [],
  }))
}

/**
 * Returns what the background writer needs for one unit: titles, the Teach
 * outline, the session's messages and the lesson's key, which `save` stores to
 * tell when the deck is out of date. Source files are not included; a deck is
 * written from the lesson only.
 * @returns Null when the unit is gone or has no taught lesson.
 */
export const lessonContext = query({
  args: { unitId: v.id("units") },
  handler: async (ctx, { unitId }) => {
    const unit = await ctx.db.get(unitId)
    if (!unit) return null
    const project = await ctx.db.get(unit.projectId)
    const chat = await latestTeachChat(ctx, unitId)
    if (!project || !chat?.teachOutline || !hasTaughtLesson(chat)) return null
    const messages = await lessonMessages(ctx, chat._id)
    return {
      moduleTitle: project.title,
      unitTitle: unit.title,
      chatId: chat._id,
      outline: chat.teachOutline,
      messages,
      lessonKey: refreshLessonKey(chat.teachOutline, messages),
    }
  },
})

/**
 * Starts writing a refresher deck for a unit unless a run is already under way.
 * @param onlyIfNone Skip when the unit has ever had a deck run, for the
 *   automatic deck written when a unit is finished.
 * @returns The run's ID and whether it was already running (or skipped), or
 *   `untaught` with no run when the unit has no lesson to refresh yet. Returned
 *   rather than thrown so callers can tell it apart from a failure.
 * @throws When the unit is gone.
 */
export const start = mutation({
  args: { unitId: v.id("units"), onlyIfNone: v.optional(v.boolean()) },
  handler: async (
    ctx,
    { unitId, onlyIfNone }
  ): Promise<
    | { untaught: true }
    | { untaught: false; deckId: Id<"refreshDecks">; alreadyRunning: boolean }
  > => {
    const unit = await ctx.db.get(unitId)
    if (!unit) throw new Error("Unit not found")
    if (!hasTaughtLesson(await latestTeachChat(ctx, unitId))) return { untaught: true }
    const latest = await ctx.db
      .query("refreshDecks")
      .withIndex("by_unit_startedAt", (q) => q.eq("unitId", unitId))
      .order("desc")
      .first()
    if (onlyIfNone && latest) return { untaught: false, deckId: latest._id, alreadyRunning: true }
    const now = Date.now()
    if (latest?.status === "running" && latest.startedAt > now - REFRESH_LEASE_MS)
      return { untaught: false, deckId: latest._id, alreadyRunning: true }
    if (latest?.status === "running")
      await ctx.db.patch(latest._id, {
        status: "failed",
        error: "The previous run stopped before finishing.",
        finishedAt: now,
      })
    const deckId = await ctx.db.insert("refreshDecks", {
      projectId: unit.projectId,
      unitId,
      status: "running",
      startedAt: now,
    })
    return { untaught: false, deckId, alreadyRunning: false }
  },
})

/**
 * Saves a validated deck on its run and removes the unit's older runs, so a
 * unit keeps one deck. Refuses a run that is no longer active, such as one
 * whose unit was removed or that a newer run replaced after its lease ran out.
 */
export const save = mutation({
  args: {
    deckId: v.id("refreshDecks"),
    chatId: v.id("workspaceChats"),
    lessonAt: v.number(),
    /** `refreshLessonKey` of the lesson the deck was written from. */
    lessonKey: v.string(),
    deck: refreshDeckFields,
  },
  handler: async (ctx, { deckId, chatId, lessonAt, lessonKey, deck }) => {
    const run = await ctx.db.get(deckId)
    if (!run || run.status !== "running") throw new Error("Refresher run is not active")
    if (!deck.cards.length || deck.cards.length > MAX_REFRESH_CARDS)
      throw new Error("A deck needs between 1 and 30 cards")
    const chat = await ctx.db.get(chatId)
    if (!chat || chat.unitId !== run.unitId) throw new Error("The lesson is not this unit's")
    await ctx.db.patch(deckId, {
      status: "ready",
      chatId,
      lessonAt,
      lessonKey,
      deck,
      finishedAt: Date.now(),
    })
    const older = await ctx.db
      .query("refreshDecks")
      .withIndex("by_unit_startedAt", (q) => q.eq("unitId", run.unitId).lt("startedAt", run.startedAt))
      .collect()
    for (const row of older) if (row.status !== "running") await ctx.db.delete(row._id)
  },
})

/**
 * Marks a run failed with a learner-facing reason; a finished run is left
 * alone. Older failed runs of the unit are deleted, since only the newest
 * failure is ever shown, so repeated failures don't pile up.
 */
export const fail = mutation({
  args: { deckId: v.id("refreshDecks"), error: v.string() },
  handler: async (ctx, { deckId, error }) => {
    const run = await ctx.db.get(deckId)
    if (!run || run.status !== "running") return
    await ctx.db.patch(deckId, { status: "failed", error: error.slice(0, 300), finishedAt: Date.now() })
    const older = await ctx.db
      .query("refreshDecks")
      .withIndex("by_unit_status_startedAt", (q) =>
        q.eq("unitId", run.unitId).eq("status", "failed").lt("startedAt", run.startedAt)
      )
      .collect()
    for (const row of older) await ctx.db.delete(row._id)
  },
})

/** Finds a project's topics that need work in practice, by the unit they are in. */
async function weakConceptKeys(
  ctx: Pick<QueryCtx, "db">,
  projectId: Id<"projects">
): Promise<Map<Id<"units">, string[]>> {
  const reviews = await ctx.db
    .query("conceptReviews")
    .withIndex("by_project_concept", (q) => q.eq("projectId", projectId))
    .collect()
  const keys = new Map<Id<"units">, string[]>()
  for (const review of reviews) {
    const strength = conceptStrength({
      attempts: review.attemptCount,
      correct: review.correctCount,
      consecutiveCorrect: review.consecutiveCorrect,
      ...(review.lastOutcome ? { lastOutcome: review.lastOutcome } : {}),
    })
    if (strength !== "weak") continue
    const concept = await ctx.db.get(review.conceptId)
    if (concept?.unitId)
      keys.set(concept.unitId, [...(keys.get(concept.unitId) ?? []), refreshConceptKey(concept.title)])
  }
  return keys
}

/**
 * Each of a project's units with its cards, in unit order, for the project's
 * Cards tab: its latest ready deck, the topics in it that need work, whether its
 * lesson has taught anything to write cards from, and its newest run. Whether a
 * deck is out of date is left to `forUnit`, since finding out means reading the
 * whole lesson.
 *
 * Like `forUnit` it takes no clock; the screen compares `staleAt` with its own.
 */
export const forProject = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    const units = await ctx.db
      .query("units")
      .withIndex("by_project_order", (q) => q.eq("projectId", projectId))
      .collect()
    const weak = await weakConceptKeys(ctx, projectId)
    return Promise.all(
      units.map(async (unit) => {
        const newest = await ctx.db
          .query("refreshDecks")
          .withIndex("by_unit_startedAt", (q) => q.eq("unitId", unit._id))
          .order("desc")
          .first()
        // Looked up on its own, so a newer failed or running attempt never hides a ready deck.
        const ready = await ctx.db
          .query("refreshDecks")
          .withIndex("by_unit_status_startedAt", (q) => q.eq("unitId", unit._id).eq("status", "ready"))
          .order("desc")
          .first()
        return {
          id: unit._id,
          title: unit.title,
          deck: ready?.deck
            ? {
                cards: ready.deck.cards,
                sections: ready.deck.sections,
                writtenAt: ready.finishedAt ?? ready.startedAt,
              }
            : null,
          /** Topics that need work, as `refreshConceptKey` writes them. */
          weak: weak.get(unit._id) ?? [],
          taught: hasTaughtLesson(await latestTeachChat(ctx, unit._id)),
          run: newest ? { status: newest.status, staleAt: newest.startedAt + REFRESH_LEASE_MS } : null,
        }
      })
    )
  },
})

/**
 * Everything the Refresh screen shows for one unit: its latest ready deck and
 * whether the lesson has moved on since, the newest run's state, the unit's
 * practice concepts (to mark cards missed in practice and link "Practise
 * these" to a drill), and the next unit with a lesson to refresh.
 *
 * It takes no clock, so it only reruns when this data changes: the screen
 * compares a running run's `staleAt` with its own clock to spot one that
 * stopped without finishing.
 * @returns Null when the unit is gone.
 */
export const forUnit = query({
  args: { unitId: v.id("units") },
  handler: async (ctx, { unitId }) => {
    const unit = await ctx.db.get(unitId)
    if (!unit) return null
    const project = await ctx.db.get(unit.projectId)
    if (!project) return null
    const chat = await latestTeachChat(ctx, unitId)
    const newest = await ctx.db
      .query("refreshDecks")
      .withIndex("by_unit_startedAt", (q) => q.eq("unitId", unitId))
      .order("desc")
      .first()
    // Looked up on its own, so any number of failed or running attempts since
    // never hide the deck the learner already has.
    const ready = await ctx.db
      .query("refreshDecks")
      .withIndex("by_unit_status_startedAt", (q) => q.eq("unitId", unitId).eq("status", "ready"))
      .order("desc")
      .first()

    // A deck is out of date once the lesson it was written from has changed
    // (a section added, taught again or updated), or the unit has a different
    // Teach session. One that came in a file was written from the whole lesson
    // the sender had, so it stays right while that lesson is worked through.
    let outdated = false
    if (ready?.received) outdated = Boolean(chat && !chat.teachReceivedSectionIds)
    else if (ready && chat)
      outdated =
        ready.chatId !== chat._id ||
        (chat.teachOutline !== undefined &&
          ready.lessonKey !== refreshLessonKey(chat.teachOutline, await lessonMessages(ctx, chat._id)))

    // Practice concepts in this unit, keyed by name so cards can find theirs.
    const items = (
      await ctx.db
        .query("learningItems")
        .withIndex("by_unit", (q) => q.eq("unitId", unitId))
        .collect()
    ).filter(isPracticeQuestion)
    const drillable = new Set(items.map((item) => String(item.conceptId)))
    const concepts = []
    for (const concept of await ctx.db
      .query("concepts")
      .withIndex("by_project", (q) => q.eq("projectId", unit.projectId))
      .collect()) {
      if (concept.unitId !== unitId) continue
      const review = await ctx.db
        .query("conceptReviews")
        .withIndex("by_project_concept", (q) =>
          q.eq("projectId", unit.projectId).eq("conceptId", concept._id)
        )
        .first()
      concepts.push({
        id: concept._id,
        key: refreshConceptKey(concept.title),
        strength: conceptStrength({
          attempts: review?.attemptCount ?? 0,
          correct: review?.correctCount ?? 0,
          consecutiveCorrect: review?.consecutiveCorrect ?? 0,
          ...(review?.lastOutcome ? { lastOutcome: review.lastOutcome } : {}),
        }),
        drillable: drillable.has(String(concept._id)),
      })
    }

    // The next unit along the path with a lesson to refresh.
    const units = await ctx.db
      .query("units")
      .withIndex("by_project_order", (q) => q.eq("projectId", unit.projectId))
      .collect()
    let nextUnit: { id: Id<"units">; title: string } | null = null
    for (const candidate of units.slice(units.findIndex((entry) => entry._id === unitId) + 1)) {
      if (!hasTaughtLesson(await latestTeachChat(ctx, candidate._id))) continue
      nextUnit = { id: candidate._id, title: candidate.title }
      break
    }

    return {
      projectId: unit.projectId,
      projectTitle: project.title,
      unitTitle: unit.title,
      taught: hasTaughtLesson(chat),
      deck: ready?.deck ? { ...ready.deck, writtenAt: ready.finishedAt ?? ready.startedAt } : null,
      outdated,
      run: newest
        ? {
            status: newest.status,
            error: newest.error ?? null,
            startedAt: newest.startedAt,
            // A running run still going at this time never will; the screen then shows it as failed.
            staleAt: newest.startedAt + REFRESH_LEASE_MS,
          }
        : null,
      concepts,
      nextUnit,
    }
  },
})
