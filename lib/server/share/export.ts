/**
 * Makes `.blitz` files: lists what a project, unit, paper, lab or recording has
 * to share, and writes what was chosen.
 *
 * A finished file waits in `Exports/<token>/` in the data folder until it is
 * downloaded or handed to another app, and is deleted within a day or so.
 */
import { randomBytes } from "node:crypto"
import { mkdir, readdir, rm, stat } from "node:fs/promises"
import { join } from "node:path"
import type { ConvexHttpClient } from "convex/browser"

import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import {
  chosenContents,
  hasContents,
  type ShareChoice,
  type ShareContents,
  type ShareTarget,
} from "@/lib/share/contents"
import {
  SHARE_FORMAT,
  SHARE_LIMITS,
  SHARE_VERSION,
  shareDeckSchema,
  shareExamSchema,
  shareFilename,
  shareLessonSchema,
  shareManifestSchema,
  shareQuestionSchema,
  type ShareExam,
  type ShareManifest,
  type ShareUnit,
} from "@/lib/share/format"
import { shareLesson, shareReply } from "@/lib/share/lesson"
import { findLabFolders, labFolderPath } from "../labs/app-folders"
import { listProjectAudio, projectAudioScript } from "../project-audio"
import { getDataRoot, resolveProjectFile } from "../project-files"
import { ShareArchiveWriter } from "./archive"
import { sharedLabSize, writeSharedLab } from "./labs"

/** How long a finished file is kept. */
const KEEP_MS = 24 * 60 * 60 * 1000

/** How much smaller text gets once it is compressed. */
const TEXT_RATIO = 0.4

/** Something that can't be shared, with a reason for the learner. */
export class ShareError extends Error {}

/** Estimates what a value adds to the file as JSON. */
const jsonSize = (value: unknown) => Math.round(JSON.stringify(value).length * TEXT_RATIO)

/** A key for the nth thing of a kind. It says nothing about where the thing came from. */
const keyFor = (letter: string, index: number) => `${letter}${index + 1}`

/** Reads what is in one unit, with links only to the files that are coming too. */
async function readUnit(
  client: ConvexHttpClient,
  unitId: string,
  sourceKeys: ReadonlyMap<string, string>
): Promise<ShareUnit> {
  const id = unitId as Id<"units">
  const [lesson, practice] = await Promise.all([
    client.query(api.sharing.lesson, { unitId: id }),
    client.query(api.sharing.practice, { unitId: id }),
  ])
  const shared = lesson
    ? shareLessonSchema.safeParse(shareLesson(lesson.outline, lesson.messages, sourceKeys, lesson.waiting))
    : null
  if (shared && !shared.success) throw new ShareError("This lesson is too long to share.")
  const cards = practice.deck
    ? shareDeckSchema.safeParse({
        ...practice.deck,
        cards: practice.deck.cards.map((card) => ({
          ...card,
          citations: shareReply(
            card.citations.map((citation) => `[${citation.label}](citation:${citation.id})`).join(" "),
            card.citations,
            sourceKeys
          ).citations,
        })),
      })
    : null
  return {
    ...(shared ? { lesson: shared.data } : {}),
    // A question too long for the file is left out rather than cut short, which could change its answer.
    questions: practice.questions
      .flatMap((question) => {
        const parsed = shareQuestionSchema.safeParse(question)
        return parsed.success ? [parsed.data] : []
      })
      .slice(0, SHARE_LIMITS.questions),
    recaps: practice.recaps.slice(0, 500),
    ...(cards?.success ? { deck: cards.data } : {}),
  }
}

/** Reads a paper as the file holds it. Null when it can't be shared. */
async function readPaper(
  client: ConvexHttpClient,
  paperId: string,
  unitKeys: ReadonlyMap<string, string>
): Promise<{ projectId: string; exam: ShareExam } | null> {
  const paper = await client.query(api.sharing.paper, { paperId: paperId as Id<"examPapers"> })
  if (!paper) return null
  const exam = shareExamSchema.safeParse({
    kind: paper.kind,
    // Their own papers are numbered separately, so the sender's number would only confuse.
    title: paper.title.replace(/^Mock exam \d+: (?=\S)/, ""),
    ...(paper.durationMinutes ? { durationMinutes: paper.durationMinutes } : {}),
    ...(paper.statedTotalMarks ? { statedTotalMarks: paper.statedTotalMarks } : {}),
    questions: paper.questions.map((question) => ({
      ...question,
      unitKey: question.unitId ? unitKeys.get(question.unitId) : undefined,
    })),
  })
  return exam.success ? { projectId: paper.projectId, exam: exam.data } : null
}

/** Lists the labs a project has on disk, with the unit each is in. */
async function readyLabs(
  projectId: string,
  rows: ReadonlyArray<{ id: string; folder: string; unitId: string | null }>
): Promise<Array<ShareContents["labs"][number] & { path: string }>> {
  const labs = []
  for (const { folder, manifest } of (await findLabFolders(projectId)) ?? []) {
    const row = rows.find((lab) => lab.folder === folder)
    if (!row) continue
    const path = await labFolderPath(projectId, folder)
    const size = await sharedLabSize(path)
    if (size !== null) labs.push({ id: row.id, title: manifest.title, unitId: row.unitId, size, path })
  }
  return labs.slice(0, SHARE_LIMITS.labs)
}

/** Lists the recordings whose words are saved. */
async function readyRecordings(projectId: string): Promise<ShareContents["recordings"]> {
  const recordings: ShareContents["recordings"] = []
  for (const item of await listProjectAudio(projectId)) {
    const script = await projectAudioScript(projectId, item.id).catch(() => null)
    if (script)
      recordings.push({
        id: item.id,
        title: script.title,
        kind: script.kind,
        unitId: item.unitId ?? null,
        size: jsonSize(script),
      })
  }
  return recordings.slice(0, SHARE_LIMITS.recordings)
}

/** Reads the project something is in. */
async function readProject(client: ConvexHttpClient, projectId: string) {
  const project = await client.query(api.sharing.project, { projectId: projectId as Id<"projects"> })
  if (!project) throw new ShareError("This project was deleted.")
  return project
}

/** The word used for something that has gone. */
const GONE: Record<Exclude<ShareTarget["kind"], "project" | "unit">, string> = {
  paper: "This paper can't be shared.",
  lab: "This lab can't be shared.",
  recording: "This recording's script wasn't saved, so it can't be shared.",
}

/**
 * Lists what a thing has to share.
 * @throws {ShareError} When it has gone or can't be shared.
 */
export async function shareContents(client: ConvexHttpClient, target: ShareTarget): Promise<ShareContents> {
  const { kind, projectId, id } = target
  const project = await readProject(client, projectId)
  const empty: ShareContents = { kind, title: project.title, units: [], sources: [], exams: [], labs: [], recordings: [] }
  if (kind === "paper") {
    const paper = await readPaper(client, id, new Map())
    if (!paper || paper.projectId !== projectId) throw new ShareError(GONE.paper)
    const { title, questions } = paper.exam
    return { ...empty, title, exams: [{ id, title, questions: questions.length, size: jsonSize(paper.exam) }] }
  }
  if (kind === "lab") {
    const lab = (await readyLabs(projectId, project.labs)).find((entry) => entry.id === id)
    if (!lab) throw new ShareError(GONE.lab)
    return { ...empty, title: lab.title, labs: [{ id, title: lab.title, unitId: null, size: lab.size }] }
  }
  if (kind === "recording") {
    const recording = (await readyRecordings(projectId)).find((entry) => entry.id === id)
    if (!recording) throw new ShareError(GONE.recording)
    return { ...empty, title: recording.title, recordings: [{ ...recording, unitId: null }] }
  }
  const chosen = kind === "unit" ? project.units.filter((unit) => unit.id === id) : project.units
  if (kind === "unit" && !chosen.length) throw new ShareError("This unit was deleted.")
  if (chosen.length > SHARE_LIMITS.units || project.sources.length > SHARE_LIMITS.sources)
    throw new ShareError("This project is too large to share as one file.")
  const inScope = new Set<string>(chosen.map((unit) => unit.id))
  const units: ShareContents["units"] = []
  for (const unit of chosen) {
    const { lesson, questions, recaps, deck } = await readUnit(client, unit.id, new Map())
    units.push({
      id: unit.id,
      title: unit.title,
      lesson: lesson
        ? { sections: lesson.outline.sections.length, written: lesson.sections.length, size: jsonSize(lesson) }
        : null,
      practice: {
        questions: questions.length,
        cards: deck?.cards.length ?? 0,
        size: jsonSize([questions, recaps, deck ?? null]),
      },
    })
  }
  const labs = await readyLabs(projectId, project.labs)
  const recordings = await readyRecordings(projectId)
  /** Whether something filed under a unit, or under none, goes with what is shared. */
  const fits = (unitId: string | null) => (unitId ? inScope.has(unitId) : kind === "project")
  const exams: ShareContents["exams"] = []
  if (kind === "project")
    for (const { id: paperId } of project.exams.slice(0, SHARE_LIMITS.exams)) {
      const paper = await readPaper(client, paperId, new Map())
      if (paper)
        exams.push({
          id: paperId,
          title: paper.exam.title,
          questions: paper.exam.questions.length,
          size: jsonSize(paper.exam),
        })
    }
  return {
    ...empty,
    title: kind === "unit" ? chosen[0].title : project.title,
    units,
    sources: project.sources
      .filter((source) =>
        source.unitIds.length ? source.unitIds.some((unitId) => inScope.has(unitId)) : kind === "project"
      )
      .map((source) => ({
        id: source.id,
        unitIds: source.unitIds,
        reference: source.reference,
        textSize: Math.round(source.textLength * TEXT_RATIO),
        originalSize: source.relativeKey ? source.sizeBytes : 0,
      })),
    exams,
    labs: labs.filter((lab) => fits(lab.unitId)).map(({ id, title, unitId, size }) => ({ id, title, unitId, size })),
    recordings: recordings
      // One whose unit was deleted belongs to the project now.
      .map((audio) => ({ ...audio, unitId: project.units.some(({ id }) => id === audio.unitId) ? audio.unitId : null }))
      .filter((recording) => fits(recording.unitId)),
  }
}

/** Puts a source's whole text back together. A long one is stored cut short, and only its chunks reach the end. */
async function wholeText(client: ConvexHttpClient, projectId: string, sourceId: string): Promise<string> {
  const id = sourceId as Id<"sources">
  const source = await client.query(api.sources.getSource, { projectId: projectId as Id<"projects">, sourceId: id })
  let text = source?.extractedText ?? ""
  for (let after = -1; ; ) {
    const chunks = await client.query(api.sharing.sourceChunks, { sourceId: id, after })
    for (const chunk of chunks) {
      if (chunk.endOffset <= text.length) continue
      // Only blank space is left out between chunks. Keeping its length keeps every offset right.
      if (chunk.startOffset > text.length) text += "\n".repeat(chunk.startOffset - text.length)
      text += chunk.text.slice(text.length - chunk.startOffset)
    }
    const last = chunks.at(-1)
    if (!last) return text
    after = last.ordinal
  }
}

/** Deletes files nobody came back for. */
export async function cleanShareFolder(folder: string): Promise<void> {
  const now = Date.now()
  for (const name of await readdir(folder).catch(() => [])) {
    const path = join(folder, name)
    const info = await stat(path).catch(() => null)
    if (info && info.mtimeMs < now - KEEP_MS) await rm(path, { recursive: true, force: true })
  }
}

/** A finished file. */
export type MadeShare = { token: string; filename: string; size: number }

/** Whether a value has the form of a token, which names a folder. */
export function isShareToken(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{32}$/.test(value)
}

/** The folder finished files wait in. */
const exportsFolder = () => join(getDataRoot(), "Exports")

/** Finds a finished file. Null when it has been deleted. */
export async function madeShare(token: string): Promise<{ path: string; filename: string; size: number } | null> {
  if (!isShareToken(token)) return null
  const folder = join(exportsFolder(), token)
  const filename = (await readdir(folder).catch(() => [])).find((name) => name.endsWith(".blitz"))
  if (!filename) return null
  const path = join(folder, filename)
  return { path, filename, size: (await stat(path)).size }
}

/**
 * Writes a `.blitz` file.
 * @throws {ShareError} When there is nothing left to share.
 */
export async function makeShare(
  client: ConvexHttpClient,
  target: ShareTarget,
  choice: ShareChoice
): Promise<MadeShare> {
  const { projectId } = target
  const contents = chosenContents(await shareContents(client, target), choice)
  if (!hasContents(contents)) throw new ShareError("There's nothing ticked to share.")
  const project = await readProject(client, projectId)
  const unitKeys = new Map(contents.units.map((unit, index) => [unit.id, keyFor("u", index)]))
  const sourceKeys = new Map(contents.sources.map((source, index) => [source.id, keyFor("s", index)]))
  await cleanShareFolder(exportsFolder())
  const token = randomBytes(16).toString("hex")
  const folder = join(exportsFolder(), token)
  await mkdir(folder, { recursive: true })
  const filename = shareFilename(contents.title)
  const path = join(folder, filename)
  const writer = await ShareArchiveWriter.create(path)
  try {
    const manifest: ShareManifest = {
      format: SHARE_FORMAT,
      version: SHARE_VERSION,
      kind: target.kind,
      title: contents.title,
      createdAt: Date.now(),
      units: [],
      sources: [],
      exams: [],
      labs: [],
      recordings: [],
    }
    for (const unit of contents.units) {
      const key = unitKeys.get(unit.id)!
      const read = await readUnit(client, unit.id, sourceKeys)
      const lesson = unit.lesson ? read.lesson : undefined
      const practised = Boolean(unit.practice.questions || unit.practice.cards)
      const shared: ShareUnit = {
        ...(lesson ? { lesson } : {}),
        questions: practised ? read.questions : [],
        recaps: practised ? read.recaps : [],
        ...(practised && read.deck ? { deck: read.deck } : {}),
      }
      await writer.addText(`units/${key}.json`, JSON.stringify(shared))
      manifest.units.push({
        key,
        title: unit.title,
        lesson: lesson ? { sections: lesson.outline.sections.length, written: lesson.sections.length } : null,
        questions: shared.questions.length,
        cards: shared.deck?.cards.length ?? 0,
      })
    }
    for (const source of contents.sources) {
      const key = sourceKeys.get(source.id)!
      const row = project.sources.find((entry) => entry.id === source.id)
      if (!row) continue
      // The file itself is never read again by the other Blitz, so its text always goes with it.
      const text = await wholeText(client, projectId, source.id)
      if (text.trim()) await writer.addText(`text/${key}.txt`, text)
      if (source.originalSize && row.relativeKey)
        await writer.addFile(`originals/${key}/original`, await resolveProjectFile(projectId, row.relativeKey))
      manifest.sources.push({
        key,
        filename: row.filename.slice(0, 255),
        kind: row.kind,
        unitKeys: source.unitIds.flatMap((id) => unitKeys.get(id) ?? []),
        ...(source.reference ? { reference: true } : {}),
        ...(row.hash ? { hash: row.hash } : {}),
        ...(row.originalUrl ? { originalUrl: row.originalUrl.slice(0, 2_000) } : {}),
        ...(row.mimeType ? { mimeType: row.mimeType.slice(0, 200) } : {}),
        text: Boolean(text.trim()),
        original: Boolean(source.originalSize && row.relativeKey),
      })
    }
    for (const [index, { id }] of contents.exams.entries()) {
      const key = keyFor("e", index)
      const paper = await readPaper(client, id, unitKeys)
      if (!paper) continue
      await writer.addText(`exams/${key}.json`, JSON.stringify(paper.exam))
      manifest.exams.push({ key, title: paper.exam.title, questions: paper.exam.questions.length })
    }
    const labs = contents.labs.length ? await readyLabs(projectId, project.labs) : []
    for (const [index, { id, title, unitId }] of contents.labs.entries()) {
      const key = keyFor("l", index)
      const lab = labs.find((entry) => entry.id === id)
      if (!lab) continue
      await writeSharedLab(writer, key, lab.path)
      const unitKey = unitId ? unitKeys.get(unitId) : undefined
      manifest.labs.push({ key, title, ...(unitKey ? { unitKey } : {}) })
    }
    for (const [index, { id, unitId }] of contents.recordings.entries()) {
      const key = keyFor("r", index)
      const script = await projectAudioScript(projectId, id)
      if (!script) continue
      await writer.addText(`recordings/${key}.json`, JSON.stringify(script))
      const unitKey = unitId ? unitKeys.get(unitId) : undefined
      manifest.recordings.push({ key, title: script.title, kind: script.kind, ...(unitKey ? { unitKey } : {}) })
    }
    // Read back the way the other Blitz will, so a file it would refuse is never handed over.
    await writer.addText("manifest.json", JSON.stringify(shareManifestSchema.parse(manifest)))
    await writer.finish()
  } catch (error) {
    await writer.abandon()
    await rm(folder, { recursive: true, force: true })
    throw error
  }
  return { token, filename, size: writer.size }
}
