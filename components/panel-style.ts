"use client"

/**
 * The learner's choice of what Blitz's panels are made of: solid, or glass,
 * which lets the page show through. It covers the header, the sidebar, the
 * panes and the message box, so they always match. It is kept in this browser,
 * as the theme and accent are, and marked on the root element, where
 * `app/navigation.css` reads it.
 */

import { useSyncExternalStore } from "react"

import { DEFAULT_PANELS, PANELS_KEY, type PanelStyle } from "@/lib/panel-style"

/** The styles offered, in order. */
export const PANEL_STYLES = [
  { value: "solid", label: "Solid" },
  { value: "glass", label: "Glass" },
] as const satisfies readonly { value: PanelStyle; label: string }[]

/** Told when the choice changes in this tab, which the browser's own storage event doesn't cover. */
const listeners = new Set<() => void>()

/**
 * A choice that couldn't be saved, which still applies in this tab until the page is closed. A saved
 * one isn't kept here, or this tab could miss a later change made in another.
 */
let unsaved: PanelStyle | undefined

/** Reads the choice, falling back to the default when it is missing, unknown or unreadable. */
function readStyle(): PanelStyle {
  if (unsaved) return unsaved
  try {
    return window.localStorage.getItem(PANELS_KEY) === "glass" ? "glass" : DEFAULT_PANELS
  } catch {
    return DEFAULT_PANELS
  }
}

/** Supplies the default for server rendering. */
function readServerStyle(): PanelStyle {
  return DEFAULT_PANELS
}

/** Marks the choice on the page, for the stylesheet. */
function applyStyle(): void {
  document.documentElement.dataset.panels = readStyle()
}

/**
 * Follows the choice in this tab and in others.
 * @returns A function that stops following it.
 */
function subscribe(listener: () => void): () => void {
  /** Takes a choice made in another tab over the one made here. A null key means storage was cleared. */
  function onStorage(event: StorageEvent) {
    if (event.key !== PANELS_KEY && event.key !== null) return
    unsaved = undefined
    applyStyle()
    listener()
  }
  listeners.add(listener)
  window.addEventListener("storage", onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener("storage", onStorage)
  }
}

/** Saves the choice and changes every panel at once. */
export function setPanelStyle(style: PanelStyle): void {
  try {
    window.localStorage.setItem(PANELS_KEY, style)
    unsaved = undefined
  } catch {
    unsaved = style
  }
  applyStyle()
  listeners.forEach((listener) => listener())
}

/** Returns the current choice, and redraws the caller when it changes. */
export function usePanelStyle(): PanelStyle {
  return useSyncExternalStore(subscribe, readStyle, readServerStyle)
}
