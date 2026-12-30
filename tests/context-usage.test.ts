/** Checks when a chat is full enough to compact once its reply has finished. */

import assert from "node:assert/strict"
import { test } from "node:test"

import { shouldCompactAfterReply } from "../lib/context-usage.ts"

/** Whether a chat using `usedTokens` of a `maxTokens` window compacts. */
const compacts = (usedTokens: number, maxTokens: number) =>
  shouldCompactAfterReply({
    usedTokens,
    maxTokens,
    percent: (usedTokens / maxTokens) * 100,
  })

test("a chat compacts at 80%, or sooner when its next message might not fit", () => {
  assert.equal(compacts(319_000, 400_000), false)
  assert.equal(compacts(320_000, 400_000), true)
  // 200,000 tokens leaves less room, so it can't wait for 80%.
  assert.equal(compacts(139_000, 200_000), false)
  assert.equal(compacts(141_000, 200_000), true)
  // A small window waits for 65%, or it would compact after every reply.
  assert.equal(compacts(60_000, 100_000), false)
  assert.equal(compacts(66_000, 100_000), true)
})

test("a chat whose usage or window is unknown is left to its runtime", () => {
  assert.equal(shouldCompactAfterReply(undefined), false)
  assert.equal(shouldCompactAfterReply({ usedTokens: 500_000 }), false)
})
