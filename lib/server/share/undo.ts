/**
 * Takes back what an unfinished import added.
 *
 * An import is many separate writes, so each one is noted in a file beside the
 * staged `.blitz` as it is made. If a later part fails, the notes are followed
 * backwards. If Blitz is closed part way, the next start finds the notes and
 * does the same (`recoverShares`). Every step can be repeated safely, because
 * the last one before a crash may already have been done.
 */
import { appendFile, readdir, readFile, rm } from "node:fs/promises"
import { join } from "node:path"

import type { Id } from "../../../convex/_generated/dataModel.js"

/** Name of the notes. A folder that has them is an import that didn't finish. */
export const UNDO_FILE = "undo.jsonl"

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

  /** @param folder The folder the file is staged in. */
  constructor(folder: string) {
    this.path = join(folder, UNDO_FILE)
  }

  /** Begins the notes, saying which process is adding, so another one leaves them alone. */
  async start(): Promise<void> {
    await appendFile(this.path, `${JSON.stringify({ pid: process.pid })}\n`)
  }

  /** Notes something that was just added. */
  async add(step: UndoStep): Promise<void> {
    this.steps.push(step)
    await appendFile(this.path, `${JSON.stringify(step)}\n`)
  }

  /** Forgets it all, once there is nothing to take back. */
  async clear(): Promise<void> {
    await rm(this.path, { force: true })
  }

  /** Takes everything back. Returns whether nothing is left. */
  async undo(perform: TakeBack): Promise<boolean> {
    const whole = await undoSteps(this.steps, perform)
    // Whatever is left the learner is told about. A later start must not remove it once they may be using it.
    await this.clear()
    return whole
  }
}

/** Reads notes back. The last line can be cut short by the crash that left them. */
export function readUndoNotes(text: string): { pid: number | null; steps: UndoStep[] } {
  let pid: number | null = null
  const steps: UndoStep[] = []
  for (const line of text.split("\n")) {
    if (!line) continue
    try {
      const value = JSON.parse(line) as UndoStep | { pid: number }
      if ("pid" in value) pid = value.pid
      else steps.push(value)
    } catch {
      break
    }
  }
  return { pid, steps }
}

/** Whether another process that is still running has a number. */
function isRunningElsewhere(pid: number | null): boolean {
  if (pid === null || pid === process.pid) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM"
  }
}

/**
 * Takes back what an import had added when Blitz was closed part way through.
 * Run it only as Blitz starts, before anyone can have used what was added.
 * @param perform Takes back one step.
 * @param folder Where files are staged, each in a folder of its own.
 * @param tries How long to wait before each try, in milliseconds.
 */
export async function recoverShares(perform: TakeBack, folder: string, tries?: readonly number[]): Promise<void> {
  for (const name of await readdir(folder).catch(() => [])) {
    const text = await readFile(join(folder, name, UNDO_FILE), "utf8").catch(() => null)
    if (text === null) continue
    const { pid, steps } = readUndoNotes(text)
    if (isRunningElsewhere(pid)) continue
    if (await undoSteps(steps, perform, tries))
      await rm(join(folder, name), { recursive: true, force: true })
  }
}
