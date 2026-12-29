"use client"

/**
 * The learner's choice of how the message box is filled: glass, which lets the
 * page show through, or solid. It is kept in this browser, as the theme and
 * accent are. Both composers take their box from here, and Settings and the
 * walkthrough change it.
 */

import { useSyncExternalStore } from "react"

/** The fills offered, in order. */
export const MESSAGE_BOX_STYLES = [
  { value: "glass", label: "Glass" },
  { value: "solid", label: "Solid" },
] as const

/** A fill the learner can choose. */
export type MessageBoxStyle = (typeof MESSAGE_BOX_STYLES)[number]["value"]

/** Each fill's classes. The choice's previews use them too, so they show the real thing. */
export const MESSAGE_BOX_FILL: Record<MessageBoxStyle, string> = {
  glass: "bg-muted/65 backdrop-blur-xs",
  solid: "bg-muted",
}

/** Local-storage key for the choice. */
const STORAGE_KEY = "blitz-message-box"

/** Used until the learner chooses, and while the server renders. */
const DEFAULT_STYLE: MessageBoxStyle = "glass"

/** Told when the choice changes in this tab, which the browser's own storage event doesn't cover. */
const listeners = new Set<() => void>()

/** The choice made in this tab, which still applies where browser storage is blocked. */
let chosen: MessageBoxStyle | undefined

/** Reads the choice, falling back to the default when it is missing, unknown or unreadable. */
function readStyle(): MessageBoxStyle {
  if (chosen) return chosen
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "solid" ? "solid" : DEFAULT_STYLE
  } catch {
    return DEFAULT_STYLE
  }
}

/** Supplies the default for server rendering. */
function readServerStyle(): MessageBoxStyle {
  return DEFAULT_STYLE
}

/**
 * Follows the choice in this tab and in others.
 * @returns A function that stops following it.
 */
function subscribe(listener: () => void): () => void {
  /** Takes a choice made in another tab over the one made here. A null key means storage was cleared. */
  function onStorage(event: StorageEvent) {
    if (event.key !== STORAGE_KEY && event.key !== null) return
    chosen = undefined
    listener()
  }
  listeners.add(listener)
  window.addEventListener("storage", onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener("storage", onStorage)
  }
}

/** Saves the choice and redraws every message box in this tab. */
export function setMessageBoxStyle(style: MessageBoxStyle): void {
  chosen = style
  try {
    window.localStorage.setItem(STORAGE_KEY, style)
  } catch {
    // The choice still applies until the page is closed.
  }
  listeners.forEach((listener) => listener())
}

/** Returns the current choice, and redraws the caller when it changes. */
export function useMessageBoxStyle(): MessageBoxStyle {
  return useSyncExternalStore(subscribe, readStyle, readServerStyle)
}
