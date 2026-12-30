/**
 * The Mac window without a title bar: its close, minimise and zoom buttons are
 * drawn over the page, which says where it has room for them. Windows and Linux
 * keep their own title bars, and hide the menu bar under it until Alt is pressed.
 */

/** Whether windows on this system go without a title bar. */
export const ownsTitleBar = process.platform === "darwin"

/**
 * Where the buttons are until a page says otherwise, such as while Blitz
 * starts. The same as beside the sidebar (`components/logo-menu.tsx`), which
 * most windows open on, so they don't jump as it loads.
 */
const DEFAULT_PLACE = { x: 14, y: 32 }

/** Tells a page's preload script that it has the buttons (`preload.cjs`). */
export const WINDOW_BUTTONS_FLAG = "--blitz-window-buttons"

/**
 * The options that leave the page as much of a window as the system allows: no
 * title bar on a Mac, and elsewhere a menu bar that only Alt brings up. Its
 * keyboard shortcuts work either way.
 * @param {boolean} [own] Whether the window goes without a title bar.
 * @returns {import("electron").BrowserWindowConstructorOptions}
 */
export function titleBarOptions(own = ownsTitleBar) {
  return own ? { titleBarStyle: "hidden", trafficLightPosition: DEFAULT_PLACE } : { autoHideMenuBar: true }
}

/**
 * Closes a menu bar that Alt has brought up, by going back to the page. Do this
 * before replacing the menu, or the old bar stays and keeps the keyboard.
 * @param {import("electron").BrowserWindow | null} window
 */
export function closeMenuBar(window) {
  if (!ownsTitleBar && window?.isMenuBarAutoHide() && window.isMenuBarVisible()) window.webContents.focus()
}

/** From the corner of the three buttons to their middle, in window pixels. They stay this size when a page is zoomed. */
const TO_MIDDLE = { x: 30, y: 7 }

/** The closest the buttons go to the window's edges, however far a page is zoomed out. */
const NEAREST = 6

/** The height of the strip kept for the buttons over a page that has no room for them. */
const STRIP = 28

/** Where the buttons are in that strip. */
const STRIP_PLACE = { x: 10, y: 7 }

/**
 * Lays out a page from before the window lost its title bar, which this app
 * shows when it finds an older Blitz already running: a strip along the top to
 * move the window by, and the parts of the page that reached the top under it.
 */
const STRIP_CSS = `
html::before { content: ""; position: fixed; inset: 0 0 auto; height: ${STRIP}px; z-index: 2147483647; background: var(--background, #111); -webkit-app-region: drag; }
body { padding-top: ${STRIP}px; }
aside.inset-y-0, [data-page-header], .sticky:has(> [data-page-header]) { top: ${STRIP}px; }
.overflow-hidden [data-page-header] { top: 0; }
.min-h-svh { min-height: calc(100svh - ${STRIP}px); }
@media (min-width: 48rem) { .md\\:h-svh { height: calc(100svh - ${STRIP}px); } }
@media (min-width: 64rem) {
  .lg\\:h-svh { height: calc(100svh - ${STRIP}px); }
  .lg\\:overflow-hidden [data-page-header] { top: 0; }
}
`

/**
 * Reads where a page wants the buttons.
 * @param {unknown} at What the page sent: a point, or null to hide them.
 * @param {number} [zoom] How far the page is zoomed. The buttons keep their
 *   size, so it is their middle that stays over the same part of the page.
 * @returns {{x: number, y: number} | null} The point, in whole pixels of the window.
 * @throws When it isn't a point near the top left of a window, where they belong.
 */
export function buttonsPlace(at, zoom = 1) {
  if (at === null) return null
  const { x, y } = Object(at)
  if (![x, y].every((value) => Number.isFinite(value) && value >= 0 && value <= 200))
    throw new Error("The window's buttons can't go there.")
  /** @param {number} value @param {number} toMiddle */
  const inWindow = (value, toMiddle) => Math.max(NEAREST, Math.round((value + toMiddle) * zoom - toMiddle))
  return { x: inWindow(x, TO_MIDDLE.x), y: inWindow(y, TO_MIDDLE.y) }
}

/**
 * Where each window's page last asked for its buttons, for when it leaves full screen.
 * @type {WeakMap<import("electron").BrowserWindow, {x: number, y: number} | null>}
 */
const places = new WeakMap()

/**
 * Moves a window's buttons, or hides them. In full screen they are in the title
 * bar that macOS brings down at the top of the screen, so they wait until after it.
 * @param {import("electron").BrowserWindow} window
 * @param {{x: number, y: number} | null} place
 */
export function placeButtons(window, place) {
  places.set(window, place)
  if (window.isFullScreen()) return
  window.setWindowButtonVisibility(place !== null)
  // Showing them puts them back in the window's corner, so they are moved after it.
  if (place) window.setWindowButtonPosition(place)
}

/**
 * Makes room for the buttons on a page that doesn't do so itself. One that does
 * has its navigation marked on the root element (`app/layout.tsx`).
 * @param {import("electron").BrowserWindow} window
 */
async function makeRoom(window) {
  const hasRoom = await window.webContents.executeJavaScript(
    `!location.protocol.startsWith("http") || document.documentElement.hasAttribute("data-navigation")`
  )
  if (hasRoom) return
  await window.webContents.insertCSS(STRIP_CSS)
  placeButtons(window, STRIP_PLACE)
}

/**
 * Keeps a window's buttons usable whatever it shows, and tells its page when
 * the window starts or stops filling the screen.
 * @param {import("electron").BrowserWindow} window
 */
export function followWindow(window) {
  if (!ownsTitleBar) return
  // A page that hid them is gone once another one opens, which may be one that can't bring them back.
  window.webContents.on("did-navigate", () => placeButtons(window, DEFAULT_PLACE))
  // This only fails when the page has already gone, or the window with it.
  window.webContents.on("dom-ready", () => void makeRoom(window).catch(() => undefined))
  window.on("enter-full-screen", () => {
    // The page may have hidden them, and they are the way out.
    window.setWindowButtonVisibility(true)
    window.webContents.send("desktop:full-screen", true)
  })
  window.on("leave-full-screen", () => {
    placeButtons(window, places.has(window) ? places.get(window) : DEFAULT_PLACE)
    window.webContents.send("desktop:full-screen", false)
  })
}
