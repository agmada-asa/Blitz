/**
 * Turns a provider probe from `/api/providers` into what learners see: a short
 * status label, and whether Blitz has any agent it can teach with. Shared by
 * the AI tab in Settings and the walkthrough's agent step so both say the same.
 */

import type { ProviderAvailability } from "@/lib/server/providers/types"

/**
 * Response header of `GET /api/providers` saying where the answer came from:
 * `checked` just now, `cached`, or `stale` with a refresh running behind it.
 */
export const PROVIDER_CHECK_HEADER = "x-provider-check"

/** A provider's status in a couple of words, and how it should read. */
export type ProviderStatus = {
  label: "Connected" | "Sign in needed" | "Not installed" | "Update needed" | "Couldn’t check"
  /** `ready` is shown in green; everything else stays quiet. */
  tone: "ready" | "quiet"
  /** What to do about it, when the label alone doesn't say. */
  detail?: string
}

/** Returns the short status for one provider probe. */
export function providerStatus(
  provider: Pick<ProviderAvailability, "available" | "authenticated"> &
    Partial<Pick<ProviderAvailability, "reason" | "message" | "billing">>
): ProviderStatus {
  if (!provider.available) {
    if (provider.reason === "unsupported")
      return { label: "Update needed", tone: "quiet", detail: provider.message }
    if (provider.reason === "probe-failed")
      return { label: "Couldn’t check", tone: "quiet", detail: provider.message }
    return { label: "Not installed", tone: "quiet" }
  }
  if (provider.authenticated === true)
    return {
      label: "Connected",
      tone: "ready",
      ...(provider.billing === "api-key" ? { detail: "Uses an API key, billed per token." } : {}),
    }
  if (provider.authenticated === false) return { label: "Sign in needed", tone: "quiet" }
  return { label: "Couldn’t check", tone: "quiet", detail: provider.message }
}

/** Whether at least one provider is installed and signed in, so lessons and chat can run. */
export function hasConnectedProvider(
  providers: readonly Pick<ProviderAvailability, "available" | "authenticated">[]
): boolean {
  return providers.some(
    (provider) => provider.available && provider.authenticated === true
  )
}
