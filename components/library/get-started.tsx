"use client"

/** What the Library shows before there is a project: the three steps to a first lesson. */

import Link from "next/link"
import { useEffect, useState, type ReactNode } from "react"

import { PageLead, PageTitle } from "@/components/page-container"
import { PathMarker, type PathState } from "@/components/progress/progress-path"
import { Button } from "@/components/ui/button"
import { AI_PROVIDER_OPTIONS } from "@/lib/ai-model-settings"
import { openImport } from "@/lib/client/share"
import { hasConnectedProvider } from "@/lib/provider-status"
import type { ProviderAvailability } from "@/lib/server/providers/types"

/** Where agents are connected. */
const AI_SETTINGS = "/settings?tab=ai"

/**
 * Checks once which agents are signed in.
 * @returns The connected agents' names, or null while checking or when the check failed.
 */
function useConnectedAgents(): string[] | null {
  const [names, setNames] = useState<string[] | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    fetch("/api/providers", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return
        const providers = (await response.json()) as ProviderAvailability[]
        setNames(
          AI_PROVIDER_OPTIONS.filter((option) =>
            hasConnectedProvider(providers.filter((provider) => provider.providerId === option.id))
          ).map((option) => option.label)
        )
      })
      // The step still links to Settings, which says what went wrong.
      .catch(() => {})
    return () => controller.abort()
  }, [])
  return names
}

/**
 * Renders the steps, with the one to do next marked.
 * @param onCreateProject Opens the new project dialog.
 */
export function GetStarted({ onCreateProject }: { onCreateProject: () => void }) {
  const agents = useConnectedAgents()
  const connected = Boolean(agents?.length)

  return (
    <>
      <PageTitle>Get started</PageTitle>
      <PageLead>Blitz teaches you your own course material, then tests you on it.</PageLead>
      <ol className="mt-7 divide-y divide-border md:mt-9">
        <Step
          number={1}
          state={connected ? "done" : "current"}
          title="Connect an AI agent"
          detail={
            agents?.length
              ? agents.length === 1
                ? `${agents[0]} is connected.`
                : `${agents.slice(0, -1).join(", ")} and ${agents.at(-1)} are connected.`
              : "Blitz teaches with one you already use, so there’s no API key."
          }
          action={
            <Button asChild variant={connected ? "secondary" : "brand"} size="pill-sm">
              <Link href={AI_SETTINGS}>{connected ? "Change" : "Connect"}</Link>
            </Button>
          }
        />
        <Step
          number={2}
          state={connected ? "current" : "ahead"}
          title="Create a project"
          detail="One for each course or module."
          action={
            <Button type="button" variant={connected ? "brand" : "secondary"} size="pill-sm" onClick={onCreateProject}>
              Create project
            </Button>
          }
        />
        <Step
          number={3}
          state="ahead"
          title="Add material"
          detail="Slides, transcripts and notes for a week or a topic."
        />
      </ol>
      <div className="mt-6 -ml-5 flex flex-wrap">
        <Button asChild variant="ghost" size="pill">
          <Link href="/settings?tab=guide">How Blitz works</Link>
        </Button>
        {/* Someone sent a file may have no course of their own yet. */}
        <Button type="button" variant="ghost" size="pill" onClick={openImport}>
          Import a .blitz file
        </Button>
      </div>
    </>
  )
}

/** One numbered step with its action, which drops under the text on a phone. */
function Step({
  number,
  state,
  title,
  detail,
  action,
}: {
  number: number
  state: PathState
  title: string
  detail: string
  action?: ReactNode
}) {
  return (
    <li className="flex gap-4 py-5">
      <PathMarker state={state} number={number} size="md" className="mt-1" />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-x-5 gap-y-3 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1">
          <p className="text-[17px] font-semibold md:text-lg">
            {title}
            {state === "done" ? <span className="sr-only">, done</span> : null}
          </p>
          <p className="mt-0.5 text-base leading-snug text-pretty text-muted-foreground">{detail}</p>
        </div>
        {action}
      </div>
    </li>
  )
}
