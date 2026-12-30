/** Tests for the window's close, minimise and zoom buttons, and the key that opens its menu. */

import assert from "node:assert/strict"
import test from "node:test"

import { altAlone, buttonsPlace, controlsLook, placeButtons, titleBarOptions } from "../electron/window-buttons.mjs"

/** Places a pretend window's buttons and returns the calls it got, in order. */
function callsFor(place: { x: number; y: number } | null, fullScreen = false): unknown[] {
  const calls: unknown[] = []
  const window = {
    isFullScreen: () => fullScreen,
    setWindowButtonVisibility: (visible: boolean) => calls.push(["visible", visible]),
    setWindowButtonPosition: (at: unknown) => calls.push(["position", at]),
  }
  placeButtons(window as unknown as Parameters<typeof placeButtons>[0], place)
  return calls
}

test("a page can place the buttons near the window's top left, or hide them", () => {
  assert.deepEqual(buttonsPlace({ x: 22.4, y: 25 }), { x: 22, y: 25 })
  assert.equal(buttonsPlace(null), null)
})

test("the buttons keep their middle over the same part of a zoomed page, inside the window", () => {
  // Their middle is at (44, 39), over the middle of the sidebar and level with the header's.
  assert.deepEqual(buttonsPlace({ x: 14, y: 32 }, 1.5), { x: 44 * 1.5 - 30, y: Math.round(39 * 1.5 - 7) })
  assert.deepEqual(buttonsPlace({ x: 14, y: 32 }, 0.5), { x: 6, y: Math.round(39 * 0.5 - 7) })
  assert.equal(buttonsPlace(null, 1.5), null)
})

test("anything else a page sends is refused", () => {
  for (const at of [undefined, "14,32", {}, { x: 14 }, { x: -1, y: 32 }, { x: 14, y: 900 }, { x: NaN, y: 32 }])
    assert.throws(() => buttonsPlace(at))
})

test("no window has a title bar, and off the Mac the system draws the buttons in its corner", () => {
  assert.equal(titleBarOptions(true).titleBarStyle, "hidden")
  assert.equal(titleBarOptions(true).titleBarOverlay, undefined)
  assert.deepEqual(titleBarOptions(false), { titleBarStyle: "hidden", titleBarOverlay: controlsLook(true) })
})

test("the buttons in the corner can be seen on a dark page and a light one", () => {
  const [dark, light] = [controlsLook(true), controlsLook(false)]
  assert.notEqual(dark.symbolColor, light.symbolColor)
  assert.equal(dark.height, light.height)
})

test("the corner is as tall as the page's top at any zoom, within reach of the buttons", () => {
  assert.equal(controlsLook(true, 40).height, 40)
  assert.equal(controlsLook(true, 32, 1.25).height, 40)
  assert.ok(controlsLook(true, 32, 0.5).height >= 32)
  assert.ok(controlsLook(true, 78, 5).height <= 120)
  for (const height of [null, "40", 0, -1, NaN, 900]) assert.throws(() => controlsLook(true, height))
})

/** Presses keys, as `Alt` down, `+Alt` held, `-Alt` up, or `!` for anything else, and returns whether each opened the menu. */
function presses(...keys: string[]): boolean[] {
  const alt = altAlone()
  const held = { control: false, shift: false, meta: false }
  return keys.map((key) => {
    if (key === "!") {
      alt.interrupt()
      return false
    }
    const up = key.startsWith("-")
    const isAutoRepeat = key.startsWith("+")
    const name = up || isAutoRepeat ? key.slice(1) : key
    if (name === "Control") held.control = !up
    return alt.onKey({ type: up ? "keyUp" : "keyDown", key: name, isAutoRepeat, ...held })
  })
}

test("Alt pressed by itself opens the menu once it is let go", () => {
  assert.deepEqual(presses("Alt", "-Alt"), [false, true])
  assert.deepEqual(presses("Alt", "+Alt", "+Alt", "-Alt"), [false, false, false, true])
  assert.deepEqual(presses("Alt", "-Alt", "Alt", "-Alt"), [false, true, false, true])
})

test("Alt held for something else doesn't open the menu", () => {
  assert.ok(!presses("Alt", "ArrowLeft", "-ArrowLeft", "-Alt").includes(true))
  assert.ok(!presses("Control", "Alt", "-Alt", "-Control").includes(true))
  // A click or another window in between.
  assert.ok(!presses("Alt", "!", "-Alt").includes(true))
  assert.ok(!presses("-Alt").includes(true))
  // Windows goes on repeating it after the click, or after Control is let go of.
  assert.ok(!presses("Alt", "!", "+Alt", "-Alt").includes(true))
  assert.ok(!presses("Control", "Alt", "-Control", "+Alt", "-Alt").includes(true))
})

test("the buttons are moved after they are shown, as macOS shows them in the corner", () => {
  assert.deepEqual(callsFor({ x: 22, y: 25 }), [
    ["visible", true],
    ["position", { x: 22, y: 25 }],
  ])
  assert.deepEqual(callsFor(null), [["visible", false]])
})

test("a page can't hide or move the buttons in full screen, where they are the way out", () => {
  assert.deepEqual(callsFor(null, true), [])
  assert.deepEqual(callsFor({ x: 22, y: 25 }, true), [])
})
