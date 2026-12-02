/** Verifies how provider probes become the status learners see in Settings and the walkthrough. */

import assert from "node:assert/strict"
import test from "node:test"

import { connectionBadge, hasConnectedProvider } from "../lib/provider-status.ts"

test("each probe gets the label Settings and the walkthrough show", () => {
  assert.equal(connectionBadge({ available: false, authenticated: null }).label, "Not installed")
  assert.equal(connectionBadge({ available: true, authenticated: true }).label, "Connected")
  assert.equal(connectionBadge({ available: true, authenticated: false }).label, "Needs sign in")
  assert.equal(connectionBadge({ available: true, authenticated: null }).label, "Check required")
})

test("only an installed, signed-in agent counts as connected", () => {
  assert.equal(hasConnectedProvider([]), false)
  assert.equal(
    hasConnectedProvider([
      { available: false, authenticated: true },
      { available: true, authenticated: null },
      { available: true, authenticated: false },
    ]),
    false
  )
  assert.equal(
    hasConnectedProvider([
      { available: true, authenticated: false },
      { available: true, authenticated: true },
    ]),
    true
  )
})
