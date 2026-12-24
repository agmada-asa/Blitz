/**
 * Reads `GET /api/providers` for the screens that show which agents are set up.
 * The server answers from its last check when it can, so a screen paints at
 * once and, where that answer may be out of date, reads again.
 */

import { PROVIDER_CHECK_HEADER } from "../provider-status.ts"
import type { ProviderAvailability } from "../server/providers/types.ts"

/**
 * Makes one request for every provider's setup state.
 *
 * @param mode - Empty for the server's last answer, `current` to wait for a
 *   recent one, or `fresh` to check again now.
 * @param signal - Cancels the request.
 * @returns The providers, and the server's note of where the answer came from.
 * @throws When the request fails or the server reports an error.
 */
export async function fetchProviders(
  mode: "" | "current" | "fresh" = "",
  signal?: AbortSignal
): Promise<{ providers: ProviderAvailability[]; source: string | null }> {
  const response = await fetch(
    mode ? `/api/providers?${mode}=1` : "/api/providers",
    { cache: "no-store", signal }
  )
  if (!response.ok) throw new Error("Provider check failed")
  return {
    providers: (await response.json()) as ProviderAvailability[],
    source: response.headers.get(PROVIDER_CHECK_HEADER),
  }
}

/**
 * Shows the server's last answer, then a newer one when the first may be wrong:
 * a new check where `recheck` says so (a sign-in may have just happened), or
 * the refresh already running behind an old answer.
 *
 * @param show - Called with the first answer, and again with a newer one.
 * @param options - `signal` cancels both reads. `recheck` names answers that
 *   must be confirmed; it is skipped when the server has just checked.
 * @throws Only when the first read fails; a failed second read keeps the first.
 */
export async function readProviders(
  show: (providers: ProviderAvailability[]) => void,
  options: {
    signal?: AbortSignal
    recheck?: (providers: ProviderAvailability[]) => boolean
  } = {}
): Promise<void> {
  const { signal, recheck } = options
  const first = await fetchProviders("", signal)
  show(first.providers)
  const again =
    first.source !== "checked" && recheck?.(first.providers)
      ? "fresh"
      : first.source === "stale"
        ? "current"
        : null
  if (!again) return
  try {
    const next = await fetchProviders(again, signal)
    show(next.providers)
  } catch {
    // The first answer stays on screen.
  }
}
