/**
 * Whether the window is wide enough for a computer's navigation, rather than a
 * phone's bar at the bottom. Matches Tailwind's `md`.
 */

/** Matches a window with room for a computer's navigation. */
const WIDE = "(min-width: 48rem)"

/** Reads whether the window is that wide now. */
export function isWide(): boolean {
  return window.matchMedia(WIDE).matches
}

/**
 * Follows the window across that width.
 * @returns A function that stops following it.
 */
export function subscribeWide(listener: () => void): () => void {
  const media = window.matchMedia(WIDE)
  media.addEventListener("change", listener)
  return () => media.removeEventListener("change", listener)
}
