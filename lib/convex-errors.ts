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

/**
 * Whether the database stopped a call for running past its one second limit.
 * Blitz's own calls take milliseconds, so this means the computer was busy. A
 * stopped call saved nothing, so the same one can safely be made again.
 */
export function isDatabaseBusyError(error: unknown): boolean {
  return error instanceof Error && error.message.includes("Function execution timed out")
}
