/**
 * The MCP tools that have Blitz make something: practice questions, cards,
 * mock exams, past papers, recordings and Find sources searches; plus trying a
 * failed one again, saving and adding `.blitz` files, tidying chats and setting
 * the daily goal. Each goes through the route or mutation the app itself uses,
 * so the app's own checks and limits apply. Most run in the background on the
 * user's AI plan, and `list_made` or `exams` says how they got on.
 *
 * Making or changing a lab is left out on purpose: it gives an agent full
 * access to the computer, which the app asks the learner to agree to first.
 */

import { createReadStream } from "node:fs"
import { open, readFile, stat, unlink } from "node:fs/promises"
import { randomUUID } from "node:crypto"
import { basename, extname, join, parse } from "node:path"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { anyApi } from "convex/server"
import {
  BlitzError,
  CONTENT_TYPES,
  findModule,
  findUnit,
  localPath,
  MAX_FILE_BYTES,
  pick,
  post,
  responseError,
  sourcesOf,
} from "./blitz.mjs"
import { findChat, labsOf, moduleAndUnit, recordingsOf, searchesOf } from "./read.mjs"

/** Where the agent should look for how a background run got on. */
const FOLLOW = "It runs in the background; list_made shows when it's done."

/** Lengths of mock exam the app offers, in minutes. */
export const MOCK_MINUTES = [30, 60, 90]

/** Lengths of podcast the app offers, in minutes. */
export const PODCAST_MINUTES = [15, 30, 60, 90]

/** Most units one mock exam covers; mirrors `MAX_MOCK_UNITS` in convex/exam.ts. */
const MAX_MOCK_UNITS = 40

/**
 * Has Blitz write practice questions for a unit.
 *
 * @param input.count How many, 1 to 30. Optional: the app's usual number.
 */
export async function makeQuestions(blitz, input) {
  const { found, unit } = await moduleAndUnit(blitz, input)
  const { alreadyRunning } = await post(
    blitz,
    "/api/practice/generate",
    { unitId: unit.id, ...(input.count === undefined ? {} : { count: input.count }) },
    "Blitz couldn't start writing questions."
  )
  return alreadyRunning
    ? `Questions for ${unit.title} are already being written.`
    : `Writing practice questions for ${found.title} › ${unit.title}. ${FOLLOW}`
}

/** Has Blitz write a unit's cards from its lesson, replacing the ones it has. */
export async function makeCards(blitz, input) {
  const { found, unit } = await moduleAndUnit(blitz, input)
  const { alreadyRunning } = await post(
    blitz,
    "/api/refresh/generate",
    { unitId: unit.id },
    "Blitz couldn't start writing cards."
  )
  return alreadyRunning
    ? `Cards for ${unit.title} are already being written.`
    : `Writing cards for ${found.title} › ${unit.title}. ${FOLLOW}`
}

/**
 * Has Blitz write a mock exam.
 *
 * @param input.units The units it covers, by title or id. Optional: all of them.
 * @param input.minutes 30, 60 or 90. Optional: 60.
 * @param input.instructions What the paper should be like. Optional.
 */
export async function makeMockExam(blitz, input) {
  const found = await findModule(blitz, input.module)
  const { units } = await blitz.convex.query(anyApi.units.listForProject, {
    projectId: found.id,
  })
  const chosen = input.units?.length
    ? input.units.map((name) => findUnit(found, units, name))
    : units.filter((unit) => unit.sources.length)
  if (!chosen.length) throw new BlitzError(`${found.title} has no units with material yet.`)
  if (chosen.length > MAX_MOCK_UNITS)
    throw new BlitzError(`A mock exam covers at most ${MAX_MOCK_UNITS} units. Name the ones to include.`)
  const { alreadyRunning } = await post(
    blitz,
    "/api/practice/exam/mock",
    {
      projectId: found.id,
      unitIds: [...new Set(chosen.map((unit) => unit.id))],
      minutes: input.minutes ?? 60,
      ...(input.instructions ? { generationGuidance: input.instructions } : {}),
    },
    "Blitz couldn't start the mock exam."
  )
  return alreadyRunning
    ? `A mock exam for ${found.title} is already being written. Blitz writes one at a time, so nothing new was started.`
    : `Writing a ${input.minutes ?? 60} minute mock exam for ${found.title}. It runs in the background; exams shows when it's ready to sit.`
}

/** File types Blitz can read an exam paper from. */
const PAPER_TYPES = [".pdf", ".txt", ".md", ".markdown"]

/** Checks a paper's file before anything is uploaded, so a bad mark scheme doesn't leave a paper behind. */
async function paperFile(path) {
  const location = localPath(path)
  const info = await stat(location).catch(() => null)
  if (!info?.isFile()) throw new BlitzError(`There's no file at ${location}.`)
  if (!PAPER_TYPES.includes(extname(location).toLowerCase()))
    throw new BlitzError(`${basename(location)} can't be read as a paper. Use a PDF or a text file.`)
  if (info.size > MAX_FILE_BYTES) throw new BlitzError(`${basename(location)} is larger than 100 MB.`)
  return location
}

/**
 * Uploads a paper or mark scheme to the module, in no unit.
 *
 * @returns Its `sourceId`, and whether this upload `created` it rather than reusing, or reading again, a file the module already had.
 */
async function uploadPaper(blitz, projectId, location) {
  const type = CONTENT_TYPES[extname(location).toLowerCase()]
  const response = await fetch(`${blitz.app}/api/sources/upload`, {
    method: "POST",
    headers: {
      "x-blitz-project-id": projectId,
      "x-blitz-filename": encodeURIComponent(basename(location)),
      ...(type ? { "content-type": type } : {}),
    },
    body: await readFile(location),
  })
  if (!response.ok)
    throw new BlitzError(await responseError(response, `${basename(location)} couldn't be uploaded.`))
  // A scanned PDF has no text here, but the paper's own run reads the pages, so it's no reason to stop.
  const { sourceId, created } = await response.json()
  return { sourceId, created: created === true }
}

/**
 * Takes back uploads that ended up in no paper, so they aren't left among the
 * module's sources. Blitz refuses to delete a file that a paper uses, and
 * files the module already had are left alone.
 */
async function takeBack(blitz, projectId, uploads) {
  for (const upload of uploads)
    if (upload?.created)
      await post(blitz, "/api/sources/delete", { projectId, sourceId: upload.sourceId }, "").catch(
        () => undefined
      )
}

/**
 * Adds a past paper, and optionally its mark scheme, to a module's exams.
 *
 * @param input.file The paper's path.
 * @param input.mark_scheme The mark scheme's path. Optional.
 */
export async function addPastPaper(blitz, input) {
  const found = await findModule(blitz, input.module)
  const paper = await paperFile(input.file)
  const scheme = input.mark_scheme ? await paperFile(input.mark_scheme) : null
  const uploads = []
  let started
  try {
    uploads.push(await uploadPaper(blitz, found.id, paper))
    if (scheme) uploads.push(await uploadPaper(blitz, found.id, scheme))
    const [{ sourceId }, solutions] = uploads
    const answer = await post(
      blitz,
      "/api/practice/exam/papers",
      { projectId: found.id, sourceId, ...(solutions ? { solutionsSourceId: solutions.sourceId } : {}) },
      "Blitz couldn't add the paper."
    )
    started = answer.started
  } catch (error) {
    await takeBack(blitz, found.id, uploads)
    throw error
  }
  if (started)
    return `Added ${basename(paper)} to ${found.title}'s exams. Its questions are being read; exams shows when it's ready to sit.`
  // Blitz keeps the paper it has, with the mark scheme it had.
  await takeBack(blitz, found.id, uploads.slice(1))
  return (
    `${basename(paper)} is already in ${found.title}'s exams.` +
    (scheme
      ? ` ${basename(scheme)} wasn't added to it. To use it, delete the paper, which also deletes its attempts, and add both again.`
      : "")
  )
}

/**
 * Has Blitz make a podcast from a module or unit, or read one source aloud.
 *
 * @param input.kind `podcast` or `audiobook`.
 * @param input.unit A podcast's unit. Optional: the whole module.
 * @param input.source An audiobook's source, by file name or id.
 * @param input.minutes A podcast's length. Optional: 15.
 * @param input.focus What a podcast should concentrate on. Optional.
 */
export async function makeRecording(blitz, input) {
  const found = await findModule(blitz, input.module)
  const path = await blitz.convex.query(anyApi.units.listForProject, { projectId: found.id })
  const podcast = input.kind === "podcast"
  if (!podcast && !input.source) throw new BlitzError("Say which source to read aloud.")
  const unit = podcast && input.unit ? findUnit(found, path.units, input.unit) : null
  const source = podcast ? null : pick(sourcesOf(path), input.source, { what: "source" })
  await post(
    blitz,
    `/api/projects/${found.id}/audio`,
    podcast
      ? {
          kind: "podcast",
          durationMinutes: input.minutes ?? 15,
          ...(unit ? { unitId: unit.id } : {}),
          ...(input.focus ? { focus: input.focus } : {}),
        }
      : { kind: "audiobook", sourceId: source.id },
    "Blitz couldn't start the recording."
  )
  return podcast
    ? `Making a ${input.minutes ?? 15} minute podcast on ${unit?.title ?? found.title}. ${FOLLOW}`
    : `Reading "${source.title}" aloud. ${FOLLOW}`
}

/** Starts a Find sources search. Nothing is added until `importSources` picks from what it finds. */
export async function findSources(blitz, input) {
  const found = await findModule(blitz, input.module)
  const request = String(input.request ?? "").trim()
  if (!request) throw new BlitzError("Say what sources to look for.")
  const requestId = randomUUID()
  await post(
    blitz,
    "/api/research/proposals",
    { projectId: found.id, requestId, request },
    "Blitz couldn't start the search."
  )
  return `Searching for sources for ${found.title} · id ${requestId}. list_made shows what it finds. Nothing is added until import_sources picks from the list.`
}

/**
 * Adds sources that a finished search found.
 *
 * @param input.search The search's id, or what was asked for.
 * @param input.numbers Which results to add, by their number in `list_made`.
 * @param input.unit The unit to put them in. Optional: a new one for the search.
 */
export async function importSources(blitz, input) {
  const found = await findModule(blitz, input.module)
  const search = pick(await searchesOf(blitz, found.id), input.search, { what: "search" })
  if (search.status !== "ready") throw new BlitzError(`That search is ${search.status}, so it has nothing to add.`)
  const total = search.proposal.sources.length
  const numbers = [...new Set(input.numbers ?? [])]
  if (!numbers.length || numbers.some((number) => !Number.isInteger(number) || number < 1 || number > total))
    throw new BlitzError(`Choose from results 1 to ${total}. list_made shows them.`)
  const unit = input.unit ? (await moduleAndUnit(blitz, input)).unit : null
  // Blitz leaves a result where it is once it's been added, whatever unit is named now.
  const imports = await blitz.convex.query(anyApi.research.listImports, {
    projectId: found.id,
    requestId: search.id,
  })
  const before = new Set(
    imports.filter((item) => item.status !== "failed").map((item) => item.sourceIndex + 1)
  )
  const fresh = numbers.filter((number) => !before.has(number))
  const already = numbers.filter((number) => before.has(number))
  const kept = already.length
    ? `Already added earlier and left where ${already.length === 1 ? "it is" : "they are"}: ${already.join(", ")}. organise's move_source moves a source.`
    : ""
  if (!fresh.length) return `Nothing new to add. ${kept}`
  await post(
    blitz,
    "/api/research/proposals/apply",
    {
      projectId: found.id,
      requestId: search.id,
      sourceIndexes: fresh.map((number) => number - 1),
      ...(unit ? { unitId: unit.id } : {}),
    },
    "Blitz couldn't add those sources."
  )
  return `Adding ${fresh.length} source${fresh.length === 1 ? "" : "s"} to ${unit?.title ?? "a unit for this search"} in ${found.title}. ${FOLLOW}${kept ? ` ${kept}` : ""}`
}

/** What `retry` can try again. */
export const RETRY_KINDS = ["source", "exam_paper", "recording", "source_search"]

/**
 * Tries something again that failed, with what it was first asked for.
 *
 * @param input.kind One of `RETRY_KINDS`.
 * @param input.name Its title or id.
 */
export async function retry(blitz, input) {
  const found = await findModule(blitz, input.module)
  const projectId = found.id
  const again = (title) => `Trying "${title}" again.`
  switch (input.kind) {
    case "source": {
      const path = await blitz.convex.query(anyApi.units.listForProject, { projectId })
      const source = pick(sourcesOf(path), input.name, { what: "source" })
      // Blitz counts a file it can't read as finished, so asking again changes nothing.
      if (source.unreadable)
        throw new BlitzError(
          `Blitz couldn't read "${source.title}", and retrying won't change that. If Blitz has been updated since, add the same file again with add_material and it will try once more.`
        )
      const { status } = await post(
        blitz,
        "/api/sources/retry",
        { projectId, sourceId: source.id },
        "Blitz couldn't read the source again."
      )
      if (status === "completed") return `"${source.title}" has already been read.`
      if (status === "running" || status === "pending")
        return `"${source.title}" is already being read. read_module shows whether it worked.`
      return `Read "${source.title}" again. read_module shows whether it worked.`
    }
    case "exam_paper": {
      const papers = await blitz.convex.query(anyApi.exam.listPapers, { projectId })
      const paper = pick(papers, input.name, { what: "paper" })
      const { started } = await post(
        blitz,
        "/api/practice/exam/retry",
        { paperId: paper.id },
        "Blitz couldn't retry the paper."
      )
      return started ? `${again(paper.title)} exams shows when it's ready.` : `"${paper.title}" hasn't failed.`
    }
    case "recording": {
      const item = pick(await recordingsOf(blitz, projectId), input.name, { what: "recording" })
      await post(
        blitz,
        `/api/projects/${projectId}/audio/${item.id}/retry`,
        {},
        "Blitz couldn't retry the recording."
      )
      return `${again(item.title)} ${FOLLOW}`
    }
    case "source_search": {
      const search = pick(await searchesOf(blitz, projectId), input.name, { what: "search" })
      if (search.status !== "failed") throw new BlitzError(`That search is ${search.status}; only a failed one can be retried.`)
      await post(
        blitz,
        "/api/research/proposals/retry",
        { projectId, requestId: search.id },
        "Blitz couldn't retry the search."
      )
      return `${again(search.title)} ${FOLLOW}`
    }
    default:
      throw new BlitzError(`Unknown kind "${input.kind}". Use one of: ${RETRY_KINDS.join(", ")}.`)
  }
}

/** What `share` can save as a `.blitz` file. */
export const SHARE_KINDS = ["module", "unit", "exam_paper", "lab", "recording"]

/** What goes in a shared file unless asked otherwise, as in the app's Share dialog: everything but the course files themselves. */
const SHARED_PARTS = ["lessons", "practice", "exams", "labs", "recordings", "text"]

/** Opens a new file for writing without ever replacing one, adding " 2", " 3" and so on to a taken name. */
async function openNew(folder, filename) {
  const { name, ext } = parse(filename)
  for (let copy = 1; copy <= 100; copy += 1) {
    const path = join(folder, copy === 1 ? filename : `${name} ${copy}${ext}`)
    try {
      return { path, file: await open(path, "wx") }
    } catch (error) {
      if (error?.code !== "EEXIST") throw new BlitzError(`Blitz couldn't write to ${folder}.`)
    }
  }
  throw new BlitzError(`${folder} already has 100 copies of ${filename}.`)
}

/**
 * Saves a module, unit, paper, lab or recording as a `.blitz` file on this
 * Mac. It holds no answers, progress or chats, and it isn't sent anywhere.
 *
 * @param input.kind One of `SHARE_KINDS`.
 * @param input.name What to share within the module, by title or id. Not needed for a module.
 * @param input.originals Include the course files themselves. Optional.
 * @param input.folder Where to save it. Optional: Downloads.
 * @returns Where the file is.
 */
export async function share(blitz, input) {
  const found = await findModule(blitz, input.module)
  const projectId = found.id
  const { units } = await blitz.convex.query(anyApi.units.listForProject, { projectId })
  let target = { kind: "project", id: projectId }
  if (input.kind !== "module") {
    if (!input.name) throw new BlitzError("Say which one to share.")
    if (input.kind === "unit") target = { kind: "unit", id: findUnit(found, units, input.name).id }
    else if (input.kind === "exam_paper")
      target = {
        kind: "paper",
        id: pick(await blitz.convex.query(anyApi.exam.listPapers, { projectId }), input.name, { what: "paper" }).id,
      }
    else if (input.kind === "lab")
      target = { kind: "lab", id: pick(await labsOf(blitz, projectId), input.name, { what: "lab" }).id }
    else if (input.kind === "recording")
      target = {
        kind: "recording",
        id: pick(await recordingsOf(blitz, projectId), input.name, { what: "recording" }).id,
      }
    else throw new BlitzError(`Unknown kind "${input.kind}". Use one of: ${SHARE_KINDS.join(", ")}.`)
  }
  const folder = localPath(input.folder ?? "~/Downloads")
  if (!(await stat(folder).catch(() => null))?.isDirectory())
    throw new BlitzError(`There's no folder at ${folder}.`)
  const made = await post(
    blitz,
    "/api/share/export",
    {
      ...target,
      projectId,
      unitIds: target.kind === "unit" ? [target.id] : units.map((unit) => unit.id),
      parts: [...SHARED_PARTS, ...(input.originals ? ["originals"] : [])],
    },
    "Blitz couldn't make the file."
  )
  const response = await fetch(`${blitz.app}/api/share/export/${made.token}`)
  if (!response.ok || !response.body)
    throw new BlitzError(await responseError(response, "Blitz made the file but couldn't save it."))
  const { path, file } = await openNew(folder, basename(made.filename))
  try {
    await pipeline(Readable.fromWeb(response.body), file.createWriteStream())
  } catch {
    // Half a file would open as a damaged one.
    await unlink(path).catch(() => undefined)
    throw new BlitzError("Blitz made the file but couldn't save it.")
  }
  return `Saved ${path}. It has no answers, progress or chats in it. Anyone with Blitz can open it.`
}

/** Why a `.blitz` file can't be added, for each problem the app reports. */
const SHARE_PROBLEMS = {
  newer: "It was made by a newer Blitz. Update Blitz first.",
  "not-blitz": "It isn't a Blitz file.",
  damaged: "The file is damaged. Ask for it again.",
}

/**
 * Adds a `.blitz` file someone shared.
 *
 * @param input.file The file's path.
 * @param input.module The module to add it to. Optional: a new one named after the file.
 * @returns What was in it and where it went.
 */
export async function openShared(blitz, input) {
  const location = localPath(input.file)
  if (!(await stat(location).catch(() => null))?.isFile())
    throw new BlitzError(`There's no file at ${location}.`)
  const found = input.module ? await findModule(blitz, input.module) : null
  const response = await fetch(`${blitz.app}/api/share/import`, {
    method: "POST",
    headers: { "content-type": "application/octet-stream" },
    body: Readable.toWeb(createReadStream(location)),
    duplex: "half",
  })
  if (response.status === 422) {
    const { problem } = await response.json()
    throw new BlitzError(SHARE_PROBLEMS[problem] ?? "Blitz can't add this file.")
  }
  if (!response.ok) throw new BlitzError(await responseError(response, "Blitz couldn't read this file."))
  const { token, manifest } = await response.json()
  const path = `/api/share/import/${token}`
  let added
  try {
    added = await post(blitz, path, { projectId: found?.id ?? null }, "Blitz couldn't add this file.")
  } catch (error) {
    // Let go of the app's copy; it clears old ones itself if this fails too.
    await fetch(`${blitz.app}${path}`, { method: "DELETE" }).catch(() => undefined)
    throw error
  }
  const parts = [
    [manifest.units.length, "unit"],
    [manifest.sources.length, "file"],
    [manifest.exams.length, "exam paper"],
    [manifest.labs.length, "lab"],
    [manifest.recordings.length, "recording"],
  ]
    .filter(([count]) => count)
    .map(([count, noun]) => `${count} ${noun}${count === 1 ? "" : "s"}`)
  const labs = manifest.labs.length
    ? " Someone else wrote the lab's code, so Blitz asks the user before it first runs."
    : ""
  return `Added "${manifest.title}" to ${found?.title ?? "a new module"}: ${parts.join(", ") || "nothing"}.${labs} ${blitz.links}/projects/${added.projectId}`
}

/** The changes `organise_chat` makes. */
export const CHAT_ACTIONS = ["rename", "pin", "unpin", "archive", "restore", "file"]

/**
 * Tidies one chat without deleting it.
 *
 * @param input.action One of `CHAT_ACTIONS`.
 * @param input.chat The chat's title or id.
 * @param input.title `rename`: the new title.
 * @param input.module `file`: the module to put it under.
 */
export async function organiseChat(blitz, input) {
  const chat = await findChat(blitz, input.chat)
  const chatId = chat.id
  const run = (name, args) => blitz.convex.mutation(anyApi.workspaceChats[name], { chatId, ...args })
  switch (input.action) {
    case "rename": {
      const title = String(input.title ?? "").trim()
      if (!title) throw new BlitzError("Give the chat's new title.")
      await run("rename", { title })
      return `Renamed "${chat.title}" to "${title}".`
    }
    case "pin":
    case "unpin":
      await run("setPinned", { pinned: input.action === "pin" })
      return `${input.action === "pin" ? "Pinned" : "Unpinned"} "${chat.title}".`
    case "archive":
    case "restore":
      await run("setArchived", { archived: input.action === "archive" })
      return `${input.action === "archive" ? "Archived" : "Restored"} "${chat.title}".`
    case "file": {
      if (!input.module) throw new BlitzError("Give the module to put the chat under.")
      // Blitz leaves a chat where it is once it has a module, because its files are stored there.
      if (chat.projectId)
        throw new BlitzError(`"${chat.title}" is already under ${chat.projectTitle ?? "a module"}, and a chat can't move between modules.`)
      const found = await findModule(blitz, input.module)
      await run("assignProject", { projectId: found.id })
      return `Put "${chat.title}" under ${found.title}.`
    }
    default:
      throw new BlitzError(`Unknown action "${input.action}". Use one of: ${CHAT_ACTIONS.join(", ")}.`)
  }
}

/**
 * Sets the daily XP goal, the reminder, or both.
 *
 * @param input.daily_goal XP a day, 10 to 500. Optional.
 * @param input.reminder_hour The hour of the desktop reminder, 0 to 23, or null to turn it off. Optional.
 * @returns Both settings as they now are.
 */
export async function setGoal(blitz, input) {
  if (input.daily_goal === undefined && input.reminder_hour === undefined)
    throw new BlitzError("Give a daily goal, a reminder hour, or both.")
  // Both are checked first, so a bad hour doesn't leave the goal changed. The limits mirror convex/progress.ts.
  if (input.daily_goal !== undefined && !(input.daily_goal >= 10 && input.daily_goal <= 500))
    throw new BlitzError("Choose a goal between 10 and 500 XP. Nothing was changed.")
  const hour = input.reminder_hour ?? null
  if (hour !== null && !(Number.isInteger(hour) && hour >= 0 && hour <= 23))
    throw new BlitzError("Choose an hour between 0 and 23. Nothing was changed.")
  if (input.daily_goal !== undefined)
    await blitz.convex.mutation(anyApi.progress.setDailyGoal, { xp: input.daily_goal })
  if (input.reminder_hour !== undefined)
    await blitz.convex.mutation(anyApi.progress.setReminderHour, { hour: input.reminder_hour })
  const { xp, reminderHour } = await blitz.convex.query(anyApi.progress.dailyGoalSetting, {})
  return `Daily goal: ${xp} XP. Reminder: ${reminderHour === null || reminderHour === undefined ? "off" : `${String(reminderHour).padStart(2, "0")}:00`}.`
}
