"use client"

/**
 * Says whether a part of the page that stays loaded is the one on screen, for
 * pages whose tabs are all kept, such as a unit's. What moves between tabs
 * needs to know, because a hidden tab is still mounted.
 */

import { createContext, useContext, type ReactNode } from "react"

/** One of a page's kept panels: whether it is showing, and its place in the row of tabs. */
type Panel = { shown: boolean; step: number }

/** Showing, unless a parent says its panel is hidden. */
const PanelContext = createContext<Panel>({ shown: true, step: 0 })

/**
 * Tells everything inside a panel whether it is showing.
 * @param step The panel's place in the row of tabs, so a change goes the right way.
 */
export function PanelShown({ shown, step, children }: Panel & { children: ReactNode }) {
  return <PanelContext value={{ shown, step }}>{children}</PanelContext>
}

/** Returns whether the panel this is in is showing. */
export function usePanelShown(): boolean {
  return useContext(PanelContext).shown
}

/** Returns the place of the panel this is in among its tabs. */
export function usePanelStep(): number {
  return useContext(PanelContext).step
}
