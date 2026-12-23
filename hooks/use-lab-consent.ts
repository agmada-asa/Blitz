"use client"

/**
 * Remembers that the learner has read what making a lab lets an agent do.
 *
 * The warning is shown once in each browser, wherever a lab is first asked for:
 * the Labs page or a chat.
 */
import { useSyncExternalStore } from "react"

/** Where the answer is kept. */
const STORAGE_KEY = "blitz-labs-warning-read"

/** Said before the first lab is made. */
export const LAB_WARNING =
  "Your AI agent builds a lab as a real app on the computer running Blitz. To do that it has full access: it installs packages, runs commands and changes files without asking first, and the finished lab runs as a program there. If that computer doesn't have Node.js, which labs run on, Blitz downloads its own copy first (about 53 MB)."

/** Components showing the answer, told when it changes on this page. */
const listeners = new Set<() => void>()

/** Set when storage is unavailable, so the warning still goes for this visit. */
let readThisVisit = false

/** Follows the answer, here and in other tabs. */
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  window.addEventListener("storage", listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener("storage", listener)
  }
}

/** Whether the warning has been accepted. */
function accepted(): boolean {
  try {
    return readThisVisit || localStorage.getItem(STORAGE_KEY) === "yes"
  } catch {
    return readThisVisit
  }
}

/** Remembers that the warning was accepted. */
function accept(): void {
  readThisVisit = true
  try {
    localStorage.setItem(STORAGE_KEY, "yes")
  } catch {
    // Private windows may refuse storage; the learner is asked again next visit.
  }
  for (const listener of listeners) listener()
}

/** Returns whether the learner has accepted the warning, and a way to record that they have. */
export function useLabConsent(): { accepted: boolean; accept: () => void } {
  return { accepted: useSyncExternalStore(subscribe, accepted, () => false), accept }
}
