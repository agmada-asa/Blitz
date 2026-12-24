/**
 * Keeps one setup check per provider, so `GET /api/providers` does not start
 * every AI command-line tool for every caller. Callers share a check already in
 * flight, and a finished answer is reused, then refreshed behind the caller.
 */

import type { AiProviderId } from "../../ai-model-settings.ts"
import { getProviderDefinition } from "./registry.ts"
import type { ProviderAvailability } from "./types.ts"

/** How long an answer is served without checking again. */
export const PROVIDER_CHECK_FRESH_MS = 30_000
/** How long an older answer is still served while one refresh runs behind it. */
export const PROVIDER_CHECK_STALE_MS = 10 * 60_000
/** A check still running after this long is taken as hung, and no longer joined. */
const PROVIDER_CHECK_HUNG_MS = 60_000

/**
 * How old an answer a caller accepts:
 * - `cached`: any answer younger than the stale limit, at once.
 * - `current`: only a fresh one, else the check now running or a new one.
 * - `fresh`: a check started for this caller, such as just after a sign-in.
 */
export type ProviderCheckMode = "cached" | "current" | "fresh"

/** One provider's answer and where it came from. */
export interface ProviderCheckRead {
  readonly result: ProviderAvailability
  /** `checked`: the caller waited for it. `stale`: a refresh is running behind it. */
  readonly source: "checked" | "cached" | "stale"
}

/** What is known about one provider. */
type Entry = {
  /** The last kept answer, dated when its check started. */
  value?: { readonly result: ProviderAvailability; readonly at: number }
  /** The newest check still running; only it may replace `value`. */
  running?: {
    readonly startedAt: number
    readonly promise: Promise<ProviderAvailability>
  }
}

/** Whether an answer says something definite, rather than that the check failed. */
function isDefinite(result: ProviderAvailability): boolean {
  return (
    result.reason !== "probe-failed" &&
    !(result.available && result.authenticated === null)
  )
}

/**
 * Creates a set of shared checks.
 *
 * @param check - Runs one provider's real check.
 * @param now - The clock, in milliseconds.
 */
export function createProviderChecks(
  check: (providerId: AiProviderId) => Promise<ProviderAvailability>,
  now: () => number = Date.now
) {
  const entries = new Map<AiProviderId, Entry>()

  /** Returns a provider's entry, creating it on first use. */
  const entryFor = (providerId: AiProviderId): Entry => {
    let entry = entries.get(providerId)
    if (!entry) entries.set(providerId, (entry = {}))
    return entry
  }

  /**
   * Starts a check and makes it the one callers join. A check that `clear` or a
   * newer check has replaced still answers its own callers, but is not kept.
   * A failed one is not kept either, and drops the answer before it.
   */
  const start = (
    providerId: AiProviderId,
    entry: Entry
  ): Promise<ProviderAvailability> => {
    const startedAt = now()
    const promise: Promise<ProviderAvailability> = Promise.resolve()
      .then(() => check(providerId))
      .then(
        (result) => {
          if (entry.running?.promise === promise) {
            entry.running = undefined
            entry.value = isDefinite(result)
              ? { result, at: startedAt }
              : undefined
          }
          return result
        },
        (error: unknown) => {
          if (entry.running?.promise === promise) {
            entry.running = undefined
            entry.value = undefined
          }
          throw error
        }
      )
    entry.running = { startedAt, promise }
    return promise
  }

  /** Returns the running check unless it has hung, else starts one. */
  const join = (
    providerId: AiProviderId,
    entry: Entry
  ): Promise<ProviderAvailability> =>
    entry.running && now() - entry.running.startedAt < PROVIDER_CHECK_HUNG_MS
      ? entry.running.promise
      : start(providerId, entry)

  return {
    /**
     * Returns one provider's setup state.
     *
     * @param providerId - The provider to report.
     * @param mode - How old an answer the caller accepts.
     * @throws When the caller had to wait and the check itself threw.
     */
    async read(
      providerId: AiProviderId,
      mode: ProviderCheckMode = "cached"
    ): Promise<ProviderCheckRead> {
      const entry = entryFor(providerId)
      const { value } = entry
      if (mode !== "fresh" && value) {
        const age = now() - value.at
        if (age < PROVIDER_CHECK_FRESH_MS)
          return { result: value.result, source: "cached" }
        if (mode === "cached" && age < PROVIDER_CHECK_STALE_MS) {
          // Nobody waits for this refresh, so its failure is handled here.
          join(providerId, entry).catch(() => undefined)
          return { result: value.result, source: "stale" }
        }
      }
      const result = await (mode === "fresh"
        ? start(providerId, entry)
        : join(providerId, entry))
      return { result, source: "checked" }
    },

    /**
     * Forgets a provider's answer after its sign-in changes. A check already
     * running began before the change, so it is not joined or kept.
     */
    clear(providerId: AiProviderId): void {
      const entry = entryFor(providerId)
      entry.value = undefined
      entry.running = undefined
    },
  }
}

/** The process's one set of checks. */
const REGISTRY = Symbol.for("blitz.provider-checks")
type WithChecks = typeof globalThis & {
  [REGISTRY]?: ReturnType<typeof createProviderChecks>
}

/**
 * Returns the shared checks. They live on `globalThis` because Next can load a
 * route's modules more than once in one process.
 */
export function providerChecks(): ReturnType<typeof createProviderChecks> {
  return ((globalThis as WithChecks)[REGISTRY] ??= createProviderChecks(
    (providerId) =>
      getProviderDefinition(providerId).checkAvailability({
        workspaceDirectory: process.cwd(),
      })
  ))
}
