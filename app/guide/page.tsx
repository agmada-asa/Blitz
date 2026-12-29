/**
 * Shows all of BLITZ.md, the learner-facing guide to how Blitz works, with the
 * app's own Markdown renderer. Reached from Settings, the walkthrough's last
 * step, and the desktop app's Help menu. Search opens it at one section, with
 * `?section=`.
 */

import type { Metadata } from "next"

import { PageContainer, PageTitle } from "@/components/page-container"
import { PageHeader } from "@/components/page-header"
import { GuideText } from "@/components/settings/guide-text"
import { OpenAt } from "@/components/settings/open-at"
import { guideBody, readBlitzGuide } from "@/lib/server/blitz-guide"

/** Titles the browser tab. */
export const metadata: Metadata = { title: "How Blitz works | Blitz" }

/** Reads the guide on each request, so an update to the file shows without a rebuild. */
export const dynamic = "force-dynamic"

/** Renders the guide, or a short notice when the file is missing from this install. */
export default async function GuidePage() {
  const guide = await readBlitzGuide()
  return (
    <>
      <PageHeader back={{ href: "/settings?tab=guide", label: "Settings" }} title="Guide" />
      <PageContainer width="narrow">
        <PageTitle>How Blitz works</PageTitle>
        <GuideText text={guide && guideBody(guide)} />
        <OpenAt kind="guide" />
      </PageContainer>
    </>
  )
}
