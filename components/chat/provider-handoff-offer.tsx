"use client"

/**
 * Offers to carry a chat on with another signed-in provider when its own
 * provider stops at a usage limit or no longer offers the chat's model,
 * instead of sending the learner to Settings. Shared by ordinary chats and Teach.
 *
 * Choosing a provider moves the chat onto it (`workspaceChats.handOff`), then
 * asks the screen to continue the stopped reply, which the chat route seeds
 * with the conversation so far.
 */

import { useEffect, useState } from "react"
import Link from "next/link"
import { useMutation } from "convex/react"

import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { Button } from "@/components/ui/button"
import {
  handoffCandidates,
  providerLabel,
  type HandoffAvailability,
  type HandoffReason,
} from "@/lib/provider-handoff"
import type { AiProviderId } from "@/lib/ai-model-settings"

/** What the offer knows about the other providers while it checks them. */
type Candidates =
  | { readonly state: "checking" }
  | { readonly state: "ready"; readonly providers: readonly AiProviderId[] }
  | { readonly state: "failed" }

/**
 * Reads which other providers are installed and signed in.
 *
 * @param currentProviderId - The chat's own provider, left out.
 * @returns The check's progress and, once done, the providers to offer.
 */
function useHandoffCandidates(currentProviderId: string): Candidates {
  const [candidates, setCandidates] = useState<Candidates>({
    state: "checking",
  })
  useEffect(() => {
    const controller = new AbortController()
    fetch("/api/providers", { cache: "no-store", signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error("Provider check failed")
        return response.json() as Promise<HandoffAvailability[]>
      })
      .then((providers) =>
        setCandidates({
          state: "ready",
          providers: handoffCandidates(currentProviderId, providers),
        })
      )
      .catch(() => {
        if (!controller.signal.aborted) setCandidates({ state: "failed" })
      })
    return () => controller.abort()
  }, [currentProviderId])
  return candidates
}

/**
 * The card under a stopped reply. After a usage limit it can be put away to
 * wait for the reset. When the model is gone there is nothing to wait for, so
 * it stays, and also offers the chat's own provider on its default model.
 *
 * @param chatId - Chat whose provider stopped.
 * @param messageId - The stopped reply, which the new provider continues.
 * @param providerId - The chat's own provider.
 * @param reason - Why the reply stopped.
 * @param problem - What the reply said when it stopped, the card's title when the model is gone.
 * @param disabled - True while another action runs on the chat.
 * @param onContinue - Continues the stopped reply once the chat has moved.
 */
export function ProviderHandoffOffer({
  chatId,
  messageId,
  providerId,
  reason,
  problem,
  disabled = false,
  onContinue,
}: {
  chatId: Id<"workspaceChats">
  messageId: Id<"workspaceChatMessages">
  providerId: string
  reason: HandoffReason
  problem?: string | null
  disabled?: boolean
  onContinue: () => Promise<void> | void
}) {
  const candidates = useHandoffCandidates(providerId)
  const handOff = useMutation(api.workspaceChats.handOff)
  const [pending, setPending] = useState<string>()
  const [dismissed, setDismissed] = useState(false)
  const [error, setError] = useState("")
  const current = providerLabel(providerId)

  /** Moves the chat to one provider and continues the stopped reply there. */
  const continueWith = async (next: string): Promise<void> => {
    setPending(next)
    setError("")
    try {
      await handOff({ chatId, messageId, providerId: next })
      await onContinue()
    } catch {
      setError(
        next === providerId
          ? "The model could not be changed. Try again."
          : `This chat could not move to ${providerLabel(next)}. Try again.`
      )
    } finally {
      setPending(undefined)
    }
  }

  if (dismissed) return null
  const providers = candidates.state === "ready" ? candidates.providers : []
  const first = providers[0]
  const modelGone = reason === "model-unavailable"

  /** Says what choosing a provider does, or what to do when there is none to choose. */
  function explanation(): string {
    if (candidates.state === "checking") return "Checking which other providers are signed in…"
    if (modelGone)
      return first
        ? "Choose what carries on from here. Another provider gets the conversation so far."
        : `No other provider is signed in. Carry on with ${current}'s default model, or connect another one in Settings.`
    return first
      ? `${providerLabel(first)} can pick this chat up where it stopped. It gets the conversation so far, including what ${current} read from your sources.`
      : `No other provider is signed in. Wait for the reset, or connect one in Settings.`
  }

  return (
    <section
      aria-labelledby={`handoff-${messageId}`}
      // Solid, as it floats over the text in a lesson.
      className="mt-3 rounded-2xl border border-border bg-popover p-4 text-popover-foreground shadow-lg"
    >
      <h3 id={`handoff-${messageId}`} className="font-medium">
        {modelGone
          ? problem || `This model isn't available on your ${current} account.`
          : `${current} has hit its usage limit`}
      </h3>
      <p className="mt-1 text-[15px] text-muted-foreground" role="status">
        {explanation()}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {providers.map((next, index) => (
          <Button
            key={next}
            type="button"
            size="pill-sm"
            variant={index === 0 ? "brand" : "secondary"}
            disabled={disabled || pending !== undefined}
            onClick={() => void continueWith(next)}
          >
            {pending === next ? "Moving…" : `Continue with ${providerLabel(next)}`}
          </Button>
        ))}
        {modelGone ? (
          <Button
            type="button"
            size="pill-sm"
            variant="secondary"
            disabled={disabled || pending !== undefined}
            onClick={() => void continueWith(providerId)}
          >
            {pending === providerId ? "Changing…" : `Stay on ${current}, default model`}
          </Button>
        ) : null}
        {!modelGone && candidates.state !== "checking" && !first ? (
          <Button asChild type="button" size="pill-sm" variant="secondary">
            <Link href="/settings?tab=ai">Open Settings</Link>
          </Button>
        ) : null}
        {modelGone ? null : (
          <Button
            type="button"
            size="pill-sm"
            variant="ghost"
            disabled={pending !== undefined}
            onClick={() => setDismissed(true)}
          >
            Wait for the reset
          </Button>
        )}
      </div>
      {modelGone ? (
        <p className="mt-3 text-sm text-muted-foreground">
          This changes it here only. New chats and lessons use the model in{" "}
          <Link href="/settings?tab=ai" className="underline underline-offset-4 hover:text-foreground">
            Settings
          </Link>
          .
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  )
}

/**
 * The line above a reply another provider took over, naming that provider.
 *
 * @param providerId - Provider that continued the reply.
 */
export function ContinuedWithNote({ providerId }: { providerId: string }) {
  return (
    <p className="mb-2 text-xs text-muted-foreground">
      Continued with {providerLabel(providerId)}
    </p>
  )
}
