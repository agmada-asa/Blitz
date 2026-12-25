/**
 * Shares one running setup check per provider among the `GET /api/providers`
 * requests that arrive together, so they don't each start every AI command-line
 * tool. A finished answer is never kept: a request made after a check ends
 * always starts another, so it sees sign-ins and sign-outs made anywhere.
 */

import type { AiProviderId } from "../../ai-model-settings.ts"
import { getProviderDefinition } from "./registry.ts"
import type { ProviderAvailability } from "./types.ts"

/**
 * How long after it starts a running check can still be joined. It bounds how
 * old a shared answer can be, and leaves a hung check behind.
 */
export const PROVIDER_CHECK_JOIN_MS = 5_000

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
  const running = new Map<
    AiProviderId,
    { startedAt: number; promise: Promise<ProviderAvailability> }
  >()

  return {
    /**
     * Returns one provider's setup state, from the running check when one
     * started recently enough, else from a new one.
     *
     * @throws When the check throws, to everyone sharing it.
     */
    read(providerId: AiProviderId): Promise<ProviderAvailability> {
      const current = running.get(providerId)
      if (current && now() - current.startedAt < PROVIDER_CHECK_JOIN_MS)
        return current.promise
      const promise: Promise<ProviderAvailability> = Promise.resolve()
        .then(() => check(providerId))
        .finally(() => {
          // A newer check may have taken its place.
          if (running.get(providerId)?.promise === promise)
            running.delete(providerId)
        })
      running.set(providerId, { startedAt: now(), promise })
      return promise
    },

    /**
     * Stops the running check being joined, as after a sign-in change, which it
     * may have started before.
     */
    clear(providerId: AiProviderId): void {
      running.delete(providerId)
    },
  }
}

/** The checks `/api/providers` reads and clears. */
export const providerChecks = createProviderChecks((providerId) =>
  getProviderDefinition(providerId).checkAvailability({
    workspaceDirectory: process.cwd(),
  })
)
