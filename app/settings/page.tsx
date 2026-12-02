/** Presents application-wide appearance and AI settings for Blitz, and the way back to its walkthrough and guide. */

import Link from "next/link"

import { PageContainer } from "@/components/page-container"
import { Button } from "@/components/ui/button"
import { ShowWalkthroughButton } from "@/components/walkthrough"
import { AppearanceSettings } from "@/components/settings/appearance-settings"
import { DesktopLinkSettings } from "@/components/settings/desktop-link-settings"
import { KokoroVoiceSettings } from "@/components/settings/kokoro-voice-settings"
import { ModelSettingsForm } from "@/components/settings/model-settings-form"
import { ProviderConnections } from "@/components/settings/provider-connections"
import { StudyGoalSettings } from "@/components/settings/study-goal-settings"

/** Renders the settings route and groups appearance choices above AI settings. */
export default function SettingsPage() {
  return (
    <PageContainer>
      <div className="mb-8 max-w-2xl">
        <h1 className="font-heading text-3xl font-medium tracking-tight sm:text-4xl">
          Settings
        </h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Customize how Blitz looks, sounds, and helps you study.
        </p>
      </div>
      <div className="space-y-10">
        <section aria-labelledby="study-heading" className="space-y-4">
          <div>
            <h2
              id="study-heading"
              className="font-heading text-xl font-medium tracking-tight"
            >
              Daily goal
            </h2>
            <p className="mt-1 text-sm leading-5 text-muted-foreground">
              Reaching your goal keeps your streak going. Correct answers earn
              10 XP, wrong answers 4, and each taught section 25.
            </p>
          </div>
          <StudyGoalSettings />
        </section>
        <section aria-labelledby="appearance-heading" className="space-y-4">
          <div>
            <h2
              id="appearance-heading"
              className="font-heading text-xl font-medium tracking-tight"
            >
              Appearance
            </h2>
            <p className="mt-1 text-sm leading-5 text-muted-foreground">
              Choose the theme and accent colour for Blitz.
            </p>
          </div>
          <AppearanceSettings />
        </section>
        <DesktopLinkSettings />
        <section aria-labelledby="audio-settings-heading" className="space-y-4">
          <div>
            <h2
              id="audio-settings-heading"
              className="font-heading text-xl font-medium tracking-tight"
            >
              Audio
            </h2>
            <p className="mt-1 text-sm leading-5 text-muted-foreground">
              Choose the voices for narrated study material and podcasts.
            </p>
          </div>
          <KokoroVoiceSettings />
        </section>
        <section aria-labelledby="ai-settings-heading" className="space-y-4">
          <div>
            <h2
              id="ai-settings-heading"
              className="font-heading text-xl font-medium tracking-tight"
            >
              AI settings
            </h2>
            <p className="mt-1 text-sm leading-5 text-muted-foreground">
              Choose the models and reasoning levels Blitz uses for research,
              teaching and chat, and practice questions.
            </p>
          </div>
          <ProviderConnections />
          <ModelSettingsForm />
        </section>
        <section aria-labelledby="guide-heading" className="space-y-4">
          <div>
            <h2
              id="guide-heading"
              className="font-heading text-xl font-medium tracking-tight"
            >
              How Blitz works
            </h2>
            <p className="mt-1 text-sm leading-5 text-muted-foreground">
              Take the short tour again, or read the full guide. You can also ask
              in Chat.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <ShowWalkthroughButton />
            <Button variant="ghost" asChild>
              <Link href="/guide">Read the guide</Link>
            </Button>
          </div>
        </section>
      </div>
    </PageContainer>
  )
}
