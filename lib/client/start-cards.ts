/** Asks the server to write a unit's cards, for the unit's Cards tab and the project's. */

/**
 * Starts writing cards for a unit. They are written in the background, so this
 * returns as soon as the run has begun.
 * @returns A learner-facing error, or null once the run has started.
 */
export async function startCards(unitId: string): Promise<string | null> {
  try {
    const response = await fetch("/api/refresh/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ unitId }),
    })
    if (response.ok) return null
    const body = (await response.json().catch(() => null)) as { error?: string } | null
    return body?.error ?? "The cards could not be started. Try again."
  } catch {
    return "Blitz could not be reached. Check it is running, then try again."
  }
}
