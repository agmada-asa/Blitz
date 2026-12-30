/**
 * Checks how much of each part of a page counts as read, which the page
 * header's line shows as a lesson or an exam's results are scrolled.
 */

import assert from "node:assert/strict"
import test from "node:test"

import { readingProgress, type ReadingPlace } from "../lib/reading-progress.ts"

/** A page of three parts, 600px of it on screen under a 60px header, with room after the last part. */
const PAGE: ReadingPlace = {
  scrollTop: 0,
  height: 600,
  scrollHeight: 3200,
  covered: 60,
  parts: [
    { key: "a", top: 300 },
    { key: "b", top: 1300 },
    { key: "c", top: 2300 },
  ],
  end: 3000,
}

/** Reads the page at a scroll position, as whole percentages in the parts' order; null for one not on it. */
function at(scrollTop: number, page: Partial<ReadingPlace> = {}): (number | null)[] {
  const read = readingProgress({ ...PAGE, ...page, scrollTop })
  return ["a", "b", "c"].map((key) => {
    const share = read.get(key)
    return share === undefined ? null : Math.round(share * 100)
  })
}

test("nothing is read above the first part", () => {
  assert.deepEqual(at(0), [0, 0, 0])
})

test("a part fills as it passes under the header", () => {
  assert.deepEqual(at(650), [50, 0, 0])
  assert.deepEqual(at(1650), [100, 50, 0])
})

test("scrolling down never takes anything back, and scrolling up does", () => {
  let last = 0
  for (let top = 0; top <= 2600; top += 13) {
    const total = at(top).reduce<number>((sum, share) => sum + (share ?? 0), 0)
    assert.ok(total >= last, `went back at ${top}`)
    last = total
  }
  assert.deepEqual(at(650), [50, 0, 0])
})

test("the end of the page is the end of the last part, whatever its length", () => {
  assert.deepEqual(at(2600), [100, 100, 100])
  assert.deepEqual(at(2599.4), [100, 100, 100])
  assert.deepEqual(at(2600, { parts: [...PAGE.parts.slice(0, 2), { key: "c", top: 2990 }] }), [100, 100, 100])
})

test("a page that is pulled past its ends stays within them", () => {
  assert.deepEqual(at(-80), [0, 0, 0])
  assert.deepEqual(at(2680), [100, 100, 100])
})

test("a page too short to scroll counts as read", () => {
  assert.deepEqual(at(0, { scrollHeight: 600, end: 500 }), [100, 100, 100])
})

test("a short page starts with less left to read the less there is to scroll", () => {
  const parts = [{ key: "a", top: 200 }, { key: "b", top: 350 }, { key: "c", top: 500 }]
  assert.deepEqual(at(0, { scrollHeight: 1200, parts, end: 650 }), [0, 0, 0])
  assert.deepEqual(at(0, { scrollHeight: 750, parts, end: 650 }), [100, 92, 0])
  assert.deepEqual(at(0, { scrollHeight: 610, parts, end: 650 }), [100, 100, 62])
  assert.deepEqual(at(150, { scrollHeight: 750, parts, end: 650 }), [100, 100, 100])
})

test("a part that isn't on the page is left out, and the others close up around it", () => {
  assert.deepEqual(at(1150, { parts: [PAGE.parts[0], PAGE.parts[2]] }), [50, null, 0])
})

test("parts are taken in the order they are on the page", () => {
  assert.deepEqual(at(1650, { parts: PAGE.parts.toReversed() }), [100, 50, 0])
})
