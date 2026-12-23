/**
 * Takes back what an unfinished import added.
 *
 * An import is many separate writes, so each one is noted in a file beside the
 * staged `.blitz` as it is made. If a later part fails, the notes are followed
 * backwards. If Blitz is closed part way, the next start finds the notes and
 * does the same (`recoverShares`). Every step can be repeated safely, because
 * the last one before a crash may already have been done. Notes are followed at
 * the first start that can reach the database and never kept for a later one,
 * which could delete something the learner has been using since.
 */
import { randomUUID } from "node:crypto"
import { appendFile, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises"
import { join } from "node:path"

import type { Id } from "../../../convex/_generated/dataModel.js"
import { ShareArchiveError } from "./archive.ts"

/** Name of the notes. A folder that has them is an import that didn't finish. */
export const UNDO_FILE = "undo.jsonl"

/** How often an import that is running touches its notes, to show that it is. */
const TOUCH_MS = 3_000

/** How long notes go untouched before whatever was writing them is taken to have gone. */
const QUIET_MS = 15_000

/** How often to ask whether the database answers yet. */
const READY_MS = 1_000

/** Names this run of Blitz. A process number alone can be given to something else after a crash. */
const RUN = Symbol.for("blitz.share-run")
type WithRun = typeof globalThis & { [RUN]?: string }

/** This run's name, kept on the global object because routes and startup are bundled apart. */
const thisRun = () => ((globalThis as WithRun)[RUN] ??= randomUUID())

/**
 * How long to wait before each try. Later ones give the database time to come
 * back, or to finish clearing a long file's text in the background, which has
 * to be gone before its project can be deleted.
 */
const TRIES_MS = [0, 500, 1_500, 3_000, 5_000, 10_000]

/** One thing that was added. */
export type UndoStep =
  | { kind: "project"; projectId: Id<"projects"> }
  | { kind: "unit"; unitId: Id<"units"> }
  /** A file the project already had, which joined more units. */
  | { kind: "joined"; sourceId: Id<"sources">; unitIds: Id<"units">[] }
  | { kind: "source"; projectId: Id<"projects">; sourceId: Id<"sources"> }
  | { kind: "original"; projectId: Id<"projects">; key: string }
  | { kind: "paper"; paperId: Id<"examPapers"> }
  | { kind: "lab-folder"; projectId: Id<"projects">; folder: string }
  | { kind: "lab"; labId: Id<"labs"> }
  | { kind: "recording"; projectId: Id<"projects">; audioId: string }

/** Takes one thing back. Does nothing when it has already gone. */
export type TakeBack = (step: UndoStep) => Promise<void>

/**
 * Takes everything back, trying again what fails.
 * @param steps What was added, oldest first.
 * @param perform Takes back one of them.
 * @param tries How long to wait before each try, in milliseconds.
 * @returns Whether nothing is left.
 */
export async function undoSteps(
  steps: readonly UndoStep[],
  perform: TakeBack,
  tries: readonly number[] = TRIES_MS
): Promise<boolean> {
  // Newest first, so nothing is removed while something added after it still points to it.
  let left = [...steps].reverse()
  for (const wait of tries) {
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait))
    const failed: UndoStep[] = []
    for (const step of left)
      await perform(step).catch((error: unknown) => {
        console.warn(`Part of a shared file could not be taken back out (${step.kind})`, error)
        failed.push(step)
      })
    left = failed
    if (!left.length) return true
  }
  return false
}

/** What one import has added so far, in memory and on disk. */
export class UndoLog {
  private readonly steps: UndoStep[] = []
  private readonly path: string
  private touching: NodeJS.Timeout | undefined

  /** @param folder The folder the file is staged in. */
  constructor(folder: string) {
    this.path = join(folder, UNDO_FILE)
  }

  /**
   * Begins the notes, saying which run of Blitz is adding, so another one leaves them alone.
   * @throws {ShareArchiveError} When the file already has notes, which are still needed.
   */
  async start(): Promise<void> {
    await writeFile(this.path, `${JSON.stringify({ pid: process.pid, run: thisRun() })}\n`, { flag: "wx" }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "EEXIST") throw error
        throw new ShareArchiveError("Blitz is still tidying up from the last time you added this. Try again in a minute.")
      }
    )
    this.touching = setInterval(() => {
      const now = new Date()
      void utimes(this.path, now, now).catch(() => undefined)
    }, TOUCH_MS)
    this.touching.unref()
  }

  /** Notes something that was just added. */
  async add(step: UndoStep): Promise<void> {
    this.steps.push(step)
    await appendFile(this.path, `${JSON.stringify(step)}\n`)
  }

  /** Forgets it all, once there is nothing to take back. */
  async clear(): Promise<void> {
    await rm(this.path, { force: true })
    clearInterval(this.touching)
  }

  /** Takes everything back. Returns whether nothing is left. */
  async undo(perform: TakeBack): Promise<boolean> {
    // Without a beginning, any notes there belong to an earlier import.
    if (!this.touching) return true
    const whole = await undoSteps(this.steps, perform)
    // Whatever is left the learner is told about. A later start must not remove it once they may be using it.
    await this.clear()
    return whole
  }
}

/** Whether a staged file has notes: it is being added now, or was when Blitz closed. */
export function hasUndoNotes(folder: string): Promise<boolean> {
  return stat(join(folder, UNDO_FILE)).then(() => true, () => false)
}

/** What notes say: which run of Blitz wrote them, and what it added. */
type UndoNotes = { pid: number | null; run: string | null; steps: UndoStep[] }

/** Reads notes back. The last line can be cut short by the crash that left them. */
export function readUndoNotes(text: string): UndoNotes {
  const notes: UndoNotes = { pid: null, run: null, steps: [] }
  for (const line of text.split("\n")) {
    if (!line) continue
    try {
      const value = JSON.parse(line) as UndoStep | { pid: number; run: string }
      if ("pid" in value) Object.assign(notes, value)
      else notes.steps.push(value)
    } catch {
      break
    }
  }
  return notes
}

/** Whether a process that is still running has a number. */
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM"
  }
}

/** Whether the import that wrote some notes is still going, here or in another Blitz. */
async function isStillAdding(path: string, { pid, run }: UndoNotes, quietMs: number): Promise<boolean> {
  if (run === thisRun()) return true
  if (pid === null || pid === process.pid || !isRunning(pid)) return false
  // The number may belong to some other program by now, so see whether anything touches the notes.
  const touched = () => stat(path).then((info) => info.mtimeMs, () => null)
  const before = await touched()
  await new Promise((resolve) => setTimeout(resolve, quietMs))
  return (await touched()) !== before
}

/** What recovering can be told, which tests shorten. */
type RecoverOptions = {
  /** Resolves once the database answers. Tried until it does, since nothing can be used before then either. */
  ready?: () => Promise<unknown>
  /** How long to wait before each try at taking something back, in milliseconds. */
  tries?: readonly number[]
  /** How long notes go untouched before their import counts as gone. */
  quietMs?: number
}

/**
 * Takes back what an import had added when Blitz was closed part way through.
 * Run it only as Blitz starts, before the learner has had time to use what was
 * added. The notes go afterwards whether or not everything could be taken back.
 * @param perform Takes back one step.
 * @param folder Where files are staged, each in a folder of its own.
 */
export async function recoverShares(
  perform: TakeBack,
  folder: string,
  { ready, tries, quietMs = QUIET_MS }: RecoverOptions = {}
): Promise<void> {
  /** Follows one import's notes, if it left any. */
  const recover = async (name: string) => {
    const path = join(folder, name, UNDO_FILE)
    const text = await readFile(path, "utf8").catch(() => null)
    if (text === null) return
    const notes = readUndoNotes(text)
    if (await isStillAdding(path, notes, quietMs)) return
    while (ready && !(await ready().then(() => true, () => false)))
      await new Promise((resolve) => setTimeout(resolve, READY_MS).unref())
    if (!(await undoSteps(notes.steps, perform, tries)))
      console.error("Part of a shared file that was being added when Blitz closed could not be taken back out")
    await rm(join(folder, name), { recursive: true, force: true })
  }
  await Promise.all((await readdir(folder).catch(() => [])).map(recover))
}
