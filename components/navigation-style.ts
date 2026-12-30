"use client"

/**
 * The learner's choice of how a computer shows Blitz's navigation: a sidebar,
 * or a menu that opens from the logo and leaves the window to the page. It is
 * kept in this browser, as the theme and accent are, and marked on the root
 * element, where the `nav-sidebar` and `nav-menu` variants in `app/globals.css`
 * read it. A phone has its bar at the bottom either way.
 */

import { useSyncExternalStore } from "react"

import { DEFAULT_NAVIGATION, NAVIGATION_KEY, type NavigationStyle } from "@/lib/navigation-style"

/** The styles offered, in order. */
export const NAVIGATION_STYLES = [
  { value: "sidebar", label: "Sidebar" },
  { value: "menu", label: "Logo menu" },
] as const satisfies readonly { value: NavigationStyle; label: string }[]

/** Told when the choice changes in this tab, which the browser's own storage event doesn't cover. */
const listeners = new Set<() => void>()

/**
 * A choice that couldn't be saved, which still applies in this tab until the page is closed. A saved
 * one isn't kept here, or this tab could miss a later change made in another.
 */
let unsaved: NavigationStyle | undefined

/** Reads the choice, falling back to the default when it is missing, unknown or unreadable. */
function readStyle(): NavigationStyle {
  if (unsaved) return unsaved
  try {
    return window.localStorage.getItem(NAVIGATION_KEY) === "menu" ? "menu" : DEFAULT_NAVIGATION
  } catch {
    return DEFAULT_NAVIGATION
  }
}

/** Supplies the default for server rendering. */
function readServerStyle(): NavigationStyle {
  return DEFAULT_NAVIGATION
}

/** Marks the choice on the page, for the stylesheet. */
function applyStyle(): void {
  document.documentElement.dataset.navigation = readStyle()
}

/**
 * Follows the choice in this tab and in others.
 * @returns A function that stops following it.
 */
function subscribe(listener: () => void): () => void {
  /** Takes a choice made in another tab over the one made here. A null key means storage was cleared. */
  function onStorage(event: StorageEvent) {
    if (event.key !== NAVIGATION_KEY && event.key !== null) return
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

/** Saves the choice and moves the navigation at once. */
export function setNavigationStyle(style: NavigationStyle): void {
  try {
    window.localStorage.setItem(NAVIGATION_KEY, style)
    unsaved = undefined
  } catch {
    unsaved = style
  }
  applyStyle()
  listeners.forEach((listener) => listener())
}

/** Returns the current choice, and redraws the caller when it changes. */
export function useNavigationStyle(): NavigationStyle {
  return useSyncExternalStore(subscribe, readStyle, readServerStyle)
}
