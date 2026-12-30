/**
 * Shows the learner a part of a page they were sent to: waits for it to be
 * there, and lights it up for a moment. Links to a setting and the What's new
 * tour both use it.
 */

import { play } from "@/lib/client/motion"

/** How long a place stays lit, in milliseconds. */
const LIT_MS = 2_200

/**
 * Looks for a place each frame until it is on the page, then hands it over once.
 * @param find Looks for the place.
 * @param waitMs How long to look before giving up, in milliseconds.
 * @returns How to stop looking.
 */
export function whenOnPage(
  find: () => HTMLElement | null,
  found: (place: HTMLElement) => void,
  waitMs: number
): () => void {
  const started = performance.now()
  let frame = 0
  /** Looks once, and again next frame if there is time. */
  function look(): void {
    const place = find()
    if (place) found(place)
    else if (performance.now() - started < waitMs) frame = requestAnimationFrame(look)
  }
  frame = requestAnimationFrame(look)
  return () => cancelAnimationFrame(frame)
}

/**
 * Lights a place up in the accent colour, then lets it fade. Does nothing with reduced motion.
 * @param as A `wash` behind a plain row, or a `ring` around something with a background of its own.
 */
export function lightUp(place: HTMLElement, as: "wash" | "ring" = "wash"): void {
  const wash = "color-mix(in oklab, var(--brand) 16%, transparent)"
  const on: Keyframe =
    as === "wash"
      ? { backgroundColor: wash, boxShadow: `0 0 0 10px ${wash}`, borderRadius: "12px" }
      : { boxShadow: "0 0 0 3px var(--brand)" }
  const off: Keyframe =
    as === "wash"
      ? { ...on, backgroundColor: "transparent", boxShadow: "0 0 0 10px transparent" }
      : { boxShadow: "0 0 0 3px transparent" }
  play(place, [on, { ...on, offset: 0.6 }, off], { duration: LIT_MS, easing: "ease-out" })
}
