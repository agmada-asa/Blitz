"use client"

/**
 * The learner's choice of how a computer shows Blitz's navigation: a sidebar,
 * or a menu that opens from the logo and leaves the window to the page. It is
 * kept in this browser, as the theme and accent are, and marked on the root
 * element, where the `nav-sidebar` and `nav-menu` variants in `app/globals.css`
 * read it. A phone has its bar at the bottom either way.
 */

import { styleChoice } from "@/lib/client/style-choice"
import { DEFAULT_NAVIGATION, NAVIGATION_KEY, type NavigationStyle } from "@/lib/navigation-style"

/** The styles offered, in order. */
export const NAVIGATION_STYLES = [
  { value: "sidebar", label: "Sidebar" },
  { value: "menu", label: "Logo menu" },
] as const satisfies readonly { value: NavigationStyle; label: string }[]

const choice = styleChoice<NavigationStyle>({
  key: NAVIGATION_KEY,
  mark: "navigation",
  standard: DEFAULT_NAVIGATION,
  other: "menu",
})

/** Saves the choice and moves the navigation at once. */
export const setNavigationStyle = choice.set

/** Returns the current choice, and redraws the caller when it changes. */
export const useNavigationStyle = choice.useStyle
