/**
 * Counts the labs being written by this server, so an update can wait for them
 * instead of ending a turn halfway (`app/api/health/route.ts`). It is apart
 * from `build.ts` so the health check doesn't load the compiler.
 */

/** Holds the count across development reloads, which run this file again. */
const COUNT_KEY = Symbol.for("blitz.lab-run-count")
type GlobalWithCount = typeof globalThis & { [COUNT_KEY]?: number }

/** Returns how many labs are being written now. */
export function activeLabRunCount(): number {
  return (globalThis as GlobalWithCount)[COUNT_KEY] ?? 0
}

/**
 * Counts a lab as being written until the work ends, however it ends.
 * @param work The agent's turns.
 */
export async function whileLabRuns(work: () => Promise<void>): Promise<void> {
  const target = globalThis as GlobalWithCount
  target[COUNT_KEY] = activeLabRunCount() + 1
  try {
    await work()
  } finally {
    target[COUNT_KEY] = activeLabRunCount() - 1
  }
}
