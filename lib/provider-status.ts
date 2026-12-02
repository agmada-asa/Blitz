/**
 * Turns a provider probe from `/api/providers` into what learners see: a short
 * status label, and whether Blitz has any agent it can teach with. Shared by
 * Settings › AI settings and the walkthrough's agent step so both say the same.
 */

import type { ProviderAvailability } from "@/lib/server/providers/types"

/** A provider's status as a badge: its label and the badge style that carries its tone. */
export type ProviderStatusBadge = {
  label: "Connected" | "Needs sign in" | "Not installed" | "Check required"
  variant: "default" | "secondary" | "destructive" | "outline"
}

/** Returns the short status label and badge style for one provider probe. */
export function connectionBadge(
  provider: Pick<ProviderAvailability, "available" | "authenticated">
): ProviderStatusBadge {
  if (!provider.available) return { label: "Not installed", variant: "outline" }
  if (provider.authenticated === true)
    return { label: "Connected", variant: "secondary" }
  if (provider.authenticated === false)
    return { label: "Needs sign in", variant: "destructive" }
  return { label: "Check required", variant: "outline" }
}

/** Whether at least one provider is installed and signed in, so lessons and chat can run. */
export function hasConnectedProvider(
  providers: readonly Pick<ProviderAvailability, "available" | "authenticated">[]
): boolean {
  return providers.some(
    (provider) => provider.available && provider.authenticated === true
  )
}
