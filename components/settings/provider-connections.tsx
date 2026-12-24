"use client"

/** Lets people inspect, connect, refresh, and disconnect every local AI provider. */

import { useCallback, useEffect, useRef, useState } from "react"

import { PageList, SectionHeading } from "@/components/page-container"
import { SETTING_SELECT } from "@/components/settings/setting-row"
import { SpendingLimitSettings } from "@/components/settings/spending-limit-settings"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { RefreshIcon } from "@/components/ui/icon"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { AI_PROVIDER_OPTIONS, type AiProviderId } from "@/lib/ai-model-settings"
import { fetchProviders, readProviders } from "@/lib/client/read-providers"
import { providerStatus } from "@/lib/provider-status"
import type { ProviderAvailability } from "@/lib/server/providers/types"
import { cn } from "@/lib/utils"

/** The latest result of checking, connecting or disconnecting. */
type ConnectionFeedback = { tone: "error" | "success"; message: string } | null

/** Shown when the check itself fails without saying why. */
const CHECK_FAILED = "Your agents couldn't be checked. Try again."

/** Whether an installed agent reads as signed out, which a sign-in elsewhere may have changed. */
function hasSignedOutAgent(providers: ProviderAvailability[]): boolean {
  return providers.some(
    (provider) => provider.available && provider.authenticated !== true
  )
}

/** Renders the AI agents section: one row per provider, with its status and account action. */
export function ProviderConnections() {
  const [providers, setProviders] = useState<ProviderAvailability[] | null>(null)
  const [isRefreshing, setIsRefreshing] = useState(true)
  const [busyProvider, setBusyProvider] = useState<AiProviderId | null>(null)
  const [feedback, setFeedback] = useState<ConnectionFeedback>(null)
  const [disconnecting, setDisconnecting] = useState<ProviderAvailability | null>(null)
  const [selectedMethods, setSelectedMethods] = useState<Partial<Record<AiProviderId, string>>>({})
  const [selectedAccount, setSelectedAccount] = useState("")

  /** Shows a fresh probe, choosing each provider's first sign-in method unless one was picked. */
  const showProviders = useCallback((next: ProviderAvailability[]): void => {
    setProviders(next)
    setSelectedMethods((current) => {
      const updated = { ...current }
      for (const provider of next)
        if (!updated[provider.providerId] && provider.authMethods?.[0])
          updated[provider.providerId] = provider.authMethods[0].id
      return updated
    })
  }, [])

  // The newest read; starting another cancels it, so an older answer can't replace a newer one.
  const latestRead = useRef<AbortController | null>(null)

  /** Checks every provider again. */
  const refresh = useCallback(async (): Promise<void> => {
    latestRead.current?.abort()
    const controller = new AbortController()
    latestRead.current = controller
    setIsRefreshing(true)
    try {
      showProviders((await fetchProviders("fresh", controller.signal)).providers)
      setFeedback(null)
    } catch {
      if (!controller.signal.aborted) setFeedback({ tone: "error", message: CHECK_FAILED })
    } finally {
      if (!controller.signal.aborted) setIsRefreshing(false)
    }
  }, [showProviders])

  useEffect(() => {
    const controller = new AbortController()
    latestRead.current = controller
    readProviders(showProviders, { signal: controller.signal, recheck: hasSignedOutAgent })
      .catch(() => {
        if (!controller.signal.aborted) setFeedback({ tone: "error", message: CHECK_FAILED })
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsRefreshing(false)
      })
    return () => controller.abort()
  }, [showProviders])

  /** Sends a connect or disconnect request, then reads the provider state again. */
  const changeConnection = async (
    provider: ProviderAvailability,
    action: "connect" | "disconnect"
  ): Promise<void> => {
    setBusyProvider(provider.providerId)
    setFeedback(null)
    try {
      const response = await fetch("/api/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          providerId: provider.providerId,
          action,
          ...(action === "connect"
            ? { methodId: selectedMethods[provider.providerId] }
            : {}),
          ...(action === "disconnect" && selectedAccount
            ? { account: selectedAccount }
            : {}),
        }),
      })
      const result = (await response.json()) as { error?: string }
      if (!response.ok)
        throw new Error(result.error ?? "The agent couldn't complete the request.")
      setDisconnecting(null)
      setSelectedAccount("")
      await refresh()
      setFeedback({
        tone: "success",
        message:
          action === "connect"
            ? "Finish signing in, then check again."
            : "Disconnected.",
      })
    } catch (error) {
      setFeedback({
        tone: "error",
        message: error instanceof Error ? error.message : "The agent couldn't complete the request.",
      })
    } finally {
      setBusyProvider(null)
    }
  }

  return (
    <section aria-labelledby="ai-agents-heading">
      <SectionHeading
        id="ai-agents-heading"
        first
        actions={
          <Button
            type="button"
            variant="ghost"
            size="pill-sm"
            disabled={isRefreshing || busyProvider !== null}
            onClick={() => void refresh()}
            className="-mr-3"
          >
            <RefreshIcon className={cn(isRefreshing && "animate-spin motion-reduce:animate-none")} />
            {isRefreshing ? "Checking" : "Check again"}
          </Button>
        }
      >
        AI agents
      </SectionHeading>
      <PageList aria-busy={providers === null && isRefreshing}>
        {AI_PROVIDER_OPTIONS.map((option) => {
          const provider = providers?.find((item) => item.providerId === option.id)
          // Before the first check every provider has a placeholder; one the check leaves out is not offered.
          if (providers && !provider) return null
          const status = provider ? providerStatus(provider) : null
          const methods = provider?.authMethods ?? []
          const busy = busyProvider === option.id
          const canConnect = provider?.available === true && provider.authenticated !== true
          return (
            <li key={option.id}>
              <div className="flex min-h-17 flex-wrap items-center gap-x-3.5 gap-y-3 py-2.5">
                <div className="min-w-0 flex-1 basis-40">
                  <p className="text-base font-medium md:text-[17px]">{option.label}</p>
                  {status ? (
                    <p className="mt-0.5 text-[15px] leading-snug text-muted-foreground">
                      <span className={cn(status.tone === "ready" && "text-success")}>{status.label}</span>
                      {status.detail ? <span className="block">{status.detail}</span> : null}
                    </p>
                  ) : isRefreshing ? (
                    <Skeleton className="mt-1.5 h-4 w-28" />
                  ) : (
                    <p className="mt-0.5 text-[15px] text-muted-foreground">Couldn’t check</p>
                  )}
                </div>
                {provider && canConnect && methods.length > 1 ? (
                  <Select
                    value={selectedMethods[option.id]}
                    disabled={busy}
                    onValueChange={(value) =>
                      setSelectedMethods((current) => ({ ...current, [option.id]: value }))
                    }
                  >
                    <SelectTrigger
                      className={cn(SETTING_SELECT, "w-52 max-w-full")}
                      aria-label={`${option.label} sign-in method`}
                    >
                      <SelectValue placeholder="Choose how to sign in" />
                    </SelectTrigger>
                    <SelectContent>
                      {methods.map((method) => (
                        <SelectItem key={method.id} value={method.id}>
                          {method.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : null}
                {provider && canConnect ? (
                  <Button
                    type="button"
                    variant="brand"
                    size="pill-sm"
                    aria-label={`Connect ${option.label}`}
                    disabled={busy || methods.length === 0}
                    onClick={() => void changeConnection(provider, "connect")}
                  >
                    {busy ? "Connecting" : "Connect"}
                  </Button>
                ) : null}
                {provider?.available && provider.authenticated === true && provider.canDisconnect ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="pill-sm"
                    aria-label={`Disconnect ${option.label}`}
                    disabled={busy}
                    onClick={() => {
                      setSelectedAccount(provider.accounts?.[0] ?? "")
                      setDisconnecting(provider)
                    }}
                  >
                    Disconnect
                  </Button>
                ) : null}
              </div>
              {/* Only a per-token Claude Code sign-in can be capped. */}
              {provider?.providerId === "claude-code" &&
              provider.authenticated === true &&
              provider.billing === "api-key" ? (
                <SpendingLimitSettings />
              ) : null}
            </li>
          )
        })}
      </PageList>
      <p
        aria-live="polite"
        className={cn(
          "text-[15px]",
          feedback && "mt-3",
          feedback?.tone === "error" ? "text-destructive" : "text-muted-foreground"
        )}
      >
        {feedback?.message}
      </p>

      <Dialog
        open={disconnecting !== null}
        onOpenChange={(open) => !open && setDisconnecting(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Disconnect{" "}
              {
                AI_PROVIDER_OPTIONS.find(
                  (item) => item.id === disconnecting?.providerId
                )?.label
              }
              ?
            </DialogTitle>
            <DialogDescription>
              This signs it out on this computer. Blitz can’t use it until you
              connect it again.
            </DialogDescription>
          </DialogHeader>
          {disconnecting?.providerId === "opencode" &&
          (disconnecting.accounts?.length ?? 0) > 1 ? (
            <Select value={selectedAccount} onValueChange={setSelectedAccount}>
              <SelectTrigger className={SETTING_SELECT} aria-label="OpenCode account to disconnect">
                <SelectValue placeholder="Choose an account" />
              </SelectTrigger>
              <SelectContent>
                {disconnecting.accounts?.map((account) => (
                  <SelectItem key={account} value={account}>
                    {account}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="secondary">
                Cancel
              </Button>
            </DialogClose>
            <Button
              type="button"
              variant="destructive"
              disabled={!disconnecting || busyProvider !== null}
              onClick={() =>
                disconnecting &&
                void changeConnection(disconnecting, "disconnect")
              }
            >
              Disconnect
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
