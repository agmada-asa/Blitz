/**
 * How the choice of navigation is stored and put on the page before it is first
 * drawn. The root layout runs the script on the server's side of the app, so
 * this stays apart from the choice itself (`components/navigation-style.ts`).
 */

/** How a computer shows the navigation. */
export type NavigationStyle = "sidebar" | "menu"

/** Used until the learner chooses, and while the server renders. */
export const DEFAULT_NAVIGATION: NavigationStyle = "sidebar"

/** Local-storage key for the choice. */
export const NAVIGATION_KEY = "blitz-navigation"

/**
 * Marks two things on the root element before the first paint, so the page never
 * moves as it loads: a saved choice, and whether this window's own buttons are
 * drawn over the page, as they are in a Mac app without a title bar.
 */
export const NAVIGATION_SCRIPT = `(function(){var r=document.documentElement;try{if(localStorage.getItem(${JSON.stringify(
  NAVIGATION_KEY
)})==="menu")r.setAttribute("data-navigation","menu")}catch(e){}if(window.blitzDesktop&&window.blitzDesktop.placeWindowButtons)r.setAttribute("data-window-buttons","")})()`
