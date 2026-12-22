/** Verifies how provider probes become the status learners see in Settings and the walkthrough. */

import assert from "node:assert/strict"
import test from "node:test"

import { hasConnectedProvider, providerStatus } from "../lib/provider-status.ts"

test("each probe gets the label Settings and the walkthrough show", () => {
  assert.equal(providerStatus({ available: false, authenticated: null }).label, "Not installed")
  assert.equal(providerStatus({ available: true, authenticated: false }).label, "Sign in needed")
  assert.equal(providerStatus({ available: true, authenticated: null }).label, "Couldn’t check")
  assert.deepEqual(providerStatus({ available: true, authenticated: true }), {
    label: "Connected",
    tone: "ready",
  })
})

test("a status says what to do when its label doesn't", () => {
  const outdated = providerStatus({
    available: false,
    authenticated: null,
    reason: "unsupported",
    message: "Version 2 or later is needed.",
  })
  assert.equal(outdated.label, "Update needed")
  assert.equal(outdated.detail, "Version 2 or later is needed.")
  assert.equal(
    providerStatus({ available: false, authenticated: null, reason: "probe-failed", message: "It didn't start." }).label,
    "Couldn’t check"
  )
  assert.match(
    providerStatus({ available: true, authenticated: true, billing: "api-key" }).detail ?? "",
    /billed per token/
  )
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
