/**
 * Settings, in four tabs: General, Audio, AI and Guide. The open tab is in the
 * address (`/settings?tab=ai`), so a link or a reload lands on it. Search opens
 * one setting with `&setting=`.
 */

import type { Metadata } from "next"

import { PageContainer } from "@/components/page-container"
import { HeaderTabs, PageHeader } from "@/components/page-header"
import { AppearanceSettings } from "@/components/settings/appearance-settings"
import { DesktopLinkSettings } from "@/components/settings/desktop-link-settings"
import { GuideSummary } from "@/components/settings/guide-summary"
import { VoiceSettings } from "@/components/settings/voice-settings"
import { ModelSettingsForm } from "@/components/settings/model-settings-form"
import { OpenAt } from "@/components/settings/open-at"
import { ProviderConnections } from "@/components/settings/provider-connections"
import { StudyGoalSettings } from "@/components/settings/study-goal-settings"
import { UpdateSettings } from "@/components/settings/update-settings"
import { canSpeak, canSpeakLifelike } from "@/lib/server/speech-support"
import { readBetaUpdates } from "@/lib/server/update-settings"
import { readUpdateStatus } from "@/lib/server/update-status"

/** The tabs in order. General has no query, so `/settings` opens it. */
const TABS = [
  { value: "general", label: "General", href: "/settings" },
  { value: "audio", label: "Audio", href: "/settings?tab=audio" },
  { value: "ai", label: "AI", href: "/settings?tab=ai" },
  { value: "guide", label: "Guide", href: "/settings?tab=guide" },
] as const

/** Titles the browser tab. */
export const metadata: Metadata = { title: "Settings | Blitz" }

/**
 * Reads the page afresh on each visit, unlike the pages `staleTimes` in
 * `next.config.ts` keeps: the Beta updates choice comes from the server, and
 * may have been changed on another device.
 */
export const unstable_dynamicStaleTime = 0

/** Renders the header's tabs and the open tab's sections; an unknown tab opens General. */
export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>
}) {
  const { tab } = await searchParams
  // Its voices are only of use where they can speak.
  const tabs = TABS.filter((item) => item.value !== "audio" || canSpeak)
  const current = tabs.find((item) => item.value === tab)?.value ?? "general"
  const [updates, beta] =
    current === "general" ? await Promise.all([readUpdateStatus(), readBetaUpdates()]) : []

  return (
    <>
      <PageHeader
        title="Settings"
        titleAsHeading
        center={<HeaderTabs label="Settings" tabs={tabs} current={current} />}
      />
      <PageContainer key={current} step={tabs.findIndex((item) => item.value === current)} width="narrow">
        {current === "general" ? (
          <>
            <StudyGoalSettings />
            <AppearanceSettings />
            <DesktopLinkSettings />
            {updates || beta !== undefined ? <UpdateSettings status={updates} beta={beta} /> : null}
          </>
        ) : current === "audio" ? (
          <VoiceSettings lifelike={canSpeakLifelike} />
        ) : current === "ai" ? (
          <>
            <ProviderConnections />
            <ModelSettingsForm />
          </>
        ) : (
          <GuideSummary />
        )}
        <OpenAt kind="setting" />
      </PageContainer>
    </>
  )
}
