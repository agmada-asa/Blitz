/** Tracks active workspace chat provider runs so a later pause request can cancel the exact turn. */

type ChatRunKey = `${string}:${string}`

export type ChatRunRegistration = {
  readonly chatId: string
  readonly messageId: string
  readonly signal: AbortSignal
  readonly expiresAt: number
}

type ActiveRun = ChatRunRegistration & {
  readonly controller: AbortController
  readonly finished: Promise<void>
  readonly finish: () => void
}

const REGISTRY_KEY = Symbol.for("blitz.chat-run-registry")
type GlobalWithRegistry = typeof globalThis & {
  [REGISTRY_KEY]?: Map<ChatRunKey, ActiveRun>
}

/** Returns the HMR-stable process-local active run registry. */
function registry(): Map<ChatRunKey, ActiveRun> {
  const target = globalThis as GlobalWithRegistry
  return (target[REGISTRY_KEY] ??= new Map())
}

/** Creates the exact composite identity used to isolate one chat assistant run. */
function key(chatId: string, messageId: string): ChatRunKey {
  return `${chatId}:${messageId}`
}

/** Removes expired registrations and aborts their provider controllers. */
function removeExpired(now = Date.now()): void {
  for (const [entryKey, run] of registry()) {
    if (run.expiresAt <= now) {
      run.controller.abort()
      run.finish()
      registry().delete(entryKey)
    }
  }
}

/** Registers one active run and returns an exact identity cleanup callback. */
export function registerChatRun(
  chatId: string,
  messageId: string,
  controller: AbortController,
  expiresAt: number
): () => void {
  if (!chatId.trim() || !messageId.trim())
    throw new Error("Chat run identity is required")
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now())
    throw new Error("Chat run expiry is invalid")
  removeExpired()
  const runKey = key(chatId, messageId)
  if (registry().has(runKey)) throw new Error("Chat run is already active")
  let finish = (): void => {}
  const finished = new Promise<void>((resolve) => {
    finish = resolve
  })
  registry().set(runKey, {
    chatId,
    messageId,
    signal: controller.signal,
    expiresAt,
    controller,
    finished,
    finish,
  })
  return () => {
    finish()
    const current = registry().get(runKey)
    if (current?.controller === controller) registry().delete(runKey)
  }
}

/**
 * Unregisters `run` only while it is still the registration under `runKey`.
 * A continuation can register a replacement under the same identity while an
 * earlier pause is still waiting, and that replacement must stay registered.
 */
function removeIfCurrent(runKey: ChatRunKey, run: ActiveRun): void {
  if (registry().get(runKey) === run) registry().delete(runKey)
}

/**
 * Aborts one active run and awaits its background cleanup or a maximum
 * timeout. Only the run that was paused is unregistered afterwards, never a
 * replacement registered under the same identity while this waited.
 */
export async function pauseAndAwaitChatRun(
  chatId: string,
  messageId: string,
  timeoutMs = 2_500
): Promise<boolean> {
  removeExpired()
  const runKey = key(chatId, messageId)
  const run = registry().get(runKey)
  if (!run) return false
  run.controller.abort()
  if (timeoutMs > 0) {
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      run.finished,
      new Promise((resolve) => {
        timer = setTimeout(resolve, timeoutMs)
      }),
    ])
    clearTimeout(timer)
  }
  removeIfCurrent(runKey, run)
  return true
}

/** Reports whether the exact run identity is currently registered. */
export function hasChatRun(chatId: string, messageId: string): boolean {
  removeExpired()
  return registry().has(key(chatId, messageId))
}

const AFTER_REPLIES_KEY = Symbol.for("blitz.work-after-replies")
type GlobalWithWork = typeof globalThis & { [AFTER_REPLIES_KEY]?: Set<Promise<void>> }

/** Returns the HMR-stable set of work carrying on after replies in this process. */
function workAfterReplies(): Set<Promise<void>> {
  const target = globalThis as GlobalWithWork
  return (target[AFTER_REPLIES_KEY] ??= new Set())
}

/**
 * Counts work that carries on after its reply, such as compacting the chat, as
 * an active run until it ends, so an update doesn't restart the server during it.
 *
 * @param work - The work, which has its own time limit and never rejects.
 */
export function countAfterReply(work: Promise<void>): void {
  const all = workAfterReplies()
  all.add(work)
  void work.finally(() => all.delete(work))
}

/**
 * Counts unexpired runs in this server process, and work still going after
 * them. The local updater waits for zero before it restarts the server, so an
 * update does not cut a reply or a compaction short.
 */
export function activeChatRunCount(): number {
  removeExpired()
  return registry().size + workAfterReplies().size
}
