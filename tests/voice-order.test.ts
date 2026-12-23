/** Microphone audio and playback messages reach the listener in order, with no time lost when the learner mutes. */
import assert from "node:assert/strict"
import test from "node:test"
import { ArrivalOrder } from "../scripts/voice-order.ts"

/** An order whose busy state the test sets, with everything it passed on. */
function order(most = 1000) {
  const passed: Array<string | number[]> = []
  const state = { busy: false }
  const arrivals = new ArrivalOrder(audio => { passed.push([...audio]) }, () => state.busy, most)
  return { arrivals, passed, state, message: (name: string) => () => { passed.push(name) } }
}

test("what arrives while a turn is transcribed is heard after it, in order", () => {
  const { arrivals, passed, state, message } = order()
  state.busy = true
  arrivals.add(Buffer.from([1]))
  arrivals.add(message("playing"))
  assert.deepEqual(passed, [])
  state.busy = false
  arrivals.add(Buffer.from([2]))
  assert.deepEqual(passed, [[1], "playing", [2]])
})

test("muting turns held words into silence and keeps playback messages", () => {
  const { arrivals, passed, state, message } = order()
  state.busy = true
  arrivals.add(Buffer.from([1, 2]))
  arrivals.add(message("quiet"))
  arrivals.add(Buffer.from([3, 4]))
  state.busy = false
  arrivals.silence()
  assert.deepEqual(passed, [[0, 0], "quiet", [0, 0]])
  arrivals.add(Buffer.from([5]))
  assert.deepEqual(passed.at(-1), [5])
  assert.equal(passed.length, 4)
})

test("audio isn't held without limit", () => {
  const { arrivals, passed, state } = order(2)
  state.busy = true
  for (const value of [1, 2, 3]) arrivals.add(Buffer.from([value]))
  assert.deepEqual(passed, [[1]])
})
