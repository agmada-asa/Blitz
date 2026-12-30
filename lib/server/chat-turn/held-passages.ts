/**
 * Remembers which citation passages each runtime conversation already holds in
 * full, so a chat's next message lists those by how they start instead of
 * sending their text again.
 *
 * A turn takes its conversation's record out and puts it back once the reply
 * is saved. So whatever goes wrong in between, such as a stopped reply or a
 * compaction, leaves no record, and the next message sends every passage. The
 * same goes for a restart, since records live only in this process.
 */

/** Most conversations remembered at once; the one used longest ago is dropped. */
const MAX_CONVERSATIONS = 100

const HELD_KEY = Symbol.for("blitz.held-passages")
type GlobalWithPassages = typeof globalThis & {
  [HELD_KEY]?: Map<string, ReadonlySet<string>>
}

/** Returns the process-wide records, keyed by runtime thread, across hot reloads. */
function conversations(): Map<string, ReadonlySet<string>> {
  const target = globalThis as GlobalWithPassages
  return (target[HELD_KEY] ??= new Map())
}

/**
 * Takes out the record of a conversation, for a turn that carries it on.
 *
 * @param threadId - The conversation's runtime thread.
 * @returns IDs of the passages it holds in full; none when that isn't known.
 */
export function takeHeldPassages(threadId: string): ReadonlySet<string> {
  const held = conversations().get(threadId)
  conversations().delete(threadId)
  return held ?? new Set()
}

/**
 * Reads the record of a conversation and leaves it in place, for a turn that
 * runs on a copy of it.
 */
export function readHeldPassages(threadId: string): ReadonlySet<string> {
  return conversations().get(threadId) ?? new Set()
}

/**
 * Records what a conversation holds once a turn has finished.
 *
 * @param threadId - The conversation's runtime thread.
 * @param ids - The passages it held before the turn, and those the turn sent.
 */
export function holdPassages(threadId: string, ids: Iterable<string>): void {
  const all = conversations()
  all.delete(threadId)
  all.set(threadId, new Set(ids))
  while (all.size > MAX_CONVERSATIONS) all.delete(all.keys().next().value!)
}

/**
 * Forgets a conversation that has been compacted, since a summary took the
 * place of its passages.
 *
 * @param threadId - The conversation's runtime thread.
 */
export function forgetHeldPassages(threadId: string): void {
  conversations().delete(threadId)
}
