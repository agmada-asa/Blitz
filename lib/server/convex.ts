/**
 * Creates the server-side Convex client shared by route handlers, server
 * modules, and the background worker.
 *
 * Every server caller resolves the deployment URL here so the lookup order
 * stays in one place. Callers that answer HTTP requests pass their own
 * `unavailable` error so the response keeps their feature-specific copy and
 * status code instead of exposing configuration details.
 */

import { ConvexHttpClient } from "convex/browser"

import { isDatabaseBusyError } from "../convex-errors.ts"

/** Builds the error a caller reports when Convex cannot be reached. */
export type ConvexUnavailableError = () => Error

/** Default error for callers that do not need feature-specific copy. */
const databaseNotConfigured: ConvexUnavailableError = () =>
  new Error("Blitz's database is not configured")

/** How long to wait before each new try of a call the database was too busy for, in milliseconds. */
const BUSY_DELAYS_MS = [250, 500, 1_000, 2_000]

/** Convex's HTTP status for a function that failed, with the error in its body. */
const FUNCTION_FAILED_STATUS = 560

/**
 * Sends a database call, and sends it again when the database stopped it for
 * running too long, which happens when the computer is busy. One late lookup
 * otherwise fails a whole reply. A stopped call saved nothing, so repeating it
 * is safe, and queued mutations keep their order because each waits for the
 * one before it. Actions, which can have effects of their own, aren't repeated.
 *
 * @returns The first answer that isn't such a stop, or the last one.
 */
async function fetchWhenFree(
  input: Parameters<typeof fetch>[0],
  init?: RequestInit
): Promise<Response> {
  const repeatable = /\/api\/(query|mutation)$/.test(String(input))
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(input, init)
    if (
      !repeatable ||
      attempt >= BUSY_DELAYS_MS.length ||
      response.status !== FUNCTION_FAILED_STATUS
    )
      return response
    const failure = (await response
      .clone()
      .json()
      .catch(() => null)) as { errorMessage?: string } | null
    if (!isDatabaseBusyError(new Error(failure?.errorMessage))) return response
    await new Promise((resolve) => setTimeout(resolve, BUSY_DELAYS_MS[attempt]))
  }
}

/**
 * Returns a Convex client for this machine's deployment, which waits out a
 * busy database.
 *
 * Prefers `BLITZ_CONVEX_URL`, the loopback address the launcher sets for
 * server code, then the public URLs used by older configurations
 * (`NEXT_PUBLIC_CONVEX_URL`, then `CONVEX_URL`).
 *
 * @param unavailable - Builds the error thrown when no URL is configured or
 *   the configured URL is rejected by the Convex client. Defaults to a plain
 *   "Blitz's database is not configured" error.
 * @returns A new HTTP client; it holds no connection, so creating one per
 *   request is cheap.
 * @throws The `unavailable` error when the deployment URL is missing or invalid.
 */
export function serverConvexClient(
  unavailable: ConvexUnavailableError = databaseNotConfigured
): ConvexHttpClient {
  const endpoint =
    process.env.BLITZ_CONVEX_URL ??
    process.env.NEXT_PUBLIC_CONVEX_URL ??
    process.env.CONVEX_URL
  if (!endpoint) throw unavailable()
  try {
    return new ConvexHttpClient(endpoint, { fetch: fetchWhenFree })
  } catch {
    // A malformed URL is a configuration problem, reported the same way as a
    // missing one so raw client errors never reach a response.
    throw unavailable()
  }
}
