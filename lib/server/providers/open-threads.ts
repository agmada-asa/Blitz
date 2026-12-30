/**
 * Keeps a chat's runtime thread open between its turns, so the next reply
 * starts at once instead of waiting for a runtime to start, reload the
 * conversation, and connect the learner's tools again.
 *
 * Each chat holds at most one open thread, under a key of its own. A turn takes
 * the thread out while it runs and puts it back afterwards; a thread nobody
 * takes closes itself after `OPEN_THREAD_TTL_MS`. A turn whose settings or
 * saved thread differ closes the open one and starts its own, so reuse never
 * changes what a turn runs with, and two runtimes never hold one conversation.
 * Typing or pressing Talk also opens a thread here before its turn is sent.
 *
 * Between turns a waiting thread can also be worked on (`workOnOpenThread`),
 * which is how a full chat is compacted after its reply. The chat's next turn
 * waits for that work, and so does closing the thread.
 *
 * The pool lives on `globalThis` so the chat and prewarm routes share it within
 * one server process, across hot reloads.
 */

import type { Engine, Thread, ThreadOptions } from "agent-engines"

import type { ToolCallHandler } from "./engine-pool.ts"

/** How long an open thread waits for its chat's next turn before it is closed. */
export const OPEN_THREAD_TTL_MS = 3 * 60 * 1_000

/**
 * Most threads kept open at once; the one waiting longest is closed to make
 * room. Only the chat in use is worth it: with the learner's own plugins and
 * tools loaded, one Codex runtime was measured holding about 1 GB.
 */
const MAX_OPEN_THREADS = 1

/** How long closing a thread's runtime may take before it is left to exit. */
const CLOSE_TIMEOUT_MS = 1_000

/** How long a turn waits for a thread still being opened before starting its own. */
const OPENING_TIMEOUT_MS = 10_000

/** An open thread and the engine that runs it. */
export type OpenThread = {
  readonly engine: Engine
  readonly thread: Thread
  /** Points the engine's host tools at the running turn's handler (Codex). */
  readonly bindToolCalls?: (handler: ToolCallHandler | undefined) => void
}

/** What a turn needs an open thread to match before it may use it. */
export type OpenThreadMatch = {
  /** The turn's provider and thread options, from `openThreadSettings`. */
  readonly settings: string
  /** Saved thread the turn resumes; omitted, only a thread with no turns yet matches. */
  readonly threadId?: string
}

/** One thread waiting for its chat's next turn. */
type Entry = {
  readonly settings: string
  /** Whether no turn has run on the thread yet. */
  readonly fresh: boolean
  readonly opening: Promise<OpenThread>
  readonly timer: ReturnType<typeof setTimeout>
  /**
   * Runs if the thread fails to open, or closes because no turn came for it.
   * Not run when a turn came and couldn't use it: that turn has the chat now.
   */
  readonly onUnused?: () => void | Promise<void>
}

/** Work being done on a waiting thread between its chat's turns. */
type ThreadWork = {
  readonly entry: Entry
  /** Settles once the thread is free again. Never rejects. */
  done: Promise<void>
  /** Whether a turn has come for the chat since the work began. */
  wanted: boolean
}

const OPEN_KEY = Symbol.for("blitz.open-threads")
const CLOSING_KEY = Symbol.for("blitz.closing-threads")
const CLAIMED_KEY = Symbol.for("blitz.claimed-threads")
const WORK_KEY = Symbol.for("blitz.thread-work")
type GlobalWithThreads = typeof globalThis & {
  [OPEN_KEY]?: Map<string, Entry>
  [CLOSING_KEY]?: Map<string, Promise<void>>
  [CLAIMED_KEY]?: Set<string>
  [WORK_KEY]?: Map<string, ThreadWork>
}

/** Returns the process-wide open threads, keyed by chat. */
function threads(): Map<string, Entry> {
  const target = globalThis as GlobalWithThreads
  return (target[OPEN_KEY] ??= new Map())
}

/** Threads nobody came for that are being closed and tidied up after, keyed by chat. */
function closingThreads(): Map<string, Promise<void>> {
  const target = globalThis as GlobalWithThreads
  return (target[CLOSING_KEY] ??= new Map())
}

/**
 * Chats a turn has come for since Blitz started. Kept by chat rather than on its thread, since one opened
 * early can be held only after the turn has gone ahead without it.
 */
function claimedChats(): Set<string> {
  const target = globalThis as GlobalWithThreads
  return (target[CLAIMED_KEY] ??= new Set())
}

/** Work under way on chats' threads, keyed by chat. It outlives its entry when another chat takes the entry's place. */
function threadWork(): Map<string, ThreadWork> {
  const target = globalThis as GlobalWithThreads
  return (target[WORK_KEY] ??= new Map())
}

/** Resolves with the operation, or undefined once `ms` pass or it fails. */
function within<T>(operation: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    operation.catch(() => undefined),
    new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

/** Takes an entry out of the pool, if it is still waiting under `key`. */
function remove(key: string, entry: Entry): void {
  clearTimeout(entry.timer)
  if (threads().get(key) === entry) threads().delete(key)
}

/**
 * Closes an entry's runtime, now or as soon as it has opened and any work on
 * its thread is done. Resolves within a short bound, so a caller can wait for
 * the conversation to be let go.
 */
async function close(entry: Entry): Promise<void> {
  const closing = entry.opening.then(async ({ engine }) => {
    const work = [...threadWork().values()].find((item) => item.entry === entry)
    await work?.done
    await engine.close()
  })
  await within(closing, CLOSE_TIMEOUT_MS)
}

/** Closes a thread its chat never came back for, then tidies up after it. */
function expire(key: string, entry: Entry): void {
  remove(key, entry)
  tidyUp(key, entry, close(entry))
}

/** Runs `onUnused` once the thread has `closed`, unless a turn comes for the chat first. */
function tidyUp(key: string, entry: Entry, closed: Promise<void>): void {
  const done = closed
    .then(() => (claimedChats().has(key) || threads().has(key) ? undefined : entry.onUnused?.()))
    .catch(() => undefined)
    .finally(() => {
      if (closingThreads().get(key) === done) closingThreads().delete(key)
    })
  closingThreads().set(key, done)
}

/**
 * Says a turn has come for a chat, before the turn makes the chat's folder. Threads
 * opened for the chat are no longer tidied up after, and one already being tidied up is
 * waited for, so the folder can't be removed from under the turn.
 *
 * @param key - The chat's key.
 */
export async function claimOpenThread(key: string): Promise<void> {
  claimedChats().add(key)
  await finishClosing(key)
}

/**
 * Waits until a chat's last thread has gone and been tidied up after. Called before
 * the folder is made for a thread that's opened early.
 *
 * @param key - The chat's key.
 */
export async function finishClosing(key: string): Promise<void> {
  await closingThreads().get(key)
}

/**
 * The settings an open thread is matched on. Two turns share a thread only
 * when their provider and every thread option are the same.
 *
 * @param providerId - Blitz provider of the turn.
 * @param options - The turn's thread options. A seed only starts a thread, so
 *   it is left out.
 */
export function openThreadSettings(
  providerId: string,
  options: ThreadOptions
): string {
  return JSON.stringify([providerId, { ...options, seed: undefined }])
}

/**
 * Leaves a thread open for the chat's next turn, closing any other thread
 * waiting under the same key.
 *
 * @param key - The chat's key.
 * @param held.settings - From `openThreadSettings`.
 * @param held.fresh - Whether no turn has run on the thread yet.
 * @param held.opening - The thread, which may still be opening. A failure to
 *   open drops the entry.
 * @param held.onUnused - Runs if the thread fails to open or no turn comes for it.
 */
export function holdOpenThread(
  key: string,
  held: Pick<Entry, "settings" | "fresh" | "opening" | "onUnused">
): void {
  const entries = threads()
  const existing = entries.get(key)
  if (existing) {
    remove(key, existing)
    void close(existing)
  }
  while (entries.size >= MAX_OPEN_THREADS) {
    const [oldestKey, oldest] = entries.entries().next().value!
    expire(oldestKey, oldest)
  }
  const timer = setTimeout(() => expire(key, entry), OPEN_THREAD_TTL_MS)
  timer.unref?.()
  const entry: Entry = { ...held, timer }
  entries.set(key, entry)
  held.opening.catch(() => {
    if (entries.get(key) !== entry) return
    remove(key, entry)
    tidyUp(key, entry, Promise.resolve())
  })
}

/** Whether an entry can serve a turn, judged before the thread has finished opening. */
function matches(entry: Entry, match: OpenThreadMatch): boolean {
  return (
    entry.settings === match.settings &&
    entry.fresh === (match.threadId === undefined)
  )
}

/**
 * Whether a thread that fits the chat's next turn is already open or opening.
 *
 * @param key - The chat's key.
 * @param match - The settings and saved thread the turn will run with.
 */
export function hasOpenThread(key: string, match: OpenThreadMatch): boolean {
  const entry = threads().get(key)
  return entry !== undefined && matches(entry, match)
}

/**
 * Works on a chat's waiting thread before its next turn. The thread stays in
 * the pool meanwhile; a turn must wait for `openThreadWork` before taking it.
 * Does nothing when the chat has no thread waiting that has run a turn.
 *
 * @param key - The chat's key.
 * @param work - Given the thread, and a check for whether a turn has come for
 *   the chat since. Resolves with whether the thread can still be used; one
 *   that can't, or work that fails, closes it.
 * @returns Once the thread is free again. Never rejects.
 */
export async function workOnOpenThread(
  key: string,
  work: (thread: Thread, wanted: () => boolean) => Promise<boolean>
): Promise<void> {
  const entry = threads().get(key)
  if (!entry || entry.fresh || threadWork().has(key)) return
  const item: ThreadWork = { entry, wanted: false, done: Promise.resolve() }
  threadWork().set(key, item)
  item.done = (async () => {
    let usable = false
    try {
      const { thread } = await entry.opening
      usable = await work(thread, () => item.wanted)
    } catch {
      // The thread's state is unknown, so the next turn opens its own.
    }
    // First, because closing waits for the work on the thread.
    threadWork().delete(key)
    if (usable) return
    remove(key, entry)
    await close(entry)
  })()
  await item.done
}

/**
 * The work under way on a chat's thread, for its next turn to wait for.
 *
 * @param key - The chat's key.
 * @returns A promise that never rejects, or undefined when the thread is free.
 */
export function openThreadWork(key: string): Promise<void> | undefined {
  const item = threadWork().get(key)
  if (!item) return undefined
  item.wanted = true
  return item.done
}

/** Whether a chat's thread is being worked on, so nothing else may open the conversation. */
export function isOpenThreadBusy(key: string): boolean {
  return threadWork().has(key)
}

/**
 * Takes the chat's open thread for a turn when it matches. The caller owns it
 * from then on and must close it or hold it again. One that does not match is
 * closed first, so the turn can safely open the conversation itself.
 *
 * @param key - The chat's key.
 * @param match - The settings and saved thread the turn runs with.
 * @returns The thread, or undefined when the turn must open its own.
 */
export async function takeOpenThread(
  key: string,
  match: OpenThreadMatch
): Promise<OpenThread | undefined> {
  const entry = threads().get(key)
  if (!entry) return undefined
  remove(key, entry)
  if (!matches(entry, match)) {
    await close(entry)
    return undefined
  }
  const open = await within(entry.opening, OPENING_TIMEOUT_MS)
  if (open && (entry.fresh || open.thread.id === match.threadId)) return open
  await close(entry)
  return undefined
}
