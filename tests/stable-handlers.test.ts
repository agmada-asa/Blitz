import assert from "node:assert/strict"
import test from "node:test"

import { sameValue } from "../lib/same-value.ts"
import { createStableHandlers } from "../lib/stable-handlers.ts"

test("a handler keeps its identity and runs the newest code", () => {
  const sent: string[] = []
  const holder = createStableHandlers({
    send: (text: string) => void sent.push(`first chat: ${text}`),
  })
  const given = holder.stable.send
  given("one")
  holder.update({ send: (text: string) => void sent.push(`second chat: ${text}`) })
  given("two")

  assert.equal(holder.stable.send, given)
  assert.deepEqual(sent, ["first chat: one", "second chat: two"])
  // So a memoised row given these handlers is not redrawn when they are updated.
  assert.ok(sameValue({ actions: holder.stable }, { actions: holder.stable }))
})

test("a handler hands back what the newest one returns", async () => {
  const holder = createStableHandlers({ save: async (id: string) => `old ${id}` })
  holder.update({ save: async (id: string) => `new ${id}` })
  assert.equal(await holder.stable.save("q1"), "new q1")
})
