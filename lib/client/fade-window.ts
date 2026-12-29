/**
 * Fades the whole window from how it looks to how it looks next, for a change
 * of theme or accent, which would otherwise flash. The fade itself is in
 * `app/globals.css` under `html[data-fade]`.
 */

import { flushSync } from "react-dom"

import { prefersStill } from "@/lib/client/motion"

/** Counts fades, so one that is cut short doesn't tidy up after the next. */
let latest = 0

/**
 * Makes a change and fades to it. The change happens straight away where the
 * browser can't fade, or the reader asked for less motion.
 * @param change Sets the new look. React state set in it is drawn before the fade starts.
 */
export function fadeWindow(change: () => void): void {
  if (prefersStill() || typeof document.startViewTransition !== "function") return change()
  const fade = ++latest
  const root = document.documentElement
  root.dataset.fade = ""
  /** Lets React's own transitions leave the window alone again. */
  const done = () => {
    if (fade === latest) delete root.dataset.fade
  }
  const transition = document.startViewTransition(() => flushSync(change))
  // Another change cuts this one short, which isn't an error.
  transition.ready.catch(() => undefined)
  transition.finished.then(done, done)
}
