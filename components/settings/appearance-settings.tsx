"use client"

/** Lets the learner choose Blitz's theme and accent colour. */

import { useTheme } from "next-themes"
import { useSyncExternalStore } from "react"

import { ACCENT_OPTIONS, useAccent } from "@/components/accent-provider"
import { SectionHeading } from "@/components/page-container"
import { SettingList, SettingRow } from "@/components/settings/setting-row"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { cn } from "@/lib/utils"

/** Themes offered, named as `next-themes` stores them. */
const THEMES = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const

/** A theme the learner can choose. */
type ThemeValue = (typeof THEMES)[number]["value"]

/** Renders both choices. The saved theme is only known in the browser, so none is marked before then. */
export function AppearanceSettings() {
  const { accent, setAccent } = useAccent()
  const { theme, setTheme } = useTheme()
  const mounted = useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false
  )

  return (
    <section aria-labelledby="appearance-heading">
      <SectionHeading id="appearance-heading">Appearance</SectionHeading>
      <SettingList>
        <SettingRow title="Theme" stack>
          <SegmentedControl
            label="Theme"
            options={THEMES}
            value={(mounted ? theme : "") as ThemeValue}
            onChange={setTheme}
          />
        </SettingRow>
        <SettingRow title="Accent colour" stack>
          <div role="group" aria-label="Accent colour" className="flex gap-3.5 py-1 sm:gap-3">
            {ACCENT_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-label={option.label}
                aria-pressed={accent === option.id}
                title={option.label}
                onClick={() => setAccent(option.id)}
                className={cn(
                  "relative size-7.5 cursor-pointer rounded-full outline-none after:absolute after:-inset-1.5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-3 focus-visible:ring-offset-background",
                  accent === option.id && "ring-2 ring-(--swatch) ring-offset-3 ring-offset-background"
                )}
                style={{ backgroundColor: option.swatch, "--swatch": option.swatch } as React.CSSProperties}
              />
            ))}
          </div>
        </SettingRow>
      </SettingList>
    </section>
  )
}
