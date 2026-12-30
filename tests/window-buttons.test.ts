/** Tests for the Mac window's close, minimise and zoom buttons, which the page places. */

import assert from "node:assert/strict"
import test from "node:test"

import { buttonsPlace, placeButtons, titleBarOptions } from "../electron/window-buttons.mjs"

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

test("only a Mac window goes without its title bar, and the others hide their menu bar", () => {
  assert.equal(titleBarOptions(true).titleBarStyle, "hidden")
  assert.deepEqual(titleBarOptions(false), { autoHideMenuBar: true })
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
