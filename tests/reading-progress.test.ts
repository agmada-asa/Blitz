/**
 * Checks how much of each part of a page counts as read, which the page
 * header's line shows as a lesson or an exam's results are scrolled.
 */

import assert from "node:assert/strict"
import test from "node:test"

import { followReading, readingProgress, type ReadingPlace } from "../lib/reading-progress.ts"

/** A page of three parts, 600px of it on screen under a 60px header, with room after the last part. */
const PAGE: ReadingPlace = {
  scrollTop: 0,
  height: 600,
  scrollHeight: 3200,
  covered: 60,
  parts: [
    { key: "a", top: 300, bottom: 1300 },
    { key: "b", top: 1300, bottom: 2300 },
    { key: "c", top: 2300, bottom: 3000 },
  ],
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
  const short = { key: "c", top: 2990, bottom: 3000 }
  assert.deepEqual(at(2600, { parts: [...PAGE.parts.slice(0, 2), short] }), [100, 100, 100])
})

test("what follows a part, such as a recap or an earlier version of the next one, isn't counted in it", () => {
  const parts = [PAGE.parts[0], { key: "b", top: 1700, bottom: 2300 }, PAGE.parts[2]]
  assert.deepEqual(at(1150, { scrollHeight: 6000, parts }), [100, 0, 0])
  assert.deepEqual(at(2850, { scrollHeight: 6000, parts }), [100, 100, 100])
})

test("a part being written fills as it is read, and those before it stay read as it grows", () => {
  /** The page's last part, begun with the screen at the end of the one before and grown to `length`. */
  const written = (length: number) => ({
    scrollHeight: 2300 + length + 40,
    parts: [...PAGE.parts.slice(0, 2), { key: "c", top: 2300, bottom: 2300 + length }],
    writing: 2300,
  })
  for (const length of [60, 200, 900, 4000]) assert.deepEqual(at(1800, written(length)), [100, 100, 0])
  assert.deepEqual(at(2650, written(1000)), [100, 100, 50])
})

test("what was read stays read when writing finishes, until the page is scrolled back up", () => {
  const follow = followReading()
  /** Measures the page with its last part 4000px long, as whole percentages in the parts' order. */
  const next = (scrollTop: number, writing?: number) =>
    [...follow({ ...PAGE, scrollHeight: 6340, parts, scrollTop, writing }).values()].map((share) => Math.round(share * 100))
  const parts = [...PAGE.parts.slice(0, 2), { key: "c", top: 2300, bottom: 6300 }]
  assert.deepEqual(next(1800, 2300), [100, 100, 0])
  assert.deepEqual(next(1800), [100, 100, 0])
  assert.deepEqual(next(1850), [100, 100, 0])
  assert.deepEqual(next(1849.5), [100, 100, 0])
  assert.deepEqual(next(1700), [100, 55, 0])
  // Having let go, it doesn't come back on the way down.
  assert.deepEqual(next(1800), [100, 65, 0])
})

test("a part that arrives already written doesn't empty the one just read", () => {
  const follow = followReading()
  const shares = (place: Partial<typeof PAGE>) => [...follow({ ...PAGE, ...place }).values()].map((share) => Math.round(share * 100))
  const [a, b, c] = PAGE.parts
  // At the end of b, with nothing after it.
  const end = b!.bottom - PAGE.height
  assert.deepEqual(shares({ parts: [a!, b!], scrollTop: end, scrollHeight: b!.bottom }), [100, 100])
  assert.deepEqual(shares({ parts: [a!, b!, c!], scrollTop: end }), [100, 100, 0])
  assert.deepEqual(shares({ parts: [a!, b!, c!], scrollTop: end + 50 }), [100, 100, 0])
  // Scrolling back up shows where the page is again.
  assert.ok(shares({ parts: [a!, b!, c!], scrollTop: end - 100 })[1]! < 100)
})

test("a page nothing was written on always shows where it is", () => {
  const follow = followReading()
  assert.equal(follow({ ...PAGE, scrollTop: 0, scrollHeight: 600 }).get("a"), 1)
  assert.equal(follow({ ...PAGE, scrollTop: 0 }).get("a"), 0)
})

test("a part being written again before others doesn't hold them back", () => {
  assert.deepEqual(at(2600, { writing: 1300 }), [100, 100, 100])
  assert.deepEqual(at(1650, { writing: 1300 }), [100, 50, 0])
})

test("a page that is pulled past its ends stays within them", () => {
  assert.deepEqual(at(-80), [0, 0, 0])
  assert.deepEqual(at(2680), [100, 100, 100])
})

test("a page too short to scroll counts as read", () => {
  assert.deepEqual(at(0, { scrollHeight: 600 }), [100, 100, 100])
})

test("a short page starts with less left to read the less there is to scroll", () => {
  const parts = [
    { key: "a", top: 200, bottom: 350 },
    { key: "b", top: 350, bottom: 500 },
    { key: "c", top: 500, bottom: 650 },
  ]
  assert.deepEqual(at(0, { scrollHeight: 1200, parts }), [0, 0, 0])
  assert.deepEqual(at(0, { scrollHeight: 750, parts }), [100, 92, 0])
  assert.deepEqual(at(0, { scrollHeight: 610, parts }), [100, 100, 62])
  assert.deepEqual(at(150, { scrollHeight: 750, parts }), [100, 100, 100])
})

test("a part that isn't on the page is left out", () => {
  assert.deepEqual(at(650, { parts: [PAGE.parts[0], PAGE.parts[2]] }), [50, null, 0])
})

test("the parts can be given in any order", () => {
  assert.deepEqual(at(1650, { parts: PAGE.parts.toReversed() }), [100, 50, 0])
})
