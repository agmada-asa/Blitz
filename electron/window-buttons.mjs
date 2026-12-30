/**
 * The window without a title bar: the system draws its close, minimise and zoom
 * buttons over the page. On a Mac the page says where it has room for them. On
 * Windows and Linux they stay in the top right corner, the page keeps clear of
 * them, and the menu opens from Alt, as such a window can't have a menu bar.
 */

/** Whether a page moves the window's buttons. Elsewhere the system keeps them in the top right corner. */
export const placesButtons = process.platform === "darwin"

/**
 * Where the buttons are until a page says otherwise, such as while Blitz
 * starts. The same as beside the sidebar (`components/logo-menu.tsx`), which
 * most windows open on, so they don't jump as it loads.
 */
const DEFAULT_PLACE = { x: 14, y: 32 }

/** Where Alt opens the menu on Windows and Linux: under the logo. */
export const MENU_PLACE = { x: 14, y: 64 }

/**
 * How tall the top right corner with the buttons is until a page says
 * otherwise. They are in the middle of it, which is level with the logo.
 */
const CONTROLS_HEIGHT = 78

/**
 * The least and most it can be, in window pixels. On Windows each button fills
 * the corner's height as the pointer reaches it, so it is as low as other
 * apps' there. On Linux only the button itself is drawn.
 */
const CONTROLS_RANGE = { least: 32, most: process.platform === "win32" ? 48 : 120 }

/** Tells a page's preload script which buttons are over it (`preload.cjs`). */
export const WINDOW_BUTTONS_FLAG = placesButtons ? "--blitz-window-buttons" : "--blitz-window-controls"

/**
 * The look of the buttons in the top right corner: their own symbols, with the
 * page showing through behind them.
 * @param {unknown} dark Whether the page is dark.
 * @param {unknown} [height] How tall the page's own top is, which the buttons go in the middle of.
 * @param {number} [zoom] How far the page is zoomed. The buttons keep their size.
 * @returns {import("electron").TitleBarOverlayOptions & {height: number}}
 * @throws When that isn't the height of a window's top.
 */
export function controlsLook(dark, height = CONTROLS_HEIGHT, zoom = 1) {
  if (typeof height !== "number" || !(height > 0 && height <= 200)) throw new Error("The window's buttons can't go there.")
  const { least, most } = CONTROLS_RANGE
  return {
    color: "#00000000",
    symbolColor: dark === true ? "#ededed" : "#1c1c1c",
    height: Math.min(most, Math.max(least, Math.round(height * zoom))),
  }
}

/**
 * The options that leave the whole window to the page. It starts with the
 * buttons for a dark page, as the one shown while Blitz starts is.
 * @param {boolean} [places] Whether the page moves the buttons.
 * @returns {import("electron").BrowserWindowConstructorOptions}
 */
export function titleBarOptions(places = placesButtons) {
  return places
    ? { titleBarStyle: "hidden", trafficLightPosition: DEFAULT_PLACE }
    : { titleBarStyle: "hidden", titleBarOverlay: controlsLook(true) }
}

/** From the corner of the three buttons to their middle, in window pixels. They stay this size when a page is zoomed. */
const TO_MIDDLE = { x: 30, y: 7 }

/** The closest the buttons go to the window's edges, however far a page is zoomed out. */
const NEAREST = 6

/** The height of the strip kept for the buttons over a page that has no room for them. */
const STRIP = placesButtons ? 28 : 36

/** Where a Mac's buttons are in that strip. */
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

/** The mark on the root element of a page that keeps room for the buttons itself (`lib/navigation-style.ts`). */
const ROOM_MARK = placesButtons ? "data-navigation" : "data-window-controls"

/**
 * Makes room for the buttons on a page that doesn't do so itself.
 * @param {import("electron").BrowserWindow} window
 */
async function makeRoom(window) {
  const { hasRoom, dark } = await window.webContents.executeJavaScript(
    `({
      hasRoom: !location.protocol.startsWith("http") || document.documentElement.hasAttribute("${ROOM_MARK}"),
      dark: document.documentElement.classList.contains("dark"),
    })`
  )
  if (hasRoom) return
  await window.webContents.insertCSS(STRIP_CSS)
  if (placesButtons) placeButtons(window, STRIP_PLACE)
  else window.setTitleBarOverlay(controlsLook(dark, STRIP))
}

/**
 * Tells when Alt is pressed and let go of by itself, as Windows and Linux open a
 * window's menu with. Held for a shortcut or while the mouse is used, it isn't.
 * @returns A function that takes each key press, and returns whether that was it,
 *   and one to call when anything else happens in between.
 */
export function altAlone() {
  let alone = false
  return {
    /** @param {Pick<import("electron").Input, "type" | "key" | "control" | "shift" | "meta" | "isAutoRepeat">} input */
    onKey({ type, key, control, shift, meta, isAutoRepeat }) {
      // Windows repeats a held Alt, which says nothing of what was done in between.
      if (isAutoRepeat && key === "Alt") return false
      const pressed = type === "keyUp" && key === "Alt" && alone
      if (type === "keyUp") alone = false
      else alone = key === "Alt" && !control && !shift && !meta
      return pressed
    },
    interrupt() {
      alone = false
    },
  }
}

/**
 * Opens the app's menu when Alt is pressed.
 * @param {import("electron").BrowserWindow} window
 * @param {() => void} openMenu
 */
function openMenuOnAlt(window, openMenu) {
  const alt = altAlone()
  window.webContents.on("before-input-event", (event, input) => {
    if (!alt.onKey(input)) return
    event.preventDefault()
    openMenu()
  })
  window.webContents.on("before-mouse-event", (_event, mouse) => {
    if (mouse.type === "mouseDown" || mouse.type === "mouseWheel") alt.interrupt()
  })
  // Alt+Tab lets go of it in another window.
  window.on("blur", alt.interrupt)
  // Some Linux desktops move and resize a window with Alt and the mouse, which the page isn't told of.
  window.on("move", alt.interrupt)
  window.on("resize", alt.interrupt)
}

/**
 * Keeps a window's buttons and menu usable whatever it shows, and tells a Mac's
 * page when the window starts or stops filling the screen.
 * @param {import("electron").BrowserWindow} window
 * @param {() => void} openMenu Opens the app's menu over it. A Mac has it at the top of the screen instead.
 */
export function followWindow(window, openMenu) {
  // This only fails when the page has already gone, or the window with it.
  window.webContents.on("dom-ready", () => void makeRoom(window).catch(() => undefined))
  if (!placesButtons) return openMenuOnAlt(window, openMenu)
  window.on("enter-full-screen", () => window.webContents.send("desktop:full-screen", true))
  window.on("leave-full-screen", () => window.webContents.send("desktop:full-screen", false))
  // A page that hid them is gone once another one opens, which may be one that can't bring them back.
  window.webContents.on("did-navigate", () => placeButtons(window, DEFAULT_PLACE))
  // The page may have hidden them, and they are the way out of full screen.
  window.on("enter-full-screen", () => window.setWindowButtonVisibility(true))
  window.on("leave-full-screen", () => placeButtons(window, places.has(window) ? places.get(window) : DEFAULT_PLACE))
}
