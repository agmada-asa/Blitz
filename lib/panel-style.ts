/**
 * How the choice of panels is stored and put on the page before it is first
 * drawn, as `navigation-style.ts` does for the navigation.
 */

/** What the shapes over a page are made of. */
export type PanelStyle = "solid" | "glass"

/** Used until the learner chooses, and while the server renders. */
export const DEFAULT_PANELS: PanelStyle = "solid"

/** Local-storage key for the choice. It began as the message box's alone, and a choice made then still counts. */
export const PANELS_KEY = "blitz-message-box"

/** Marks a saved choice on the root element before the first paint, so nothing changes as the page loads. */
export const PANELS_SCRIPT = `(function(){try{if(localStorage.getItem(${JSON.stringify(
  PANELS_KEY
)})==="glass")document.documentElement.setAttribute("data-panels","glass")}catch(e){}})()`
