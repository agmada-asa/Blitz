/** Checks when the list of chats makes way for a source, and when it stays. */

import assert from "node:assert/strict"
import test from "node:test"

import { crowdsList } from "../components/chat/use-list-room.ts"

test("the list stays while a source can be at least 480 pixels wide beside it", () => {
  assert.equal(crowdsList(700, null), false)
  assert.equal(crowdsList(480, null), false)
  assert.equal(crowdsList(479, null), true)
})

test("a source dragged wider than what is left takes the list's place, and dragged back returns it", () => {
  assert.equal(crowdsList(600, 601), true)
  assert.equal(crowdsList(600, 600), false)
  // Dragged narrower than it would be by itself, it fits where it otherwise wouldn't.
  assert.equal(crowdsList(400, 380), false)
})

test("a window without even that much room never keeps both", () => {
  assert.equal(crowdsList(-200, null), true)
  assert.equal(crowdsList(-200, 320), true)
})
