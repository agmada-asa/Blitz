"use client"

/** Lets the learner get new features before the next version (Beta updates). */

import { useRouter } from "next/navigation"
import { useState } from "react"

import { SectionHeading } from "@/components/page-container"
import { SettingRow } from "@/components/settings/setting-row"
import { Switch } from "@/components/ui/switch"

/**
 * Renders the Updates section. The switch moves straight away and goes back if
 * the choice can't be saved; the line under it says what happens next.
 * @param initialBeta The saved choice.
 */
export function UpdateSettings({ initialBeta }: { initialBeta: boolean }) {
  const router = useRouter()
  const [beta, setBeta] = useState(initialBeta)
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState("")
  const [error, setError] = useState("")

  /** Saves the choice and explains its effect. */
  async function change(next: boolean) {
    setBeta(next)
    setSaving(true)
    setNote("")
    setError("")
    try {
      const response = await fetch("/api/updates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ beta: next }),
      })
      if (!response.ok) throw new Error()
      setNote(
        next
          ? "If there’s anything new, Blitz updates in the background and restarts for a few seconds."
          : "Blitz stays as it is now until the next version comes out."
      )
      // Coming back to Settings must show the new choice.
      router.refresh()
    } catch {
      setBeta(!next)
      setError("The setting couldn’t be saved. Try again.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <section aria-labelledby="updates-heading">
      <SectionHeading id="updates-heading">Updates</SectionHeading>
      <SettingRow
        title="Beta updates"
        detail="Get new features as soon as they’re added, before they’re fully tested."
        htmlFor="beta-updates"
      >
        <Switch
          id="beta-updates"
          checked={beta}
          disabled={saving}
          onCheckedChange={(next) => void change(next)}
        />
      </SettingRow>
      <p role="status" className="text-[15px] text-pretty text-muted-foreground">
        {note}
      </p>
      {error ? (
        <p role="alert" className="text-[15px] text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  )
}
