/**
 * Shows BLITZ.md, the learner-facing guide to how Blitz works, with the
 * app's own Markdown renderer. Reached from Settings, the walkthrough's last
 * step, and the desktop app's Help menu.
 */

import type { Metadata } from "next"

import { PageContainer } from "@/components/page-container"
import { Markdown } from "@/components/ui/markdown"
import { ShowWalkthroughButton } from "@/components/walkthrough"
import { readBlitzGuide } from "@/lib/server/blitz-guide"

/** Titles the browser tab. */
export const metadata: Metadata = { title: "How Blitz works | Blitz" }

/** Reads the guide on each request, so an update to the file shows without a rebuild. */
export const dynamic = "force-dynamic"

/** Renders the guide, or a short notice when the file is missing from this install. */
export default async function GuidePage() {
  const guide = await readBlitzGuide()
  // The page supplies its own heading, so the file's title line is dropped.
  const body = guide?.replace(/^# .*\n+/, "")

  return (
    <PageContainer>
      <div className="mb-8 flex max-w-2xl flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <h1 className="font-heading text-3xl font-medium tracking-tight sm:text-4xl">
          How Blitz works
        </h1>
        <ShowWalkthroughButton />
      </div>
      <article className="max-w-2xl">
        {body ? (
          <Markdown text={body} />
        ) : (
          <p className="text-sm text-muted-foreground">
            The guide could not be found in this copy of Blitz. Update Blitz from the
            Blitz menu and try again.
          </p>
        )}
      </article>
    </PageContainer>
  )
}
