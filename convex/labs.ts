/**
 * Labs: small interactive apps an agent builds for a module.
 *
 * A lab points at the version in use (`currentId`), the one before it for undo
 * (`previousId`), and any work under way (`run`). Versions hold the code and
 * sit in their own table, so listing labs stays light. A new version only
 * becomes current once it has passed its checks, so asking for a change never
 * breaks the lab being used. `lib/server/labs/build.ts` runs the agent.
 *
 * What the learner does in a lab is kept in `labProgress` and `labAttempts`,
 * apart from its code: the code runs walled off and starts fresh each time,
 * while progress and scores survive closing it, changing it and undoing.
 */
import { v } from "convex/values"

import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import { labAppState } from "./labApps"
import { labVersionFields } from "./labFields"
import { sourcesInUnit } from "./sourceUnits"
import {
  labCheckFree,
  labRunStopped,
  MAX_LAB_CHECK_TRIES,
  MAX_LAB_MATERIAL_CHARACTERS,
  MAX_LAB_REQUEST_CHARACTERS,
} from "../lib/labs/lab"
import { MAX_LAB_SAVED_CHARACTERS, parseLabScore } from "../lib/labs/protocol"

/** Most scores kept per lab; the oldest go first. */
const MAX_ATTEMPTS = 100

/** Trims a request and checks its length. */
function cleanRequest(request: string): string {
  const text = request.trim()
  if (!text) throw new Error("Say what the lab should do")
  if (text.length > MAX_LAB_REQUEST_CHARACTERS) throw new Error("That request is too long")
  return text
}

/** Returns a lab's saved progress row. */
function progressOf(ctx: Pick<QueryCtx, "db">, labId: Id<"labs">) {
  return ctx.db
    .query("labProgress")
    .withIndex("by_lab", (q) => q.eq("labId", labId))
    .unique()
}

/** Returns a lab's scores, oldest first. */
function attemptsOf(ctx: Pick<QueryCtx, "db">, labId: Id<"labs">) {
  return ctx.db
    .query("labAttempts")
    .withIndex("by_lab_at", (q) => q.eq("labId", labId))
    .collect()
}

/** Returns a run without its code, for screens that follow it. */
function runState(run: Doc<"labs">["run"]) {
  if (!run) return null
  const { id, kind, status, request, repairs, error, startedAt, updatedAt } = run
  return { id, kind, status, request, repairs, error: error ?? null, startedAt, updatedAt }
}

/** Lists a module's labs, newest first, with how each is getting on. */
export const list = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    const project = await ctx.db.get(projectId)
    if (!project) return null
    const labs = await ctx.db
      .query("labs")
      .withIndex("by_project_createdAt", (q) => q.eq("projectId", projectId))
      .order("desc")
      .collect()
    return {
      projectTitle: project.title,
      labs: await Promise.all(
        labs.map(async (lab) => {
          const attempts = await attemptsOf(ctx, lab._id)
          const best = attempts.reduce<Doc<"labAttempts"> | undefined>(
            (top, attempt) => (!top || attempt.score / attempt.outOf > top.score / top.outOf ? attempt : top),
            undefined
          )
          const unit = lab.unitId ? await ctx.db.get(lab.unitId) : null
          return {
            id: lab._id,
            title: lab.title ?? null,
            summary: lab.summary ?? null,
            request: lab.request,
            unitTitle: unit?.title ?? null,
            run: runState(lab.run),
            /** Its folder and how the work on it stands, when it is an app. */
            folder: lab.app?.folder ?? null,
            app: await labAppState(ctx, lab),
            /** Its picture, or null when the page should pick an icon. */
            cover: lab.app?.cover ?? null,
            best: best ? { score: best.score, outOf: best.outOf } : null,
            createdAt: lab.createdAt,
          }
        })
      ),
    }
  },
})

/**
 * Returns one lab with the version in use. Null when it is gone. Progress is
 * read apart, by `progress`, so saving it doesn't send the code again.
 */
export const get = query({
  args: { labId: v.id("labs") },
  handler: async (ctx, { labId }) => {
    const lab = await ctx.db.get(labId)
    if (!lab) return null
    const project = await ctx.db.get(lab.projectId)
    if (!project) return null
    const version = lab.currentId ? await ctx.db.get(lab.currentId) : null
    return {
      id: lab._id,
      projectId: lab.projectId,
      projectTitle: project.title,
      request: lab.request,
      current: version
        ? { id: version._id, title: version.title, summary: version.summary, compiled: version.compiled }
        : null,
      canUndo: Boolean(lab.previousId),
      run: runState(lab.run),
      /** Set when the lab is an app, which has a title and no version. */
      app: await labAppState(ctx, lab),
      title: lab.title ?? null,
      summary: lab.summary ?? null,
    }
  },
})

/** Returns the page a lab is being used on, so any other can say so. Null before it has been opened. */
export const usedOn = query({
  args: { labId: v.id("labs") },
  handler: async (ctx, { labId }) => (await progressOf(ctx, labId))?.page ?? null,
})

/**
 * Starts a lab on a page: returns what the learner has done in it and their
 * scores, oldest first. From here only this page can save, so a copy left open
 * somewhere else can't write over what is done on this one.
 * @param page An ID the page made for itself.
 */
export const openProgress = mutation({
  args: { labId: v.id("labs"), page: v.string() },
  handler: async (ctx, { labId, page }) => {
    if (!(await ctx.db.get(labId))) throw new Error("Lab not found")
    const row = await progressOf(ctx, labId)
    if (!row) await ctx.db.insert("labProgress", { labId, saved: "{}", page, updatedAt: Date.now() })
    else if (row.page !== page) await ctx.db.patch(row._id, { page })
    return {
      saved: row?.saved ?? "{}",
      attempts: (await attemptsOf(ctx, labId)).map(({ score, outOf, label, at }) => ({
        score,
        outOf,
        ...(label ? { label } : {}),
        at,
      })),
    }
  },
})

/**
 * Returns the drafts waiting to be tried out. Any open Blitz window picks them
 * up, so a lab is ready even when the learner has moved to another page.
 */
export const toCheck = query({
  args: {},
  handler: async (ctx) => {
    const labs = await ctx.db
      .query("labs")
      .withIndex("by_run_status", (q) => q.eq("run.status", "checking"))
      .take(5)
    const drafts = await Promise.all(
      labs.map(async ({ _id: labId, projectId, run }) => {
        const draft = run?.draftId ? await ctx.db.get(run.draftId) : null
        if (!run || !draft) return []
        const { title, compiled } = draft
        return [{ labId, projectId, runId: run.id, repairs: run.repairs, check: run.check ?? null, title, compiled }]
      })
    )
    return drafts.flat()
  },
})

/**
 * Gives a draft to one window to try out. A draft that has been started before
 * without a report has probably frozen Blitz, so after a few it fails instead.
 * @param by The asking window's own ID, which stays the same when it reloads.
 * @returns Whether the window should try it.
 */
export const claimCheck = mutation({
  args: { labId: v.id("labs"), runId: v.string(), repairs: v.number(), by: v.string() },
  handler: async (ctx, { labId, runId, repairs, by }) => {
    const found = await labInRun(ctx, labId, runId)
    if (!found || found.run.status !== "checking" || found.run.repairs !== repairs) return false
    const { run } = found
    const now = Date.now()
    if (!labCheckFree(run.check, by, now)) return false
    const tries = run.check?.tries ?? 0
    if (tries >= MAX_LAB_CHECK_TRIES) {
      const error = "It stopped responding while Blitz tried it out. Try again, or ask for something simpler."
      await ctx.db.patch(labId, { run: { ...run, status: "failed", error, updatedAt: now }, updatedAt: now })
      return false
    }
    await ctx.db.patch(labId, { run: { ...run, check: { by, at: now, tries: tries + 1 } } })
    return true
  },
})

/** Returns what the agent needs to write or change a lab. Null when the lab is gone. */
export const buildContext = query({
  args: { labId: v.id("labs") },
  handler: async (ctx, { labId }) => {
    const lab = await ctx.db.get(labId)
    const project = lab && (await ctx.db.get(lab.projectId))
    if (!lab || !project) return null
    const units = await ctx.db
      .query("units")
      .withIndex("by_project_order", (q) => q.eq("projectId", lab.projectId))
      .collect()
    const unit = lab.unitId ? units.find((candidate) => candidate._id === lab.unitId) : undefined
    const sources = unit ? await sourcesInUnit(ctx, unit._id) : []
    return {
      moduleTitle: project.title,
      ...(unit ? { unitTitle: unit.title } : {}),
      unitTitles: units.map((candidate) => candidate.title),
      sources: sources
        .filter((source) => source.extractedText.trim())
        .sort((a, b) => a.createdAt - b.createdAt)
        .map((source) => ({
          filename: source.filename,
          text: source.extractedText.slice(0, MAX_LAB_MATERIAL_CHARACTERS),
        })),
      request: lab.request,
      current: lab.currentId ? await ctx.db.get(lab.currentId) : null,
      draft: lab.run?.draftId ? await ctx.db.get(lab.run.draftId) : null,
      run: runState(lab.run),
    }
  },
})

/** Creates a lab with its first run under way. */
export const create = mutation({
  args: {
    projectId: v.id("projects"),
    unitId: v.optional(v.id("units")),
    request: v.string(),
    runId: v.string(),
  },
  handler: async (ctx, { projectId, unitId, request, runId }) => {
    if (!(await ctx.db.get(projectId))) throw new Error("Module not found")
    if (unitId && (await ctx.db.get(unitId))?.projectId !== projectId) throw new Error("Unit not found")
    const text = cleanRequest(request)
    const now = Date.now()
    return ctx.db.insert("labs", {
      projectId,
      ...(unitId ? { unitId } : {}),
      request: text,
      run: { id: runId, kind: "create", status: "writing", request: text, repairs: 0, startedAt: now, updatedAt: now },
      createdAt: now,
      updatedAt: now,
    })
  },
})

/** Adds a ready lab, such as one of the examples, without running the agent. */
export const addReady = mutation({
  args: { projectId: v.id("projects"), request: v.string(), version: labVersionFields },
  handler: async (ctx, { projectId, request, version }) => {
    if (!(await ctx.db.get(projectId))) throw new Error("Module not found")
    const now = Date.now()
    const labId = await ctx.db.insert("labs", {
      projectId,
      request: cleanRequest(request),
      title: version.title,
      summary: version.summary,
      createdAt: now,
      updatedAt: now,
    })
    await ctx.db.patch(labId, { currentId: await ctx.db.insert("labVersions", { labId, ...version }) })
    return labId
  },
})

/**
 * Starts another run on a lab: a change, a fix for an error, or a failed first
 * version again (with its original request).
 * @returns Whether it started. It doesn't while another run is under way.
 */
export const startRun = mutation({
  args: {
    labId: v.id("labs"),
    runId: v.string(),
    kind: v.union(v.literal("create"), v.literal("change"), v.literal("fix")),
    request: v.optional(v.string()),
  },
  handler: async (ctx, { labId, runId, kind, request }) => {
    const lab = await ctx.db.get(labId)
    if (!lab) throw new Error("Lab not found")
    const now = Date.now()
    const busy = lab.run && lab.run.status !== "failed" && !labRunStopped(lab.run, now)
    if (busy) return { started: false }
    if (kind !== "create" && !lab.currentId) throw new Error("This lab isn't ready to change yet")
    await dropDraft(ctx, lab)
    await ctx.db.patch(labId, {
      run: {
        id: runId,
        kind: lab.currentId ? kind : "create",
        status: "writing",
        request: cleanRequest(request ?? lab.request),
        repairs: 0,
        startedAt: now,
        updatedAt: now,
      },
      updatedAt: now,
    })
    return { started: true }
  },
})

/** Deletes the draft a run left behind, if any. */
async function dropDraft(ctx: MutationCtx, lab: Doc<"labs">) {
  const draftId = lab.run?.draftId
  if (draftId && (await ctx.db.get(draftId))) await ctx.db.delete(draftId)
}

/** Reads a lab whose run is still the one given, or null when it was replaced or removed. */
async function labInRun(ctx: MutationCtx, labId: Id<"labs">, runId: string) {
  const lab = await ctx.db.get(labId)
  return lab?.run?.id === runId ? { lab, run: lab.run } : null
}

/** Saves a draft that compiled, to be tried out by an open window. */
export const saveDraft = mutation({
  args: { labId: v.id("labs"), runId: v.string(), draft: labVersionFields },
  handler: async (ctx, { labId, runId, draft }) => {
    const found = await labInRun(ctx, labId, runId)
    if (!found || found.run.status !== "writing") return
    const now = Date.now()
    await dropDraft(ctx, found.lab)
    const draftId = await ctx.db.insert("labVersions", { labId, ...draft })
    await ctx.db.patch(labId, {
      run: { ...found.run, status: "checking", draftId, check: undefined, updatedAt: now },
      updatedAt: now,
    })
  },
})

/** Notes that a run is still alive, between the agent's turns. */
export const touchRun = mutation({
  args: { labId: v.id("labs"), runId: v.string(), repairs: v.number() },
  handler: async (ctx, { labId, runId, repairs }) => {
    const found = await labInRun(ctx, labId, runId)
    if (!found || found.run.status !== "writing") return false
    await ctx.db.patch(labId, { run: { ...found.run, repairs, updatedAt: Date.now() } })
    return true
  },
})

/**
 * Settles a check. A draft that passed becomes the lab; one that didn't goes
 * back to the agent, and the caller runs that turn.
 * @param repairs The count the checking window saw. Two windows may check the
 *   same draft, and only the first report counts.
 * @returns What happens next: nothing, or a repair turn.
 */
export const settleCheck = mutation({
  args: {
    labId: v.id("labs"),
    runId: v.string(),
    repairs: v.number(),
    passed: v.number(),
    ok: v.boolean(),
    maxRepairs: v.number(),
  },
  handler: async (ctx, { labId, runId, repairs, passed, ok, maxRepairs }) => {
    const found = await labInRun(ctx, labId, runId)
    if (!found || found.run.status !== "checking" || found.run.repairs !== repairs)
      return { repair: false }
    const { lab, run } = found
    const draft = run.draftId ? await ctx.db.get(run.draftId) : null
    if (!draft) return { repair: false }
    const now = Date.now()
    if (ok) {
      await ctx.db.patch(draft._id, { checksPassed: passed })
      // Only one earlier version is kept, so the one before that goes.
      if (lab.currentId && lab.previousId) await ctx.db.delete(lab.previousId)
      await ctx.db.patch(labId, {
        currentId: draft._id,
        title: draft.title,
        summary: draft.summary,
        ...(lab.currentId ? { previousId: lab.currentId } : {}),
        run: undefined,
        updatedAt: now,
      })
      return { repair: false }
    }
    if (repairs >= maxRepairs) {
      await ctx.db.patch(labId, {
        run: { ...run, status: "failed", error: "Blitz couldn't get it working. Try again, or ask for something simpler.", updatedAt: now },
        updatedAt: now,
      })
      return { repair: false }
    }
    await ctx.db.patch(labId, {
      run: { ...run, status: "writing", repairs: repairs + 1, updatedAt: now },
      updatedAt: now,
    })
    return { repair: true }
  },
})

/** Records why a run stopped, in words for the learner. */
export const failRun = mutation({
  args: { labId: v.id("labs"), runId: v.string(), error: v.string() },
  handler: async (ctx, { labId, runId, error }) => {
    const found = await labInRun(ctx, labId, runId)
    if (!found || found.run.status === "failed") return
    const now = Date.now()
    await ctx.db.patch(labId, {
      run: { ...found.run, status: "failed", error: error.slice(0, 300), updatedAt: now },
      updatedAt: now,
    })
  },
})

/** Clears a failed change from a lab that still works, unless another run has replaced it since. */
export const dismissRun = mutation({
  args: { labId: v.id("labs"), runId: v.string() },
  handler: async (ctx, { labId, runId }) => {
    const found = await labInRun(ctx, labId, runId)
    if (!found?.lab.currentId) return
    if (found.run.status !== "failed" && !labRunStopped(found.run, Date.now())) return
    await dropDraft(ctx, found.lab)
    await ctx.db.patch(labId, { run: undefined })
  },
})

/** Goes back to the version before the last change; doing it again returns to the newer one. */
export const undo = mutation({
  args: { labId: v.id("labs") },
  handler: async (ctx, { labId }) => {
    const lab = await ctx.db.get(labId)
    const version = lab?.previousId ? await ctx.db.get(lab.previousId) : null
    if (!lab?.currentId || !version) throw new Error("There is no earlier version")
    await ctx.db.patch(labId, {
      currentId: version._id,
      previousId: lab.currentId,
      title: version.title,
      summary: version.summary,
      updatedAt: Date.now(),
    })
  },
})

/**
 * Saves the values a lab has changed and leaves the rest as they are. A page
 * the lab is no longer being used on is ignored, since it has an old copy.
 * @param changed A JSON object of the changed values by key.
 */
export const saveProgress = mutation({
  args: { labId: v.id("labs"), page: v.string(), changed: v.string() },
  handler: async (ctx, { labId, page, changed }) => {
    const existing = await progressOf(ctx, labId)
    if (existing?.page !== page) return
    if (changed.length > MAX_LAB_SAVED_CHARACTERS) throw new Error("This lab is trying to save too much")
    const values: unknown = JSON.parse(changed)
    if (!values || typeof values !== "object" || Array.isArray(values)) throw new Error("Progress must be an object")
    const saved = JSON.stringify({ ...JSON.parse(existing.saved), ...values })
    if (saved.length > MAX_LAB_SAVED_CHARACTERS) throw new Error("This lab is trying to save too much")
    await ctx.db.patch(existing._id, { saved, updatedAt: Date.now() })
  },
})

/** Keeps a score. */
export const recordAttempt = mutation({
  args: { labId: v.id("labs"), score: v.number(), outOf: v.number(), label: v.optional(v.string()) },
  handler: async (ctx, { labId, ...attempt }) => {
    const valid = parseLabScore(attempt)
    if (!valid || !(await ctx.db.get(labId))) return
    await ctx.db.insert("labAttempts", { labId, ...valid, at: Date.now() })
    const all = await attemptsOf(ctx, labId)
    for (const old of all.slice(0, Math.max(0, all.length - MAX_ATTEMPTS))) await ctx.db.delete(old._id)
  },
})

/** Clears a lab's saved progress, leaves its scores, and takes it from any other page, whose copy is now old. */
export const startOver = mutation({
  args: { labId: v.id("labs"), page: v.string() },
  handler: async (ctx, { labId, page }) => {
    const existing = await progressOf(ctx, labId)
    if (existing) await ctx.db.patch(existing._id, { saved: "{}", page, updatedAt: Date.now() })
  },
})

/** Deletes a lab with its versions, progress and scores. */
export const remove = mutation({
  args: { labId: v.id("labs") },
  handler: async (ctx, { labId }) => {
    const progress = await progressOf(ctx, labId)
    if (progress) await ctx.db.delete(progress._id)
    for (const attempt of await attemptsOf(ctx, labId)) await ctx.db.delete(attempt._id)
    const versions = await ctx.db
      .query("labVersions")
      .withIndex("by_lab", (q) => q.eq("labId", labId))
      .collect()
    for (const version of versions) await ctx.db.delete(version._id)
    if (await ctx.db.get(labId)) await ctx.db.delete(labId)
  },
})
