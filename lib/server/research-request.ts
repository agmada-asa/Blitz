/** Checks what the research proposal routes are sent, so all of them accept the same IDs. */

import { LearningApiError } from "./learning-api.ts"

/** Longest ID the research routes accept. */
const MAX_ID_LENGTH = 200

/**
 * Reads a required ID from a request, trimmed.
 * @throws LearningApiError (400) naming `label` when it is missing, blank or too long.
 */
export function requiredResearchId(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > MAX_ID_LENGTH)
    throw new LearningApiError(`${label} is invalid`, 400)
  return value.trim()
}
