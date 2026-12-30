"use client"

/**
 * Takes a link to the place it names on Settings or in the guide, and lights it
 * up for a moment: `/settings?setting=theme`, or `/guide?section=sharing`.
 * Search opens its results this way. The place then leaves the address, so a
 * reload stays where the learner is.
 */

import { useSearchParams } from "next/navigation"
import { useEffect } from "react"

import { dropFromAddress } from "@/hooks/use-arrival"
import { lightUp, whenOnPage } from "@/lib/client/light-up"
import { guideSectionIds } from "@/lib/guide-sections"
import { settingById } from "@/lib/settings-list"

/** How long to wait for a setting that is still loading, in milliseconds. */
const WAIT_MS = 4_000

/** Finds the row or section of a setting on the page. */
function settingPlace(id: string): HTMLElement | null {
  const setting = settingById(id)
  if (!setting) return null
  return setting.headingId
    ? (document.getElementById(setting.headingId)?.closest("section") ?? null)
    : document.querySelector<HTMLElement>(`[data-setting="${CSS.escape(setting.title)}"]`)
}

/** Finds a section's heading in the guide. */
function guidePlace(id: string): HTMLElement | null {
  const headings = [...document.querySelectorAll<HTMLElement>("article :is(h2, h3, h4)")]
  return headings[guideSectionIds(headings.map(({ textContent }) => textContent ?? "")).indexOf(id)] ?? null
}

/** Goes to the place in the address once it is on the page. Renders nothing. */
export function OpenAt({ kind }: { kind: "setting" | "guide" }) {
  const name = kind === "setting" ? "setting" : "section"
  const id = useSearchParams().get(name)

  useEffect(() => {
    if (!id) return
    return whenOnPage(
      () => (kind === "setting" ? settingPlace(id) : guidePlace(id)),
      (place) => {
        dropFromAddress([name])
        place.scrollIntoView({ block: kind === "setting" ? "center" : "start" })
        if (kind === "setting") lightUp(place)
      },
      WAIT_MS
    )
  }, [id, kind, name])

  return null
}
