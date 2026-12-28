/**
 * Says why a turn ended early in the terms the rest of the chat understands.
 * The provider does this for its own part of a turn; Blitz's own steps, such as
 * shrinking images or trying labs, use this, so a pause isn't saved as a failure.
 */

import { CardChatError } from "../card-chat.ts"

/**
 * Returns what a step should throw for an error it caught.
 *
 * @param error - The error caught.
 * @param signal - The turn's signal. Until it aborts, the error is returned unchanged.
 * @param message - What the turn was doing, for the logs.
 * @returns `timeout` when the turn ran out of time, or `aborted` when it was stopped.
 */
export function turnEndedError(error: unknown, signal: AbortSignal, message: string): unknown {
  if (!signal.aborted) return error
  const timedOut = signal.reason instanceof DOMException && signal.reason.name === "TimeoutError"
  return new CardChatError(timedOut ? "timeout" : "aborted", message, error)
}
