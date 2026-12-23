"use client"

/**
 * Lets the learner choose whether links to Blitz that open in this Mac
 * browser reopen in the desktop app (`components/desktop-handoff.tsx`).
 *
 * The section appears only in a Mac browser on the Mac whose Blitz app opens
 * links. The choice is saved per browser and address, like the accent colour.
 */

import { useEffect, useState } from "react"

import { SectionHeading } from "@/components/page-container"
import { SettingRow } from "@/components/settings/setting-row"
import { Switch } from "@/components/ui/switch"
import {
  desktopAppAnswersLinks,
  isMacBrowser,
  readLinkPreference,
  saveLinkPreference,
} from "@/lib/client/desktop-links"

/** Renders the Desktop app settings section, or nothing where it can't apply. */
export function DesktopLinkSettings() {
  const [available, setAvailable] = useState(false)
  const [openInApp, setOpenInApp] = useState(true)

  useEffect(() => {
    if (
      window.blitzDesktop ||
      !isMacBrowser(navigator.userAgent, navigator.maxTouchPoints)
    )
      return
    let active = true
    void desktopAppAnswersLinks().then((opensLinks) => {
      if (!active) return
      setOpenInApp(readLinkPreference() !== "browser")
      setAvailable(opensLinks)
    })
    return () => {
      active = false
    }
  }, [])

  if (!available) return null

  return (
    <section aria-labelledby="desktop-app-heading">
      <SectionHeading id="desktop-app-heading">Desktop app</SectionHeading>
      <SettingRow
        title="Open links in the app"
        detail="Links to Blitz open in the app, not the browser."
        htmlFor="open-links-in-app"
      >
        <Switch
          id="open-links-in-app"
          checked={openInApp}
          onCheckedChange={(checked) => {
            setOpenInApp(checked)
            saveLinkPreference(checked ? "app" : "browser")
          }}
        />
      </SettingRow>
    </section>
  )
}
