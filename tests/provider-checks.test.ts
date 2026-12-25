/** Verifies that requests arriving together share a provider check, and that no finished answer is kept. */

import assert from "node:assert/strict"
import test from "node:test"

import { AI_PROVIDER_IDS, type AiProviderId } from "../lib/ai-model-settings.ts"
import {
  createProviderChecks,
  PROVIDER_CHECK_JOIN_MS,
} from "../lib/server/providers/availability-checks.ts"
import type { ProviderAvailability } from "../lib/server/providers/types.ts"

/** A clock that moves when told, and checks that finish when told. */
function harness() {
  let time = 1_000_000
  const started: {
    providerId: AiProviderId
    finish: (authenticated?: boolean) => void
    fail: (error: Error) => void
  }[] = []
  const checks = createProviderChecks(
    (providerId) =>
      new Promise<ProviderAvailability>((resolve, reject) => {
        started.push({
          providerId,
          finish: (authenticated = true) =>
            resolve({
              providerId,
              providerInstanceId: "local",
              available: true,
              authenticated,
              message: "",
            }),
          fail: reject,
        })
      }),
    () => time
  )
  return {
    checks,
    started,
    advance: (milliseconds: number) => {
      time += milliseconds
    },
  }
}

/** Lets started checks and their callbacks run. */
const settle = () => new Promise((resolve) => setImmediate(resolve))

test("six callers at once run each provider's check once", async () => {
  const { checks, started } = harness()
  const callers = Array.from({ length: 6 }, () =>
    Promise.all(AI_PROVIDER_IDS.map((id) => checks.read(id)))
  )
  await settle()
  assert.equal(started.length, AI_PROVIDER_IDS.length)
  for (const check of started) check.finish()
  for (const answers of await Promise.all(callers))
    assert.deepEqual(
      answers.map((answer) => answer.providerId),
      AI_PROVIDER_IDS
    )
})

test("a finished answer is never reused, so a sign-out shows at once", async () => {
  const { checks, started } = harness()
  const first = checks.read("codex")
  await settle()
  started[0].finish(true)
  assert.equal((await first).authenticated, true)
  const second = checks.read("codex")
  await settle()
  assert.equal(started.length, 2)
  started[1].finish(false)
  assert.equal((await second).authenticated, false)
})

test("a check running across a sign-in change is not joined afterwards", async () => {
  const { checks, started } = harness()
  const before = checks.read("codex")
  await settle()
  checks.clear("codex")
  const after = checks.read("codex")
  await settle()
  assert.equal(started.length, 2)
  // The older one ending must not stop later callers joining the newer one.
  started[0].finish(false)
  await before
  const joined = checks.read("codex")
  await settle()
  assert.equal(started.length, 2)
  started[1].finish(true)
  assert.equal((await after).authenticated, true)
  assert.equal((await joined).authenticated, true)
})

test("a failure reaches everyone sharing it and is not kept", async () => {
  const { checks, started } = harness()
  const callers = [checks.read("codex"), checks.read("codex")]
  const rejected = Promise.all(
    callers.map((caller) => assert.rejects(caller, /broke/))
  )
  await settle()
  started[0].fail(new Error("broke"))
  await rejected
  const retry = checks.read("codex")
  await settle()
  assert.equal(started.length, 2)
  started[1].finish()
  await retry
})

test("a hung check holds back no other provider, and stops being joined", async () => {
  const { checks, started, advance } = harness()
  const hung = checks.read("opencode")
  const other = checks.read("codex")
  await settle()
  started[1].finish()
  await other
  advance(PROVIDER_CHECK_JOIN_MS - 1)
  const joined = checks.read("opencode")
  await settle()
  assert.equal(started.length, 2)
  advance(1)
  const retry = checks.read("opencode")
  await settle()
  assert.equal(started.length, 3)
  started[2].finish()
  await retry
  started[0].finish()
  await Promise.all([hung, joined])
})
