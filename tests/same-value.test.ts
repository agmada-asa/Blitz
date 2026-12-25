import assert from "node:assert/strict"
import test from "node:test"

import { sameValue } from "../lib/same-value.ts"

test("a message rebuilt with the same contents counts as unchanged", () => {
  const message = () => ({
    id: "m1",
    content: "Stacks are last in, first out.",
    citations: [{ id: "c1", pages: [1, 2] }],
    thought: undefined,
  })
  assert.ok(sameValue(message(), message()))
  assert.ok(sameValue([message()], [message()]))
})

test("any difference in the data counts as a change", () => {
  const before = { content: "a", citations: [{ id: "c1" }] }
  assert.ok(!sameValue(before, { ...before, content: "ab" }))
  assert.ok(!sameValue(before, { ...before, citations: [{ id: "c2" }] }))
  assert.ok(!sameValue(before, { ...before, citations: [] }))
  assert.ok(!sameValue(before, { ...before, extra: undefined }))
  assert.ok(!sameValue({ a: undefined }, { b: undefined }))
  assert.ok(!sameValue([], {}))
  assert.ok(!sameValue(null, {}))
})

test("a callback made again is never taken for the old one", () => {
  const send = () => {}
  assert.ok(sameValue({ send }, { send }))
  assert.ok(!sameValue({ send }, { send: () => {} }))
  assert.ok(!sameValue(new Map([["a", 1]]), new Map([["a", 2]])))
})
