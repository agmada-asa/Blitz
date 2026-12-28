/** Verifies which key presses start a note on selected words. */

import assert from "node:assert/strict"
import test from "node:test"

import { startsTyping } from "../lib/client/typing-key.ts"

/** A key press with nothing held, changed by what a test cares about. */
function press(key: string, held: Partial<KeyboardEvent> = {}) {
  return { key, keyCode: 0, metaKey: false, ctrlKey: false, altKey: false, isComposing: false, ...held }
}

test("letters, digits, symbols and characters of two units start typing", () => {
  for (const key of ["w", "W", "7", "?", "é", "漢", "😀"]) assert.equal(startsTyping(press(key)), true, key)
})

test("space, named keys and shortcuts don't", () => {
  for (const key of [" ", "Enter", "Escape", "ArrowDown", "Shift", "Dead", "F5"])
    assert.equal(startsTyping(press(key)), false, key)
  for (const held of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }])
    assert.equal(startsTyping(press("c", held)), false)
})

test("a key an input method is still using doesn't", () => {
  assert.equal(startsTyping(press("k", { isComposing: true })), false)
  assert.equal(startsTyping(press("k", { keyCode: 229 })), false)
})
