"use client"

/**
 * The learner's choice of what Blitz's panels are made of: solid, or glass,
 * which lets the page show through. It covers the header, the sidebar, the
 * panes and the message box, so they always match. It is kept in this browser,
 * as the theme and accent are, and marked on the root element, where
 * `app/navigation.css` reads it.
 */

import { styleChoice } from "@/lib/client/style-choice"
import { DEFAULT_PANELS, PANELS_KEY, type PanelStyle } from "@/lib/panel-style"

/** The styles offered, in order. */
export const PANEL_STYLES = [
  { value: "solid", label: "Solid" },
  { value: "glass", label: "Glass" },
] as const satisfies readonly { value: PanelStyle; label: string }[]

const choice = styleChoice<PanelStyle>({
  key: PANELS_KEY,
  mark: "panels",
  standard: DEFAULT_PANELS,
  other: "glass",
})

/** Saves the choice and changes every panel at once. */
export const setPanelStyle = choice.set

/** Returns the current choice, and redraws the caller when it changes. */
export const usePanelStyle = choice.useStyle
