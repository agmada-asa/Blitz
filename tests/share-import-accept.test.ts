/** Verifies where the import picker offers only `.blitz` files, and where it has to offer them all. */

import assert from "node:assert/strict"
import test from "node:test"
import { importAccept } from "../lib/client/share.ts"

const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36"
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36"
const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36"
const ANDROID = "Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36"
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1"

test("a computer offers only .blitz files", () => {
  assert.equal(importAccept(MAC, 0), ".blitz")
  assert.equal(importAccept(`${MAC} Blitz/1.5.0 Electron/39.0.0`, 0), ".blitz")
  assert.equal(importAccept(LINUX, 0), ".blitz")
  assert.equal(importAccept(WINDOWS, 0), ".blitz")
  // A Windows laptop with a touch screen is still a computer.
  assert.equal(importAccept(WINDOWS, 10), ".blitz")
})

test("a phone or tablet offers every file", () => {
  assert.equal(importAccept(ANDROID, 5), "")
  assert.equal(importAccept(IPHONE, 5), "")
  // An iPad, and an Android tablet asking for desktop sites.
  assert.equal(importAccept(MAC, 5), "")
  assert.equal(importAccept(LINUX, 5), "")
})
