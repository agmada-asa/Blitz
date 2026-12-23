/**
 * Decides when a chat can move to another provider (its own is at a usage limit,
 * or no longer has its model) and which ones, and names them for the chat. Shared by the chat screens and the chat
 * route; it has no server-only imports.
 */

import { AI_PROVIDER_OPTIONS, isAiProviderId, type AiProviderId } from "./ai-model-settings.ts"

/** Why a reply stopped, when another provider may be able to finish it. */
export type HandoffReason = "usage-limit" | "model-unavailable"

/** Whether a chat that failed for this reason can carry on with another provider. */
export function isHandoffReason(reason: string | null | undefined): reason is HandoffReason {
  return reason === "usage-limit" || reason === "model-unavailable"
}

/** The part of a provider check (`GET /api/providers`) a handoff offer needs. */
export interface HandoffAvailability {
  /** Provider the check is about. */
  readonly providerId: string
  /** Whether the runtime is installed and starts. */
  readonly available: boolean
  /** Whether it is signed in; null when the check could not tell. */
  readonly authenticated: boolean | null
}

/** Returns a provider's display name, or its ID when it is unknown. */
export function providerLabel(providerId: string): string {
  return (
    AI_PROVIDER_OPTIONS.find((option) => option.id === providerId)?.label ??
    providerId
  )
}

/**
 * Lists the providers a chat can continue on, in settings order: each one
 * other than the chat's own that is installed and signed in. A provider whose
 * sign-in the check could not confirm is left out rather than offered.
 *
 * @param currentProviderId - Provider that hit its limit.
 * @param providers - Results of the provider checks.
 */
export function handoffCandidates(
  currentProviderId: string,
  providers: readonly HandoffAvailability[]
): AiProviderId[] {
  return AI_PROVIDER_OPTIONS.map((option) => option.id).filter((id) => {
    if (id === currentProviderId) return false
    const check = providers.find((provider) => provider.providerId === id)
    return Boolean(
      check && isAiProviderId(check.providerId) && check.available && check.authenticated === true
    )
  })
}

/**
 * Orders the providers a lesson update falls back to when the lesson's own
 * provider stops at a usage limit. An update is a one-off turn that carries no
 * conversation, so any signed-in provider can do it: the reply provider set in
 * Settings goes first, then the rest in settings order.
 *
 * @param currentProviderId - Provider that hit its limit, left out.
 * @param configuredProviderId - Reply provider chosen in Settings.
 * @param providers - Results of the provider checks.
 * @returns Providers to try in turn; empty when none other is signed in.
 */
export function updateFallbackProviders(
  currentProviderId: string,
  configuredProviderId: string,
  providers: readonly HandoffAvailability[]
): AiProviderId[] {
  const candidates = handoffCandidates(currentProviderId, providers)
  return [
    ...candidates.filter((id) => id === configuredProviderId),
    ...candidates.filter((id) => id !== configuredProviderId),
  ]
}
