/**
 * What the server reads to make a `.blitz` file, and what it writes to add one.
 *
 * Reading goes a unit and a source at a time, since a whole project can be
 * more than one query may read. Writing does too, so an addition isn't one
 * transaction: the server keeps a list of what it has added and `undo` takes
 * it all out again if a later step fails. Exam papers are saved through
 * `exam.savePaper`, and labs and recordings live in the project's folder.
 *
 * Nothing about the person sharing is read here: no answers, attempts, marks,
 * review state, or questions they asked the tutor.
 */
import { v } from "convex/values"

import { api } from "./_generated/api"
import { mutation, query } from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import { citationFields } from "./citationFields"
import { unitConcept } from "./practice"
import { quizFromItem, quizItemFields, quizValidator } from "./quizFields"
import { refreshDeckFields } from "./refreshFields"
import { addSourceToUnit, setSourceUnitIds, sourcesInUnit, unitIdsForSource } from "./sourceUnits"
import { teachOutlineFields } from "./teachFields"
import { deletionPlan, planChat, runDeletion } from "./workspaceChats"
import { TEACH_QUICK_REPLIES } from "../lib/teach"

/** Longest project or unit title stored. */
const MAX_TITLE = 160

/** Most chunks read in one call. */
const MAX_CHUNKS = 500

/** Trims a title and keeps it to a line. */
function cleanTitle(title: string): string {
  const value = title.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE)
  if (!value) throw new Error("A title is required")
  return value
}

/** Whether a question can be shared as practice: answerable, live, and not from a lesson or an exam. */
function isSharedQuestion(item: Doc<"learningItems">): boolean {
  return (
    item.type !== "explain" &&
    !item.archivedAt &&
    Boolean(item.question) &&
    item.origin !== "teach" &&
    item.origin !== "exam"
  )
}

/**
 * Lists what a project has to share, apart from what is inside its units:
 * their titles, its source files without their text, its finished exams and
 * which unit each lab is in. Null when the project is gone.
 */
export const project = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    const found = await ctx.db.get(projectId)
    if (!found) return null
    const units = await ctx.db
      .query("units")
      .withIndex("by_project_order", (q) => q.eq("projectId", projectId))
      .collect()
    const papers = await ctx.db
      .query("examPapers")
      .withIndex("by_project_createdAt", (q) => q.eq("projectId", projectId))
      .collect()
    // An uploaded paper stays out of the course files, and its questions are shared as an exam.
    const examSources = new Set<string>()
    for (const paper of papers)
      for (const id of [paper.sourceId, paper.solutionsSourceId]) if (id) examSources.add(id)
    const sources = []
    for await (const source of ctx.db
      .query("sources")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))) {
      if (examSources.has(source._id) || source.status !== "ready") continue
      sources.push({
        id: source._id,
        filename: source.filename,
        kind: source.kind,
        unitIds: await unitIdsForSource(ctx, source),
        reference: source.role === "reference",
        hash: source.contentHash ?? null,
        originalUrl: source.originalUrl ?? null,
        mimeType: source.mimeType ?? null,
        relativeKey: source.relativeKey ?? null,
        sizeBytes: source.sizeBytes ?? 0,
        /** Length of the text stored on the row, which is cut short for the longest files. */
        textLength: source.extractedText.length,
      })
    }
    const labs = await ctx.db
      .query("labs")
      .withIndex("by_project_createdAt", (q) => q.eq("projectId", projectId))
      .collect()
    return {
      title: found.title,
      labs: labs.map((lab) => ({ id: lab._id, folder: lab.app.folder, unitId: lab.unitId ?? null })),
      units: units.map((unit) => ({ id: unit._id, title: unit.title })),
      sources,
      exams: papers
        .filter((paper) => paper.status === "ready" && !paper.deletedAt && paper.questions.length)
        .map((paper) => ({ id: paper._id, title: paper.title, questions: paper.questions.length })),
    }
  },
})

/** Returns a unit's lesson: its outline and messages. Null when it hasn't been planned. */
export const lesson = query({
  args: { unitId: v.id("units") },
  handler: async (ctx, { unitId }) => {
    const chat = await ctx.db
      .query("workspaceChats")
      .withIndex("by_unit_updatedAt", (q) => q.eq("unitId", unitId))
      .order("desc")
      .first()
    if (!chat?.teachOutline || chat.purpose !== "teach" || chat.isArchived) return null
    const messages = await ctx.db
      .query("workspaceChatMessages")
      .withIndex("by_chat_createdAt", (q) => q.eq("chatId", chat._id))
      .collect()
    const parts = await ctx.db
      .query("receivedLessonParts")
      .withIndex("by_chat_section", (q) => q.eq("chatId", chat._id))
      .collect()
    // Sections of a lesson that was itself received, which the learner hasn't reached yet.
    const waiting = parts.filter(
      (part) =>
        chat.teachReceivedSectionIds?.includes(part.sectionId) &&
        !chat.teachTaughtSectionIds?.includes(part.sectionId)
    )
    return {
      chatId: chat._id,
      outline: chat.teachOutline,
      messages: messages.map((message) => ({
        id: String(message._id),
        role: message.role,
        status: message.status,
        content: message.content,
        clientMessageId: message.clientMessageId,
        replacesMessageId: message.replacesMessageId ? String(message.replacesMessageId) : null,
        redoSectionId: message.redoSectionId ?? null,
        citations: message.citations ?? [],
      })),
      waiting: waiting.map(({ sectionId, content, citations }) => ({ sectionId, content, citations })),
    }
  },
})

/** Returns a unit's practice questions with their answer keys, its reminders, and its latest finished cards. */
export const practice = query({
  args: { unitId: v.id("units") },
  handler: async (ctx, { unitId }) => {
    const items = await ctx.db
      .query("learningItems")
      .withIndex("by_unit", (q) => q.eq("unitId", unitId))
      .collect()
    const ready = await ctx.db
      .query("refreshDecks")
      .withIndex("by_unit_status_startedAt", (q) => q.eq("unitId", unitId).eq("status", "ready"))
      .order("desc")
      .first()
    return {
      questions: items.filter(isSharedQuestion).map(quizFromItem),
      recaps: items
        .filter((item) => item.type === "explain" && item.origin === "bank" && !item.archivedAt)
        .map((item) => ({ concept: item.title, title: item.title, body: item.body })),
      deck: ready?.deck ?? null,
      /** The lesson the cards were written from, which may have been restarted since. */
      deckChatId: ready?.chatId ?? null,
      /** Whether the cards came in a shared file, so were never written from this learner's lesson. */
      deckReceived: ready?.received === true,
    }
  },
})

/** Returns a page of a source's chunks, which together hold the whole text of a file too long for its row. */
export const sourceChunks = query({
  args: { sourceId: v.id("sources"), after: v.number() },
  handler: async (ctx, { sourceId, after }) => {
    const chunks = await ctx.db
      .query("sourceChunks")
      .withIndex("by_source_ordinal", (q) => q.eq("sourceId", sourceId).gt("ordinal", after))
      .take(MAX_CHUNKS)
    return chunks.map(({ ordinal, text, startOffset, endOffset }) => ({ ordinal, text, startOffset, endOffset }))
  },
})

/** Returns a finished paper with its answers and mark scheme, and nothing about anyone's attempts at it. */
export const paper = query({
  args: { paperId: v.id("examPapers") },
  handler: async (ctx, { paperId }) => {
    const found = await ctx.db.get(paperId)
    if (!found || found.status !== "ready" || found.deletedAt || !found.questions.length) return null
    return {
      projectId: found.projectId,
      kind: found.kind,
      title: found.title,
      durationMinutes: found.durationMinutes ?? null,
      statedTotalMarks: found.statedTotalMarks ?? null,
      questions: found.questions,
    }
  },
})

/** Adds units to the end of a project's path, in the order given. */
export const addUnits = mutation({
  args: { projectId: v.id("projects"), titles: v.array(v.string()) },
  handler: async (ctx, { projectId, titles }) => {
    if (!(await ctx.db.get(projectId))) throw new Error("Project not found")
    const last = await ctx.db
      .query("units")
      .withIndex("by_project_order", (q) => q.eq("projectId", projectId))
      .order("desc")
      .first()
    const now = Date.now()
    const ids: Id<"units">[] = []
    for (const [index, title] of titles.entries())
      ids.push(
        await ctx.db.insert("units", {
          projectId,
          title: cleanTitle(title),
          titleSource: "user",
          order: (last?.order ?? 0) + index + 1,
          createdAt: now + index,
          updatedAt: now + index,
        })
      )
    return ids
  },
})

/**
 * Adds a course file to the units it teaches, or shares the project's own copy
 * with them when it already has that file or that text.
 *
 * @param text As much of the text as a row holds. The rest is only in the chunks.
 * @param fingerprint Names the whole text, so adding the same one twice is noticed.
 * @param hash SHA-256 of the original, whether or not it came along.
 * @param original Where the original is stored, when it did.
 * @returns The source, whether it is new, and the units it joined.
 */
export const addSource = mutation({
  args: {
    projectId: v.id("projects"),
    unitIds: v.array(v.id("units")),
    filename: v.string(),
    kind: v.union(v.literal("pdf"), v.literal("markdown"), v.literal("text"), v.literal("paste")),
    reference: v.boolean(),
    originalUrl: v.optional(v.string()),
    text: v.string(),
    fingerprint: v.string(),
    hash: v.optional(v.string()),
    original: v.optional(
      v.object({ relativeKey: v.string(), mimeType: v.optional(v.string()), sizeBytes: v.number() })
    ),
  },
  handler: async (ctx, args) => {
    if (!(await ctx.db.get(args.projectId))) throw new Error("Project not found")
    for (const unitId of args.unitIds)
      if ((await ctx.db.get(unitId))?.projectId !== args.projectId) throw new Error("Unit not found")
    const { hash } = args
    const existing =
      (hash
        ? await ctx.db
            .query("sources")
            .withIndex("by_project_contentHash", (q) => q.eq("projectId", args.projectId).eq("contentHash", hash))
            .first()
        : null) ??
      (await ctx.db
        .query("sources")
        .withIndex("by_project_fingerprint", (q) =>
          q.eq("projectId", args.projectId).eq("importFingerprint", args.fingerprint)
        )
        .first())
    if (existing && existing.status === "ready") {
      // A reference belongs to the whole project, so it joins no unit and there is nothing to take back.
      if (existing.role === "reference") return { sourceId: existing._id, created: false, joined: [] }
      const before = new Set(await unitIdsForSource(ctx, existing))
      for (const unitId of args.unitIds) await addSourceToUnit(ctx, existing, unitId)
      return { sourceId: existing._id, created: false, joined: args.unitIds.filter((id) => !before.has(id)) }
    }
    const sourceId = await ctx.db.insert("sources", {
      projectId: args.projectId,
      filename: args.filename.trim().slice(0, 255) || "Source",
      kind: args.kind,
      extractedText: args.text,
      importFingerprint: args.fingerprint,
      ...(args.originalUrl && /^https?:\/\//i.test(args.originalUrl) ? { originalUrl: args.originalUrl } : {}),
      ...(args.reference ? { role: "reference" as const } : {}),
      // Only a file whose bytes are here is the same file as an upload with this hash.
      ...(args.original ? { ...args.original, ...(hash ? { contentHash: hash } : {}) } : {}),
      ...(args.text.trim() ? {} : { unsupported: true }),
      status: "ready",
      createdAt: Date.now(),
    })
    if (!args.reference && args.unitIds.length)
      await setSourceUnitIds(ctx, (await ctx.db.get(sourceId))!, args.unitIds)
    return { sourceId, created: true, joined: args.unitIds }
  },
})

/**
 * Starts a unit's lesson from a shared one: its plan and quick check are in it,
 * and the written sections wait in `receivedLessonParts`, added by
 * `addLessonPart` first to last.
 *
 * @param opening The outline and quick check, as the tutor first sent them.
 */
export const addLesson = mutation({
  args: { unitId: v.id("units"), outline: teachOutlineFields, opening: v.string() },
  handler: async (ctx, { unitId, outline, opening }) => {
    const unit = await ctx.db.get(unitId)
    if (!unit) throw new Error("Unit not found")
    const now = Date.now()
    const covered = await sourcesInUnit(ctx, unitId)
    const chatId = await ctx.db.insert("workspaceChats", {
      projectId: unit.projectId,
      purpose: "teach",
      unitId,
      title: `Teach: ${unit.title}`,
      teachOutline: outline,
      teachSectionIndex: 0,
      teachTaughtSectionIds: [],
      teachReceivedSectionIds: [],
      // The sender's lesson was planned from these, so none of them is new to it.
      // One that couldn't be read wasn't in the lesson, and may be readable later.
      teachCoveredSourceIds: covered.filter((source) => !source.unsupported).map((source) => source._id),
      isUnread: false,
      isPinned: false,
      agentAccess: "ask",
      agentAutonomy: "approval",
      status: "idle",
      createdAt: now,
      updatedAt: now,
    })
    const clientMessageId = `received-${chatId}`
    for (const [index, message] of [
      { role: "user" as const, content: TEACH_QUICK_REPLIES.start },
      { role: "assistant" as const, content: opening },
    ].entries())
      await ctx.db.insert("workspaceChatMessages", {
        chatId,
        clientMessageId,
        ...message,
        status: "completed",
        createdAt: now + index,
        updatedAt: now + index,
      })
    return chatId
  },
})

/** Puts one written section, or the recap as `done`, by for when the learner reaches it. */
export const addLessonPart = mutation({
  args: {
    chatId: v.id("workspaceChats"),
    sectionId: v.string(),
    content: v.string(),
    citations: v.array(citationFields),
  },
  handler: async (ctx, { chatId, sectionId, content, citations }) => {
    const chat = await ctx.db.get(chatId)
    if (!chat?.teachReceivedSectionIds) throw new Error("Lesson not found")
    if (sectionId !== "done" && !chat.teachOutline?.sections.some((section) => section.id === sectionId))
      throw new Error("The lesson has no such section")
    if (chat.teachReceivedSectionIds.includes(sectionId)) return
    await ctx.db.insert("receivedLessonParts", { chatId, sectionId, content, citations })
    await ctx.db.patch(chatId, { teachReceivedSectionIds: [...chat.teachReceivedSectionIds, sectionId] })
  },
})

/**
 * Adds shared questions and reminders to a unit's bank. The unit then counts as
 * having its first bank, so one isn't written for it as the lesson starts. A
 * question whose answer key doesn't hold together is left out.
 * @returns How many questions were added.
 */
export const addQuestions = mutation({
  args: {
    unitId: v.id("units"),
    questions: v.array(quizValidator),
    recaps: v.array(v.object({ concept: v.string(), title: v.string(), body: v.string() })),
  },
  handler: async (ctx, { unitId, questions, recaps }) => {
    const unit = await ctx.db.get(unitId)
    if (!unit) throw new Error("Unit not found")
    const { projectId } = unit
    const sourceIds = (await sourcesInUnit(ctx, unitId)).map((source) => source._id)
    const now = Date.now()
    for (const recap of recaps) {
      const concept = await unitConcept(ctx, projectId, unitId, recap.concept, sourceIds, now)
      await ctx.db.insert("learningItems", {
        projectId,
        conceptId: concept._id,
        unitId,
        origin: "bank",
        sourceIds,
        type: "explain",
        title: recap.title.slice(0, 160),
        body: recap.body.slice(0, 1_500),
        order: now,
        createdAt: now,
      })
    }
    let added = 0
    for (const question of questions) {
      let fields
      try {
        fields = quizItemFields(question)
      } catch {
        continue
      }
      const options = new Set(question.options.map((option) => option.id))
      if (question.type !== "true-false" && question.correctOptionIds.some((id) => !options.has(id))) continue
      const concept = await unitConcept(ctx, projectId, unitId, question.concept, sourceIds, now)
      await ctx.db.insert("learningItems", {
        projectId,
        conceptId: concept._id,
        unitId,
        origin: "bank",
        sourceIds,
        title: concept.title,
        ...fields,
        order: now + added,
        createdAt: now,
      })
      added += 1
    }
    if (added)
      await ctx.db.insert("questionGenerations", {
        projectId,
        unitId,
        status: "completed",
        requestedCount: added,
        createdCount: added,
        received: true,
        startedAt: now,
        finishedAt: now,
      })
    return added
  },
})

/** Adds a shared refresher deck to a unit. */
export const addDeck = mutation({
  args: { unitId: v.id("units"), deck: refreshDeckFields },
  handler: async (ctx, { unitId, deck }) => {
    const unit = await ctx.db.get(unitId)
    if (!unit) throw new Error("Unit not found")
    const now = Date.now()
    await ctx.db.insert("refreshDecks", {
      projectId: unit.projectId,
      unitId,
      status: "ready",
      startedAt: now,
      finishedAt: now,
      received: true,
      deck,
    })
  },
})

/** Starts a shared exam paper, whose questions `exam.savePaper` then fills in. */
export const addPaper = mutation({
  args: {
    projectId: v.id("projects"),
    kind: v.union(v.literal("past"), v.literal("mock")),
    title: v.string(),
    unitIds: v.array(v.id("units")),
    durationMinutes: v.optional(v.number()),
    statedTotalMarks: v.optional(v.number()),
  },
  handler: async (ctx, { projectId, kind, title, unitIds, durationMinutes, statedTotalMarks }) => {
    if (!(await ctx.db.get(projectId))) throw new Error("Project not found")
    const now = Date.now()
    const paperId = await ctx.db.insert("examPapers", {
      projectId,
      kind,
      title: cleanTitle(title),
      status: "processing",
      ...(unitIds.length ? { unitIds } : {}),
      ...(durationMinutes ? { durationMinutes } : {}),
      ...(statedTotalMarks ? { statedTotalMarks } : {}),
      questions: [],
      received: true,
      runStartedAt: now,
      createdAt: now,
    })
    return { paperId, runStartedAt: now }
  },
})

/**
 * Files a lab that was just added under its unit.
 * @returns The lab, or null when its folder isn't listed.
 */
export const placeLab = mutation({
  args: { projectId: v.id("projects"), folder: v.string(), unitId: v.optional(v.id("units")) },
  handler: async (ctx, { projectId, folder, unitId }) => {
    const labs = await ctx.db
      .query("labs")
      .withIndex("by_project_createdAt", (q) => q.eq("projectId", projectId))
      .collect()
    const lab = labs.find((candidate) => candidate.app.folder === folder)
    if (!lab) return null
    if (unitId && (await ctx.db.get(unitId))?.projectId === projectId) await ctx.db.patch(lab._id, { unitId })
    return lab._id
  },
})

/**
 * Takes out a unit that an addition which failed part way had put in, with
 * everything in it. It was made moments before, so nobody has studied it. Its
 * own files are removed with `sources.remove`; one the project already had goes
 * back to the units it was in.
 */
export const undoUnit = mutation({
  args: { unitId: v.id("units") },
  handler: async (ctx, { unitId }) => {
    const unit = await ctx.db.get(unitId)
    if (!unit) return
    for (const source of await sourcesInUnit(ctx, unitId))
      await setSourceUnitIds(
        ctx,
        source,
        (await unitIdsForSource(ctx, source)).filter((id) => id !== unitId)
      )
    const plan = deletionPlan("This is too much to take out at once.")
    const chats = await ctx.db
      .query("workspaceChats")
      .withIndex("by_unit_updatedAt", (q) => q.eq("unitId", unitId))
      .collect()
    for (const chat of chats) await planChat(ctx, plan, chat)
    await runDeletion(ctx, plan)
    const concepts = await ctx.db
      .query("concepts")
      .withIndex("by_project", (q) => q.eq("projectId", unit.projectId))
      .collect()
    for (const row of [
      ...(await ctx.db
        .query("learningItems")
        .withIndex("by_unit", (q) => q.eq("unitId", unitId))
        .collect()),
      ...concepts.filter((concept) => concept.unitId === unitId),
      ...(await ctx.db
        .query("questionGenerations")
        .withIndex("by_unit_startedAt", (q) => q.eq("unitId", unitId))
        .collect()),
      ...(await ctx.db
        .query("refreshDecks")
        .withIndex("by_unit_startedAt", (q) => q.eq("unitId", unitId))
        .collect()),
    ])
      await ctx.db.delete(row._id)
    await ctx.db.delete(unitId)
  },
})

/**
 * Takes out a file that an addition had put in.
 * @returns Where its original is, when no other file uses that. Null as well when the file has already gone.
 */
export const undoSource = mutation({
  args: { projectId: v.id("projects"), sourceId: v.id("sources") },
  handler: async (ctx, { projectId, sourceId }): Promise<{ relativeKey: string | null }> =>
    (await ctx.db.get(sourceId))
      ? await ctx.runMutation(api.sources.remove, { projectId, sourceId })
      : { relativeKey: null },
})

/** Takes a file the project already had back out of the units an addition had shared it with. */
export const leaveUnits = mutation({
  args: { sourceId: v.id("sources"), unitIds: v.array(v.id("units")) },
  handler: async (ctx, { sourceId, unitIds }) => {
    const source = await ctx.db.get(sourceId)
    if (!source || !unitIds.length) return
    const kept = (await unitIdsForSource(ctx, source)).filter((id) => !unitIds.includes(id))
    await setSourceUnitIds(ctx, source, kept)
  },
})

/** Takes out a paper that an addition which failed part way had put in. Nobody has sat it. */
export const undoPaper = mutation({
  args: { paperId: v.id("examPapers") },
  handler: async (ctx, { paperId }) => {
    const found = await ctx.db.get(paperId)
    if (!found) return
    for (const { itemId } of found.questions) if (itemId && (await ctx.db.get(itemId))) await ctx.db.delete(itemId)
    await ctx.db.delete(paperId)
  },
})
