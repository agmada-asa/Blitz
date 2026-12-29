/** Verifies that blocked or full browser storage never throws and keeps values for the visit. */

import assert from "node:assert/strict"
import test from "node:test"

import { browserStorage } from "../lib/client/browser-storage.ts"

/** An in-memory storage area whose writes can be made to fail, as when it is full. */
function fakeArea(saved: Record<string, string> = {}) {
  const values = new Map(Object.entries(saved))
  const state = { full: false }
  const area = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (state.full) throw new DOMException("full", "QuotaExceededError")
      values.set(key, value)
    },
    removeItem: (key: string) => void values.delete(key),
  } as Storage
  return { area, values, state }
}

test("working storage saves, reads and removes values", () => {
  const { area, values } = fakeArea({ old: "1" })
  const store = browserStorage(() => area)
  assert.equal(store.getItem("old"), "1")
  assert.equal(store.setItem("new", "2"), true)
  assert.equal(values.get("new"), "2")
  // Another tab's later write is seen, so nothing is held back in memory.
  values.set("new", "3")
  assert.equal(store.getItem("new"), "3")
  store.removeItem("new")
  assert.equal(store.getItem("new"), null)
})

test("blocked storage keeps values for the visit", () => {
  const store = browserStorage(() => {
    throw new DOMException("blocked", "SecurityError")
  })
  assert.equal(store.getItem("key"), null)
  assert.equal(store.setItem("key", "1"), false)
  assert.equal(store.getItem("key"), "1")
  store.removeItem("key")
  assert.equal(store.getItem("key"), null)
})

test("a value saved in another tab replaces one this tab couldn't save", () => {
  const { area, values, state } = fakeArea()
  const store = browserStorage(() => area)
  state.full = true
  store.setItem("a", "refused")
  store.setItem("b", "refused")
  values.set("a", "from another tab")
  store.changedElsewhere("a")
  assert.equal(store.getItem("a"), "from another tab")
  assert.equal(store.getItem("b"), "refused")

  // The other tab cleared everything.
  store.changedElsewhere(null)
  assert.equal(store.getItem("b"), null)
})

test("full storage prefers the value it refused until a later one is saved", () => {
  const { area, values, state } = fakeArea({ key: "saved" })
  const store = browserStorage(() => area)
  state.full = true
  assert.equal(store.setItem("key", "newer"), false)
  assert.equal(store.getItem("key"), "newer")
  assert.equal(values.get("key"), "saved")

  state.full = false
  assert.equal(store.setItem("key", "newest"), true)
  values.set("key", "from another tab")
  assert.equal(store.getItem("key"), "from another tab")
})
