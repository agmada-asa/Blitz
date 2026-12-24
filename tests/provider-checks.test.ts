/** Verifies that provider checks are shared, reused and refreshed, with fake checks and a fake clock. */

import assert from "node:assert/strict"
import test from "node:test"

import { AI_PROVIDER_IDS, type AiProviderId } from "../lib/ai-model-settings.ts"
import { readProviders } from "../lib/client/read-providers.ts"
import {
  createProviderChecks,
  PROVIDER_CHECK_FRESH_MS,
  PROVIDER_CHECK_STALE_MS,
} from "../lib/server/providers/availability-checks.ts"
import type { ProviderAvailability } from "../lib/server/providers/types.ts"

/** Builds one provider answer, signed in unless told otherwise. */
function answer(
  providerId: AiProviderId,
  overrides: Partial<ProviderAvailability> = {}
): ProviderAvailability {
  return {
    providerId,
    providerInstanceId: "local",
    available: true,
    authenticated: true,
    reason: "ready",
    message: "Connected and ready.",
    ...overrides,
  }
}

/** A clock that moves when told, and checks that finish when told. */
function harness() {
  let time = 1_000_000
  const started: {
    providerId: AiProviderId
    finish: (overrides?: Partial<ProviderAvailability>) => void
    fail: (error: Error) => void
  }[] = []
  const checks = createProviderChecks(
    (providerId) =>
      new Promise((resolve, reject) => {
        started.push({
          providerId,
          finish: (overrides) => resolve(answer(providerId, overrides)),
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

/** Reads once and finishes the check it starts. */
async function seed(
  { checks, started }: ReturnType<typeof harness>,
  overrides?: Partial<ProviderAvailability>
): Promise<void> {
  const read = checks.read("codex")
  await settle()
  started.at(-1)!.finish(overrides)
  await read
}

test("six callers at once run each provider's check once", async () => {
  const { checks, started } = harness()
  const callers = Array.from({ length: 6 }, () =>
    Promise.all(AI_PROVIDER_IDS.map((id) => checks.read(id)))
  )
  await settle()
  assert.equal(started.length, AI_PROVIDER_IDS.length)
  for (const check of started) check.finish()
  for (const reads of await Promise.all(callers))
    assert.deepEqual(
      reads.map((read) => [read.result.providerId, read.source]),
      AI_PROVIDER_IDS.map((id) => [id, "checked"])
    )
})

test("a recent answer is served without a check", async () => {
  const state = harness()
  await seed(state)
  state.advance(PROVIDER_CHECK_FRESH_MS - 1)
  for (const mode of ["cached", "current"] as const)
    assert.equal((await state.checks.read("codex", mode)).source, "cached")
  await settle()
  assert.equal(state.started.length, 1)
})

test("an older answer is served at once while one refresh runs behind it", async () => {
  const state = harness()
  await seed(state)
  state.advance(PROVIDER_CHECK_FRESH_MS)
  const reads = await Promise.all([
    state.checks.read("codex"),
    state.checks.read("codex"),
  ])
  assert.deepEqual(
    reads.map((read) => [read.source, read.result.authenticated]),
    [["stale", true], ["stale", true]]
  )
  await settle()
  assert.equal(state.started.length, 2)
  // A caller wanting a current answer waits for that same refresh.
  const current = state.checks.read("codex", "current")
  state.started[1].finish({ authenticated: false })
  assert.equal((await current).result.authenticated, false)
  assert.equal((await state.checks.read("codex")).result.authenticated, false)
  assert.equal(state.started.length, 2)
})

test("an answer past the stale limit is waited for", async () => {
  const state = harness()
  await seed(state)
  state.advance(PROVIDER_CHECK_STALE_MS)
  const read = state.checks.read("codex")
  await settle()
  state.started[1].finish({ authenticated: false })
  assert.equal((await read).source, "checked")
  assert.equal((await read).result.authenticated, false)
})

test("a check running across a sign-in change does not bring back the old answer", async () => {
  const state = harness()
  const before = state.checks.read("codex")
  await settle()
  state.checks.clear("codex")
  const after = state.checks.read("codex")
  await settle()
  assert.equal(state.started.length, 2)
  state.started[1].finish({ authenticated: false })
  await after
  state.started[0].finish()
  await before
  assert.equal((await state.checks.read("codex")).result.authenticated, false)
})

test("fresh starts its own check even with an answer and a check running", async () => {
  const state = harness()
  await seed(state, { authenticated: false })
  const first = state.checks.read("codex", "fresh")
  await settle()
  const second = state.checks.read("codex", "fresh")
  await settle()
  assert.equal(state.started.length, 3)
  state.started[2].finish()
  assert.equal((await second).result.authenticated, true)
  // The older check answers its caller but does not replace the newer answer.
  state.started[1].finish({ authenticated: false })
  await first
  assert.equal((await state.checks.read("codex")).result.authenticated, true)
})

test("a failed check is not kept", async () => {
  const state = harness()
  const thrown = state.checks.read("codex")
  await settle()
  state.started[0].fail(new Error("broke"))
  await assert.rejects(thrown, /broke/)
  for (const failure of [
    { available: false, authenticated: null, reason: "probe-failed" as const },
    { authenticated: null },
  ]) {
    const before = state.started.length
    await seed(state, failure)
    assert.equal(state.started.length, before + 1)
  }
  await seed(state)
  // A refresh that fails behind a served answer drops it, so the next caller waits.
  state.advance(PROVIDER_CHECK_FRESH_MS)
  await state.checks.read("codex")
  await settle()
  state.started.at(-1)!.fail(new Error("broke"))
  await settle()
  const count = state.started.length
  await seed(state)
  assert.equal(state.started.length, count + 1)
})

test("a hung provider holds back no other, and is tried again", async () => {
  const state = harness()
  const hung = state.checks.read("opencode")
  const other = state.checks.read("codex")
  await settle()
  state.started[1].finish()
  assert.equal((await other).result.providerId, "codex")
  state.advance(60_000)
  const retry = state.checks.read("opencode")
  await settle()
  assert.equal(state.started.length, 3)
  state.started[2].finish()
  assert.equal((await retry).result.providerId, "opencode")
  state.started[0].finish()
  await hung
})

/** Serves `/api/providers` from a list of replies and records the addresses asked. */
function fakeFetch(replies: { source: string; authenticated: boolean }[]) {
  const asked: string[] = []
  const real = globalThis.fetch
  globalThis.fetch = (async (url: string) => {
    asked.push(url)
    const reply = replies.shift()!
    return Response.json(
      [answer("codex", { authenticated: reply.authenticated })],
      { headers: { "x-provider-check": reply.source } }
    )
  }) as typeof fetch
  return { asked, restore: () => void (globalThis.fetch = real) }
}

test("a screen reads again only when its first answer may be wrong", async () => {
  const signedOut = (providers: ProviderAvailability[]) =>
    !providers[0].authenticated
  for (const [source, authenticated, expected] of [
    ["checked", false, []],
    ["cached", true, []],
    ["cached", false, ["/api/providers?fresh=1"]],
    ["stale", true, ["/api/providers?current=1"]],
    ["stale", false, ["/api/providers?fresh=1"]],
  ] as const) {
    const server = fakeFetch([
      { source, authenticated },
      { source: "checked", authenticated: true },
    ])
    try {
      let shown = 0
      await readProviders(() => shown++, { recheck: signedOut })
      assert.deepEqual(server.asked, ["/api/providers", ...expected], source)
      assert.equal(shown, server.asked.length)
    } finally {
      server.restore()
    }
  }
})
