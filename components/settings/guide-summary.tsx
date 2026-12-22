/**
 * The Guide tab in Settings: the short first part of `BLITZ.md`, with ways to
 * the walkthrough and the full guide at `/guide`.
 */

import Link from "next/link"

import { PageTitle } from "@/components/page-container"
import { Button } from "@/components/ui/button"
import { GuideText } from "@/components/settings/guide-text"
import { ShowWalkthroughButton } from "@/components/walkthrough"
import { guideSummary, readBlitzGuide } from "@/lib/server/blitz-guide"

/** Reads the guide on each request and renders its summary. */
export async function GuideSummary() {
  const guide = await readBlitzGuide()
  return (
    <>
      <PageTitle>How Blitz works</PageTitle>
      <div className="mt-5 flex flex-wrap gap-2">
        <ShowWalkthroughButton />
        {guide ? (
          <Button asChild variant="ghost" size="pill">
            <Link href="/guide">Full guide</Link>
          </Button>
        ) : null}
      </div>
      <GuideText text={guide && guideSummary(guide)} />
    </>
  )
}
