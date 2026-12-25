/**
 * Recognises Convex failures the app can recover from by itself. Dependency-free,
 * so pages, server code and tests can share it.
 */

/**
 * Whether a call failed because the database doesn't have the function yet.
 * After an update the database answers a moment before it has been given the new
 * version's functions, so the same call works shortly after.
 */
export function isMissingFunctionError(error: unknown): boolean {
  return error instanceof Error && error.message.includes("Could not find public function")
}
