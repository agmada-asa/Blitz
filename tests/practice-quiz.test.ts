/** Verifies what a practice quiz offers and how its address is written and read back. */

import assert from "node:assert/strict"
import test from "node:test"

import {
  fitQuizLength,
  quizHref,
  quizLengthFrom,
  quizLengths,
  quizSize,
  quizStrengthsFrom,
} from "../lib/practice-quiz.ts"

test("only amounts there are enough questions for are offered, ending in all of them", () => {
  assert.deepEqual(quizLengths(0), [])
  assert.deepEqual(quizLengths(10), [])
  assert.deepEqual(quizLengths(11), [10, "all"])
  assert.deepEqual(quizLengths(25), [10, 15, "all"])
  assert.deepEqual(quizLengths(100), [10, 15, 25, 50, "all"])
  // One quiz can't hold them all, so it doesn't say it does.
  assert.deepEqual(quizLengths(101), [10, 15, 25, 50, 100])
})

test("the chosen amount is always one of those offered", () => {
  for (const wanted of [10, 15, 25, 50, 100, "all"] as const)
    for (let available = 11; available <= 130; available += 1) {
      const length = fitQuizLength(wanted, available)
      assert.ok(quizLengths(available).includes(length), `${wanted} of ${available} gave ${length}`)
    }
  assert.equal(fitQuizLength(25, 40), 25)
  assert.equal(fitQuizLength(50, 40), "all")
  assert.equal(fitQuizLength("all", 320), 100)
})

test("a quiz's address says only what isn't the default, and reads back the same", () => {
  assert.equal(quizHref("/drill", {}), "/drill")
  assert.equal(quizHref("/drill", { length: 10, strengths: [] }), "/drill")
  assert.equal(
    quizHref("/drill", { unitId: "u1", strengths: ["weak", "new"], length: 25 }),
    "/drill?unit=u1&strength=weak,new&count=25"
  )

  const query = new URL(quizHref("http://x/drill", { strengths: ["learning", "weak"], length: 50 })).searchParams
  assert.deepEqual(quizStrengthsFrom(query.get("strength") ?? undefined), ["learning", "weak"])
  assert.equal(quizLengthFrom(query.get("count") ?? undefined), 50)
})

test("a quiz asks exactly what its button says, even when there are fewer than were chosen", () => {
  for (const [wanted, available, size] of [
    [10, 3, 3],
    [10, 10, 10],
    [50, 40, 40],
    [25, 320, 25],
    ["all", 37, 37],
    ["all", 320, 100],
  ] as const) {
    assert.equal(quizSize(wanted, available), size)
    const query = new URL(quizHref("http://x/drill", { length: size })).searchParams
    assert.equal(quizLengthFrom(query.get("count") ?? undefined), size)
  }
})

test("junk in a quiz's address is ignored", () => {
  assert.equal(quizStrengthsFrom(undefined), undefined)
  assert.equal(quizStrengthsFrom("constructor,,WEAK"), undefined)
  assert.deepEqual(quizStrengthsFrom(["new, weak", "weak,x"]), ["weak", "new"])
  for (const junk of [undefined, "", "0", "-5", "1.5", "ten", "1e9", "9".repeat(40)]) assert.equal(quizLengthFrom(junk), 10)
  assert.equal(quizLengthFrom("5000"), 100)
  assert.equal(quizLengthFrom(["12", "50"]), 12)
})
