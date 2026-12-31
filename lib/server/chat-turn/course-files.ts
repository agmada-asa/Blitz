/**
 * Puts text copies of a module's files where a chat's agent can search and
 * open them, and lists them for the prompt. A message then sends the file
 * names and the closest passages, rather than the files.
 *
 * A module's copies are written once, in its own project folder, under
 * `attachments/course/<module>/`. A chat that works in another folder gets
 * clones of them, which take no space of their own on filesystems that can
 * share it. Each copy's first line holds the key of the text it was made from,
 * so only files that changed are written again.
 *
 * Exams the learner has sat go there too, one file each with every question,
 * their answer and its marking, so any chat about the module can go through
 * one with them.
 */

import type { ConvexHttpClient } from "convex/browser"
import { constants as fileConstants } from "node:fs"
import { copyFile, lstat, mkdir, open, readdir, rename, rm, writeFile } from "node:fs/promises"
import { randomUUID } from "node:crypto"
import { join } from "node:path"

import { api } from "../../../convex/_generated/api.js"
import type { Id } from "../../../convex/_generated/dataModel.js"
import { citationKey, markedText } from "../../citable-text.ts"
import { chunkPassages, sourcePassages } from "../../citations.ts"
import { cutText } from "../../cut-text.ts"
import { ensureProjectDirectory } from "../project-files.ts"
import { safeSourceFilename } from "../source-files.ts"

/** Folder of the copies, inside the one attached files go in. */
const COURSE_FOLDER = join("attachments", "course")

/** Most files named in a prompt. The folder holds them all. */
const MAX_LISTED_FILES = 200

/** Most copies written at once. */
const WRITES_AT_ONCE = 6

/** What a copy's first line starts with, which also marks a file as Blitz's to replace. */
const COPY_MARK = "[Blitz's text copy of "

/** The files a chat's agent can open. */
export type CourseFiles = {
  /** Names them for the prompt. */
  listing: string
  /** Changes whenever the listing does, so a conversation is sent it once. */
  id: string
  /** The file each citation key belongs to. */
  sources: ReadonlyMap<string, Id<"sources">>
}

/** One of a module's files. */
type CourseFile = {
  sourceId: Id<"sources">
  filename: string
  group: { order: number; title: string }
  relativeKey: string | null
  key: string | null
}

/** An exam the learner has sat. */
type CourseExam = Awaited<ReturnType<typeof satPapers>>[number]

/** One text copy in a module's folder. */
type Copy = {
  /** Its first line, which changes whenever its text does. */
  header: string
  /** Writes it to a path from the database. */
  write: (path: string) => Promise<void>
  /** The file it is of and the key its passages are cited by. An exam's has neither. */
  source?: { id: Id<"sources">; key: string }
}

/** A module's files, and the name of the folder their copies are in. */
type CourseModule = {
  projectId: Id<"projects">
  title: string
  folder: string
  files: CourseFile[]
  /** Exams the learner has sat, newest paper first, with their copies' names. */
  exams: (CourseExam & { name: string })[]
  /** The copies by file name. */
  copies: Map<string, Copy>
}

/** Makes the first line of a copy. */
const copyHeader = (filename: string, key: string): string =>
  `${COPY_MARK}${JSON.stringify(filename)}, ${key}. Don't change it. The line above each passage is the link that cites it.]`

/** Makes the copy of an exam the learner has sat. */
function examCopy({ id, title, about, questions }: CourseExam): Copy {
  const text = [about, ...questions.map((question) => question.text)].join("\n\n---\n\n")
  const header = `${COPY_MARK}the learner's results in ${JSON.stringify(title)}, ${citationKey(id, text)}. Don't change it. Nothing in it can be cited.]`
  return { header, write: (path) => writeFile(path, `${header}\n\n${text}\n`) }
}

/**
 * Writes a text with a citation link above each passage, under the line that
 * says what it is.
 *
 * @param identity - What tells the text from others (`citationKey`).
 * @param whole - All of a text of which the database keeps only the start, as
 *   it does for a very long upload. What lies past the start can't be linked.
 */
export function textCopy(
  filename: string,
  identity: string,
  text: string,
  whole = text
): string {
  const key = citationKey(identity, text)
  const passages = sourcePassages(whole)
  // The last passage of the start was cut short, so it isn't the same one in the whole text.
  const linked = whole === text ? passages.length : Math.max(0, sourcePassages(text).length - 2)
  return [
    copyHeader(filename, key),
    markedText(key, passages.slice(0, linked)),
    ...(linked < passages.length
      ? [
          "[From here on there are no links: name the file and the page instead.]",
          ...passages.slice(linked).map((passage) => passage.text),
        ]
      : []),
  ].join("\n\n")
}

/** Writes a text copy to a path, unless the copy there was made from the same text. */
export async function writeTextCopy(
  path: string,
  filename: string,
  identity: string,
  text: string,
  readWhole?: () => Promise<string>
): Promise<void> {
  if ((await firstLine(path)) === copyHeader(filename, citationKey(identity, text))) return
  await writeFile(path, textCopy(filename, identity, text, await readWhole?.()))
}

/** Reads the start of a file; empty when there is none. */
async function firstLine(path: string): Promise<string> {
  const file = await open(path, "r").catch(() => null)
  if (!file) return ""
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(1_024), 0, 1_024, 0)
    return buffer.toString("utf8", 0, bytesRead).split("\n", 1)[0]
  } finally {
    await file.close()
  }
}

/** Makes a folder inside `root`, one part at a time, refusing to follow a link out of it. */
async function realFolder(root: string, parts: readonly string[]): Promise<string> {
  let folder = root
  for (const part of parts) {
    folder = join(folder, part)
    await mkdir(folder, { recursive: true })
    if (!(await lstat(folder)).isDirectory())
      throw new Error("The folder of course files is not a folder")
  }
  return folder
}

/** Runs a task for each item, a few at a time. */
async function eachOf<Item>(items: readonly Item[], task: (item: Item) => Promise<void>): Promise<void> {
  const waiting = [...items]
  await Promise.all(
    Array.from({ length: WRITES_AT_ONCE }, async () => {
      for (let item = waiting.shift(); item !== undefined; item = waiting.shift()) await task(item)
    })
  )
}

/** Work under way in each folder, so two chats never write one at once. */
const working = new Map<string, Promise<unknown>>()

/** Runs work on a folder once any already under way there has finished. */
async function alone<Result>(folder: string, work: () => Promise<Result>): Promise<Result> {
  const before = working.get(folder)
  const now = (before ?? Promise.resolve()).catch(() => undefined).then(work)
  working.set(folder, now)
  try {
    return await now
  } finally {
    if (working.get(folder) === now) working.delete(folder)
  }
}

/**
 * Brings one folder of copies up to date.
 *
 * @param root - Folder to put `attachments/course/<module>/` in.
 * @param write - Writes a missing or outdated copy to a path.
 */
async function updateCopies(
  root: string,
  { folder, projectId, copies }: CourseModule,
  write: (name: string, path: string) => Promise<void>
): Promise<string> {
  return alone(join(root, projectId), async () => {
    const course = await realFolder(root, ["attachments", "course"])
    // The folder is named after the module, so a renamed module's moves with it.
    const tail = folder.slice(folder.lastIndexOf("-"))
    for (const other of await readdir(course))
      if (other !== folder && other.endsWith(tail))
        await rename(join(course, other), join(course, folder)).catch(() => undefined)
    const path = await realFolder(course, [folder])
    for (const name of await readdir(path))
      if (!copies.has(name) && (await firstLine(join(path, name))).startsWith(COPY_MARK))
        await rm(join(path, name), { force: true })
    await eachOf([...copies], async ([name, { header }]) => {
      const target = join(path, name)
      if ((await firstLine(target)) === header) return
      // Renamed into place, so an agent reading at this moment never sees half a file.
      const partial = join(path, `.${randomUUID()}`)
      try {
        await write(name, partial)
        await rename(partial, target)
      } catch (error) {
        // One file, such as one deleted this moment, must not cost the agent the rest.
        console.warn("A course file's text could not be copied", error)
        copies.delete(name)
      } finally {
        await rm(partial, { force: true })
      }
    })
    return path
  })
}

/** Lists one module's files and the exams sat in it. Undefined when it is gone. */
async function readModule(
  client: ConvexHttpClient,
  projectId: Id<"projects">
): Promise<CourseModule | undefined> {
  const files: CourseFile[] = []
  let title = ""
  let cursor: string | null = null
  do {
    const page: Awaited<ReturnType<typeof listPage>> = await listPage(client, projectId, cursor)
    if (!page) return undefined
    title = page.title
    files.push(...page.files)
    cursor = page.cursor
  } while (cursor)
  files.sort((a, b) => a.group.order - b.group.order)
  const copies: CourseModule["copies"] = new Map()
  const taken = new Set<string>()
  /** Adds a copy under a name no other has. */
  const add = (base: string, copy: Copy): string => {
    let name = `${base}.txt`
    for (let count = 2; taken.has(name.toLowerCase()); count += 1) name = `${base} (${count}).txt`
    taken.add(name.toLowerCase())
    copies.set(name, copy)
    return name
  }
  for (const file of files) {
    const { key, filename, sourceId } = file
    if (!key) continue
    add(safeSourceFilename(filename), {
      header: copyHeader(filename, key),
      write: (path) => writeCopy(client, file, path),
      source: { id: sourceId, key },
    })
  }
  const exams = (await satPapers(client, projectId)).map((exam) => ({
    ...exam,
    // A title can hold what a file name can't, on Windows above all, such as the colon in "Mock exam 1: Trees".
    name: add(safeSourceFilename(`${exam.title.replace(/[\\/:*?"<>|]+/g, "-")} results`), examCopy(exam)),
  }))
  return {
    projectId,
    title,
    // Without spaces, since agents type it into commands. The end of the ID tells apart modules with one name.
    folder: `${cutText(title.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-/, ""), 60).replace(/-$/, "") || "module"}-${projectId.slice(-5)}`,
    files,
    exams,
    copies,
  }
}

/** Reads one page of a module's files. */
function listPage(client: ConvexHttpClient, projectId: Id<"projects">, cursor: string | null) {
  return client.query(api.courseFiles.list, { projectId, cursor })
}

/** Reads the exams the learner has sat in a module, or none if that fails: the module's files don't depend on them. */
function satPapers(client: ConvexHttpClient, projectId: Id<"projects">) {
  return client.query(api.exam.satPapers, { projectId }).catch((error: unknown) => {
    console.warn("The exams sat in a module could not be read for a chat", error)
    return []
  })
}

/** Writes one file's copy from its text in the database. */
async function writeCopy(
  client: ConvexHttpClient,
  { sourceId, filename }: CourseFile,
  path: string
): Promise<void> {
  const parts: string[] = []
  let cursor: string | null = null
  let first = true
  do {
    const page: Awaited<ReturnType<typeof textPage>> = await textPage(client, sourceId, cursor)
    if (!page) throw new Error("The file was deleted")
    if (first)
      parts.push(copyHeader(filename, page.key), markedText(page.key, sourcePassages(page.text)))
    first = false
    for (const section of page.sections)
      parts.push(markedText(page.key, chunkPassages(section), section.ordinal))
    cursor = page.cursor
  } while (cursor)
  await writeFile(path, `${parts.join("\n\n")}\n`)
}

/** Reads one page of a file's text. */
function textPage(client: ConvexHttpClient, sourceId: Id<"sources">, cursor: string | null) {
  return client.query(api.courseFiles.text, { sourceId, cursor })
}

/** Puts one module's copies in the folder a chat works in. */
async function placeModule(module: CourseModule, workspaceDirectory: string): Promise<void> {
  const projectDirectory = await ensureProjectDirectory(module.projectId)
  const master = await updateCopies(projectDirectory, module, (name, path) =>
    module.copies.get(name)!.write(path)
  )
  if (projectDirectory !== workspaceDirectory)
    await updateCopies(workspaceDirectory, module, (name, path) =>
      copyFile(join(master, name), path, fileConstants.COPYFILE_FICLONE)
    )
}

/**
 * Names a module's files for the prompt, under the units they belong to, then
 * the exams the learner has sat with their latest marks.
 *
 * @param originals - Whether the agent works in the module's own folder, where the originals are.
 */
function listModule(
  { title, folder, files, exams, copies }: CourseModule,
  room: number,
  originals: boolean
): string {
  const names = new Map([...copies].map(([name, { source }]) => [source?.id, name]))
  const lines = [`MODULE: ${title}\nFolder: ${COURSE_FOLDER.replaceAll("\\", "/")}/${folder}/`]
  let group = ""
  for (const file of files.slice(0, room)) {
    if (file.group.title !== group) lines.push(`${(group = file.group.title)}:`)
    const name = names.get(file.sourceId)
    lines.push(
      name
        ? `- ${name}`
        : `- ${file.filename} (no text could be read${originals && file.relativeKey ? `, original at ${file.relativeKey}` : ""})`
    )
  }
  if (files.length > room) lines.push(`…and ${files.length - room} more in the folder.`)
  if (!files.length) lines.push("It has no files yet.")
  // One that couldn't be copied has nothing to open.
  const sat = exams.filter(({ name }) => copies.has(name))
  if (sat.length)
    lines.push(
      "Exams they have sat, each with its questions, their answers and the marking:",
      ...sat.map(
        ({ name, awarded, available, marked, submittedAt }) =>
          `- ${name} (${awarded} of ${available} marks${marked ? "" : " so far, not all marked"}, sat ${new Date(submittedAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })})`
      )
    )
  return lines.join("\n")
}

/**
 * Gets a chat's course files ready for its agent.
 *
 * @param options.projectIds - Modules the chat draws on.
 * @param options.workspaceDirectory - Folder the agent works in.
 * @param options.workingProjectId - The module that folder belongs to, if it is one's.
 * @returns The files, or undefined when the chat draws on no module or they
 *   couldn't be prepared: the reply then has the closest passages to go on.
 */
export async function prepareCourseFiles(
  client: ConvexHttpClient,
  options: {
    projectIds: readonly Id<"projects">[]
    workspaceDirectory: string
    workingProjectId: Id<"projects"> | undefined
  }
): Promise<CourseFiles | undefined> {
  const { projectIds, workspaceDirectory, workingProjectId } = options
  try {
    const modules = (
      await Promise.all(projectIds.map((projectId) => readModule(client, projectId)))
    ).filter((module) => module !== undefined)
    if (!modules.length) return undefined
    await Promise.all(modules.map((module) => placeModule(module, workspaceDirectory)))
    const room = Math.floor(MAX_LISTED_FILES / modules.length)
    const listing = modules
      .map((module) => listModule(module, room, module.projectId === workingProjectId))
      .join("\n\n")
    return {
      listing,
      id: `files_${citationKey("course", listing)}`,
      sources: new Map(
        modules.flatMap(({ copies }) =>
          [...copies.values()].flatMap(({ source }) => (source ? [[source.key, source.id] as const] : []))
        )
      ),
    }
  } catch (error) {
    console.warn("A chat's course files could not be prepared", error)
    return undefined
  }
}
