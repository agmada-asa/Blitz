/**
 * Adds what is in a `.blitz` file.
 *
 * A file is first staged in `Imports/<token>/` in the data folder and only its
 * manifest is read, so the learner can see what is in it and say where it goes.
 * Adding it then goes a part at a time, and everything added is taken out again
 * if any part fails (`undo.ts`). Nothing in the file is run, and no agent is asked anything.
 */
import { createHash, randomBytes } from "node:crypto"
import { createReadStream, createWriteStream } from "node:fs"
import { mkdir, rm } from "node:fs/promises"
import { join } from "node:path"
import { Readable, Transform } from "node:stream"
import { pipeline } from "node:stream/promises"
import type { ConvexHttpClient } from "convex/browser"

import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import {
  readShareManifest,
  shareExamSchema,
  shareRecordingSchema,
  shareUnitSchema,
  type ShareFileProblem,
  type ShareManifest,
  type ShareReply,
  type ShareSourceEntry,
} from "@/lib/share/format"
import { syncLabApps } from "../labs/app-folders"
import { addSharedAudio } from "../project-audio"
import { removeProjectFile } from "../project-files"
import { storeOriginalSource } from "../source-files"
import { persistedChunkRows } from "../source-ingestion/chunk-rows"
import { normalizeSourceDocument } from "../source-ingestion/normalize"
import { segmentPreparedDocument } from "../source-ingestion/prepare"
import { boundedStoredText, CHUNK_BATCH } from "../source-ingestion/stored-text"
import { MAX_SHARE_BYTES, ShareArchive, ShareArchiveError, startsAsArchive } from "./archive"
import { cleanShareFolder, importsFolder, isShareToken } from "./folders"
import { addSharedLab } from "./labs"
import { takeBack } from "./take-back"
import { hasUndoNotes, UndoLog } from "./undo"

/** Name of the staged file. What the learner's file was called is not used. */
const STAGED = "shared.blitz"

/** Most bytes read from each kind of entry. */
const LIMITS = { manifest: 5_000_000, unit: 60_000_000, text: 25_000_000, exam: 10_000_000, recording: 30_000_000 }

/** Questions written in one call. */
const QUESTION_BATCH = 100

/** The staged copy of a file. */
function stagedPath(token: string): string {
  if (!isShareToken(token)) throw new ShareArchiveError("This file isn't here any more. Open it again.")
  return join(importsFolder(), token, STAGED)
}

/** A staged file: what it holds, or why it can't be added. */
export type StagedShare = { token: string; size: number; manifest: ShareManifest }

/** Reads and checks the manifest of a file on disk. */
async function readManifest(path: string): Promise<ShareManifest | ShareFileProblem> {
  let archive: ShareArchive
  try {
    archive = await ShareArchive.open(path)
  } catch (error) {
    // One that was cut short still starts as a zip does, and is worth asking for again.
    if (error instanceof ShareArchiveError) return (await startsAsArchive(path)) ? "damaged" : "not-blitz"
    throw error
  }
  try {
    const text = await archive.text("manifest.json", LIMITS.manifest)
    if (text === null) return "not-blitz"
    const manifest = readShareManifest(text)
    if (typeof manifest === "string") return manifest
    // Everything the manifest names has to be there, so a file that was cut short is caught before anything is added.
    const names = new Set(archive.list().map((entry) => entry.name))
    const whole =
      manifest.units.every(({ key }) => names.has(`units/${key}.json`)) &&
      manifest.exams.every(({ key }) => names.has(`exams/${key}.json`)) &&
      manifest.labs.every(({ key }) => names.has(`labs/${key}/lab.json`)) &&
      manifest.recordings.every(({ key }) => names.has(`recordings/${key}.json`)) &&
      manifest.sources.every(
        ({ key, text: hasText, original }) =>
          (!hasText || names.has(`text/${key}.txt`)) && (!original || names.has(`originals/${key}/original`))
      )
    return whole ? manifest : "damaged"
  } catch (error) {
    if (error instanceof ShareArchiveError) return "damaged"
    throw error
  } finally {
    await archive.close()
  }
}

/**
 * Saves a file that is being opened and reads what is in it.
 * @returns The staged file, or why it can't be added. Then nothing is kept.
 */
export async function stageShare(body: ReadableStream<Uint8Array>): Promise<StagedShare | ShareFileProblem> {
  await cleanShareFolder(importsFolder())
  const token = randomBytes(16).toString("hex")
  const path = stagedPath(token)
  const folder = join(importsFolder(), token)
  await mkdir(folder, { recursive: true })
  let size = 0
  let kept = false
  try {
    const measure = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        size += chunk.length
        callback(size > MAX_SHARE_BYTES ? new ShareArchiveError("This file is too large to open.") : null, chunk)
      },
    })
    await pipeline(Readable.fromWeb(body as never), measure, createWriteStream(path, { flags: "wx" }))
    const manifest = await readManifest(path)
    if (typeof manifest === "string") return manifest
    kept = true
    return { token, size, manifest }
  } finally {
    if (!kept) await rm(folder, { recursive: true, force: true })
  }
}

/** Reads a file that was staged earlier, such as one opened from the Finder. Null when it isn't there any more. */
export async function stagedShare(token: string): Promise<Pick<StagedShare, "token" | "manifest"> | null> {
  if (!isShareToken(token)) return null
  try {
    const manifest = await readManifest(stagedPath(token))
    return typeof manifest === "string" ? null : { token, manifest }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
    throw error
  }
}

/** Deletes a staged file, unless it has notes of what was added from it, which are still needed. */
export async function dropShare(token: string): Promise<void> {
  if (!isShareToken(token)) return
  const folder = join(importsFolder(), token)
  if (!(await hasUndoNotes(folder))) await rm(folder, { recursive: true, force: true })
}

/** Where a file's things went, for the page to open. */
export type AddedShare = {
  projectId: string
  unitId?: string
  paperId?: string
  labId?: string
}

/** Files being added now, so pressing the button twice adds one copy. */
const ADDING = Symbol.for("blitz.share-imports")
type WithAdding = typeof globalThis & { [ADDING]?: Set<string> }

/** Adds one course file. Returns its source, or null when it holds nothing. */
async function addSource(
  client: ConvexHttpClient,
  archive: ShareArchive,
  folder: string,
  projectId: Id<"projects">,
  entry: ShareSourceEntry,
  unitIds: Id<"units">[],
  undo: UndoLog
): Promise<Id<"sources"> | null> {
  const raw = entry.text ? await archive.text(`text/${entry.key}.txt`, LIMITS.text) : null
  const document = raw?.trim()
    ? normalizeSourceDocument({ sourceId: entry.key, filename: entry.filename, kind: entry.kind === "paste" ? "text" : entry.kind, text: raw })
    : null
  const [original] = entry.original ? archive.list(`originals/${entry.key}/original`) : []
  if (!document && !original) return null
  let stored: Awaited<ReturnType<typeof storeOriginalSource>> | undefined
  if (original) {
    const path = join(folder, `${entry.key}.original`)
    await archive.extract(original, path)
    stored = await storeOriginalSource({
      projectId,
      filename: entry.filename,
      mimeType: entry.mimeType ?? null,
      body: Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>,
    })
    await rm(path, { force: true })
    if (!stored.duplicate) await undo.add({ kind: "original", projectId, key: stored.key })
  }
  const text = document?.text ?? ""
  const added = await client.mutation(api.sharing.addSource, {
    projectId,
    unitIds,
    filename: entry.filename,
    kind: entry.kind,
    reference: Boolean(entry.reference),
    ...(entry.originalUrl ? { originalUrl: entry.originalUrl } : {}),
    text: boundedStoredText(text),
    fingerprint: `share:${createHash("sha256").update(text || (stored?.sha256 ?? entry.key)).digest("hex")}`,
    ...((stored?.sha256 ?? entry.hash) ? { hash: stored?.sha256 ?? entry.hash } : {}),
    ...(stored
      ? {
          original: {
            relativeKey: stored.key,
            sizeBytes: stored.size,
            ...(stored.mimeType ? { mimeType: stored.mimeType } : {}),
          },
        }
      : {}),
  })
  if (!added.created) {
    if (added.joined.length) await undo.add({ kind: "joined", sourceId: added.sourceId, unitIds: added.joined })
    // The project's own copy is kept as it was, so nothing would ever read this one.
    if (stored && !stored.duplicate) await removeProjectFile(projectId, stored.key)
    return added.sourceId
  }
  await undo.add({ kind: "source", projectId, sourceId: added.sourceId })
  if (document) {
    const rows = persistedChunkRows(segmentPreparedDocument(document))
    for (let start = 0; start < rows.length; start += CHUNK_BATCH)
      await client.mutation(api.sourceRetrieval.replaceChunks, {
        projectId,
        sourceId: added.sourceId,
        append: start > 0,
        chunks: rows.slice(start, start + CHUNK_BATCH),
      })
  }
  return added.sourceId
}

/** Points a lesson's links at the copies of its files in this project. */
function citationsHere(
  citations: ShareReply["citations"],
  sources: ReadonlyMap<string, Id<"sources">>,
  projectId: string
) {
  return citations.map(({ sourceKey, ...citation }) => {
    const sourceId = sources.get(sourceKey)
    // Without its file, a link still shows the passage it carries.
    return sourceId ? { ...citation, projectId, sourceId: String(sourceId) } : citation
  })
}

/** Parses an entry the manifest promised. */
async function readEntry<Value>(
  archive: ShareArchive,
  name: string,
  maximum: number,
  schema: { safeParse: (value: unknown) => { success: true; data: Value } | { success: false } }
): Promise<Value> {
  const text = await archive.text(name, maximum)
  let value: unknown
  try {
    value = JSON.parse(text ?? "")
  } catch {
    throw new ShareArchiveError("The file is damaged.")
  }
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new ShareArchiveError("The file is damaged.")
  return parsed.data
}

/** Adds everything in an open file to a project, noting how to take each part back. */
async function addAll(
  client: ConvexHttpClient,
  archive: ShareArchive,
  folder: string,
  manifest: ShareManifest,
  projectId: Id<"projects">,
  undo: UndoLog
): Promise<AddedShare> {
  const unitIds = manifest.units.length
    ? await client.mutation(api.sharing.addUnits, { projectId, titles: manifest.units.map((unit) => unit.title) })
    : []
  for (const unitId of unitIds) await undo.add({ kind: "unit", unitId })
  const units = new Map(manifest.units.map((unit, index) => [unit.key, unitIds[index]]))
  const sources = new Map<string, Id<"sources">>()
  for (const entry of manifest.sources) {
    const homes = entry.unitKeys.flatMap((key) => units.get(key) ?? [])
    const sourceId = await addSource(client, archive, folder, projectId, entry, homes, undo)
    if (sourceId) sources.set(entry.key, sourceId)
  }
  for (const { key } of manifest.units) {
    const unitId = units.get(key)!
    const unit = await readEntry(archive, `units/${key}.json`, LIMITS.unit, shareUnitSchema)
    if (unit.lesson) {
      const { outline, opening, sections, recap } = unit.lesson
      const chatId = await client.mutation(api.sharing.addLesson, { unitId, outline, opening })
      for (const part of [...sections, ...(recap ? [{ id: "done", ...recap }] : [])])
        await client.mutation(api.sharing.addLessonPart, {
          chatId,
          sectionId: part.id,
          content: part.content,
          citations: citationsHere(part.citations, sources, projectId),
        })
    }
    for (let start = 0; start < Math.max(unit.questions.length, unit.recaps.length); start += QUESTION_BATCH)
      await client.mutation(api.sharing.addQuestions, {
        unitId,
        questions: unit.questions.slice(start, start + QUESTION_BATCH),
        recaps: unit.recaps.slice(start, start + QUESTION_BATCH),
      })
    if (unit.deck)
      await client.mutation(api.sharing.addDeck, {
        unitId,
        deck: {
          ...unit.deck,
          cards: unit.deck.cards.map((card) => ({
            ...card,
            citations: citationsHere(card.citations, sources, projectId),
          })),
        },
      })
  }
  const added: AddedShare = { projectId, ...(unitIds.length ? { unitId: unitIds[0] } : {}) }
  for (const { key } of manifest.exams) {
    const exam = await readEntry(archive, `exams/${key}.json`, LIMITS.exam, shareExamSchema)
    const questions = exam.questions.map(({ unitKey, ...question }, index) => {
      const unitId = unitKey ? units.get(unitKey) : undefined
      return { ...question, id: `q${index + 1}`, ...(unitId ? { unitId } : {}) }
    })
    const covered = [...new Set(questions.flatMap((question) => question.unitId ?? []))]
    const { paperId, runStartedAt } = await client.mutation(api.sharing.addPaper, {
      projectId,
      kind: exam.kind,
      title: exam.title,
      unitIds: covered,
      ...(exam.durationMinutes ? { durationMinutes: exam.durationMinutes } : {}),
      ...(exam.statedTotalMarks ? { statedTotalMarks: exam.statedTotalMarks } : {}),
    })
    await undo.add({ kind: "paper", paperId })
    await client.mutation(api.exam.savePaper, { paperId, runStartedAt, questions, rejectedCount: 0 })
    added.paperId ??= paperId
  }
  const labs: Array<{ folder: string; unitId?: Id<"units"> }> = []
  for (const { key, title, unitKey } of manifest.labs) {
    const lab = await addSharedLab(archive, key, title, projectId)
    await undo.add({ kind: "lab-folder", projectId, folder: lab })
    const unitId = unitKey ? units.get(unitKey) : undefined
    labs.push({ folder: lab, ...(unitId ? { unitId } : {}) })
  }
  if (labs.length) await syncLabApps(client, projectId)
  for (const lab of labs) {
    const labId = await client.mutation(api.sharing.placeLab, { projectId, ...lab })
    if (labId) {
      await undo.add({ kind: "lab", labId })
      added.labId ??= labId
    }
  }
  for (const { key, unitKey } of manifest.recordings) {
    const recording = await readEntry(archive, `recordings/${key}.json`, LIMITS.recording, shareRecordingSchema)
    const audioId = await addSharedAudio(projectId, recording, unitKey ? units.get(unitKey) : undefined)
    await undo.add({ kind: "recording", projectId, audioId })
  }
  return added
}

/**
 * Adds a staged file to a project, or to a new one named after it.
 *
 * @param projectId The project to add to, or null for a new one.
 * @returns Where it all went. The staged file is then deleted.
 * @throws {ShareArchiveError} When the file can't be used, with a reason for the learner.
 */
export async function addShare(
  client: ConvexHttpClient,
  token: string,
  projectId: Id<"projects"> | null
): Promise<AddedShare> {
  const path = stagedPath(token)
  const adding = ((globalThis as WithAdding)[ADDING] ??= new Set())
  if (adding.has(token)) throw new ShareArchiveError("Blitz is already adding this.")
  adding.add(token)
  try {
    const manifest = await readManifest(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") throw new ShareArchiveError("This file isn't here any more. Open it again.")
      throw error
    })
    if (typeof manifest === "string") throw new ShareArchiveError("The file is damaged.")
    const archive = await ShareArchive.open(path)
    const undo = new UndoLog(join(importsFolder(), token))
    let added: AddedShare
    try {
      await undo.start()
      let home = projectId
      if (!home) {
        const made = await client.mutation(api.projects.createProject, { title: manifest.title })
        home = made
        await undo.add({ kind: "project", projectId: made })
      } else if (!(await client.query(api.projects.getProject, { projectId: home })))
        throw new ShareArchiveError("That project was deleted.")
      added = await addAll(client, archive, join(importsFolder(), token), manifest, home, undo)
      await undo.clear()
    } catch (error) {
      if (await undo.undo((step) => takeBack(client, step))) throw error
      console.error("A shared file was left partly added", error)
      throw new ShareArchiveError(
        projectId
          ? "Blitz couldn't add this, and part of it is still in the project. Delete what you don't want, then try again."
          : `Blitz couldn't add this, and part of it is still in “${manifest.title}”. Delete that project, then try again.`
      )
    } finally {
      await archive.close()
    }
    await dropShare(token).catch((error: unknown) => console.warn("An added file could not be deleted", error))
    return added
  } finally {
    adding.delete(token)
  }
}
