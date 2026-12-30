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
 * Reads where a page wants the buttons.
 * @param {unknown} at What the page sent: a point, or null to hide them.
 * @returns {{x: number, y: number} | null} The point, in whole pixels.
 * @throws When it isn't a point near the top left of a window, where they belong.
 */
export function buttonsPlace(at) {
  if (at === null) return null
  const { x, y } = Object(at)
  if (![x, y].every((value) => Number.isFinite(value) && value >= 0 && value <= 200))
    throw new Error("The window's buttons can't go there.")
  return { x: Math.round(x), y: Math.round(y) }
}

/**
 * Moves a window's buttons, or hides them.
 * @param {import("electron").BrowserWindow} window
 * @param {{x: number, y: number} | null} place
 */
export function placeButtons(window, place) {
  window.setWindowButtonVisibility(place !== null)
  // Showing them puts them back in the window's corner, so they are moved after it.
  if (place) window.setWindowButtonPosition(place)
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
  window.on("enter-full-screen", () => window.webContents.send("desktop:full-screen", true))
  window.on("leave-full-screen", () => window.webContents.send("desktop:full-screen", false))
}
