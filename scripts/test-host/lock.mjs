/**
 * Lock files that let one process at a time start or run a test host. A lock
 * names the process holding it, so one left by a killed process doesn't count.
 */

import { randomUUID } from "node:crypto"
import { link, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { dirname } from "node:path"
import { setTimeout as pause } from "node:timers/promises"
import { processStartTime } from "../process-groups.mjs"

/** After this long, whoever was clearing a dead lock must have died too. */
const GUARD_LIMIT_MS = 10_000

/** Reads a lock's text, or nothing when there is no lock. */
const readLock = (path) => readFile(path, "utf8").catch(() => undefined)

/** Returns whether the process named in a lock is still running. */
function isHeld(text) {
  try {
    const { pid, startedAt } = JSON.parse(text)
    return Boolean(startedAt) && processStartTime(pid) === startedAt
  } catch {
    return false
  }
}

/**
 * Deletes a lock whose process has died. One process at a time does this, and
 * checks again first, so it can't delete a lock taken since.
 */
async function removeDeadLock(path) {
  const guard = `${path}.clearing`
  try {
    await writeFile(guard, "", { flag: "wx" })
  } catch (error) {
    if (error.code !== "EEXIST") throw error
    // Held for milliseconds, unless its process was killed at that moment.
    const age = await stat(guard).then(({ mtimeMs }) => Date.now() - mtimeMs, () => 0)
    if (age > GUARD_LIMIT_MS) await rm(guard, { force: true })
    await pause(20)
    return
  }
  try {
    const held = await readLock(path)
    if (held !== undefined && !isHeld(held)) await rm(path, { force: true })
  } finally {
    await rm(guard, { force: true })
  }
}

/**
 * Takes a lock, unless a running process holds it.
 * @param {string} path The lock file.
 * @returns {Promise<(() => Promise<void>) | undefined>} Releases the lock, or
 *   nothing when another process, or an earlier call here, holds it.
 */
export async function takeLock(path) {
  const id = randomUUID()
  const own = `${path}.${id}`
  const text = JSON.stringify({ pid: process.pid, startedAt: processStartTime(process.pid), id })
  await mkdir(dirname(path), { recursive: true })
  // Written in full under another name first, so nobody reads half a lock.
  await writeFile(own, text)
  try {
    for (;;) {
      try {
        await link(own, path)
        return async () => {
          if ((await readLock(path)) === text) await rm(path, { force: true })
        }
      } catch (error) {
        if (error.code !== "EEXIST") throw error
      }
      const held = await readLock(path)
      if (held !== undefined && isHeld(held)) return undefined
      if (held !== undefined) await removeDeadLock(path)
    }
  } finally {
    await rm(own, { force: true })
  }
}
