/** Checks where the file viewer puts pages, and that a zoom holds the spot under the fingers. */

import assert from "node:assert/strict"
import test from "node:test"

import {
  hasGrid,
  layOutPages,
  pageInView,
  pageSizes,
  pagesWithin,
  placeOf,
  restingScale,
  spotAt,
  stretched,
  type StageShape,
} from "../lib/viewer/page-layout.ts"

/** A desktop window with a header over it. */
const MAC: StageShape = { width: 1200, height: 800, top: 72, bottom: 0, phone: false, narrow: false }

/** A phone with its header and navigation bar. */
const PHONE: StageShape = { width: 390, height: 844, top: 118, bottom: 68, phone: true, narrow: false }

/** Fourteen pages of A4. */
const A4 = new Array<number>(14).fill(1.414)

test("pages go one under another, clear of the header, and fill a phone's width", () => {
  const mac = layOutPages(A4, MAC, 1)
  assert.equal(mac.boxes[1], 72)
  assert.equal(mac.boxes[2], 880)
  assert.equal(mac.boxes[0], (1200 - 880) / 2)
  assert.ok(mac.boxes[5] > mac.boxes[1] + mac.boxes[3])
  const phone = layOutPages(A4, PHONE, 1)
  assert.deepEqual([phone.boxes[0], phone.boxes[2]], [0, 390])
})

test("a spot stays findable at every size between the grid and close up", () => {
  const sizes = pageSizes(A4, MAC)
  const spot = { page: 6, across: 0.3, down: 0.7 }
  for (const scale of [sizes.lowest, 0.5, 0.8, 1, 2.4, sizes.highest]) {
    const layout = layOutPages(A4, MAC, scale, sizes)
    const { x, y } = placeOf(layout, spot)
    const found = spotAt(layout, x, y)
    assert.equal(found.page, 6)
    assert.ok(Math.abs(found.across - 0.3) < 1e-9 && Math.abs(found.down - 0.7) < 1e-9)
  }
})

test("zoomed all the way out, every page is in a grid inside the window", () => {
  const sizes = pageSizes(A4, MAC)
  const { boxes, width, spread } = layOutPages(A4, MAC, sizes.lowest, sizes)
  assert.equal(spread, 1)
  assert.equal(width, MAC.width)
  assert.equal(boxes[1], boxes[5])
  for (let at = 0; at < boxes.length; at += 4) {
    assert.ok(boxes[at] >= 0 && boxes[at] + boxes[at + 2] <= MAC.width)
    assert.ok(boxes[at + 1] >= MAC.top)
  }
})

test("a single page and a picture have no grid", () => {
  assert.equal(hasGrid(1, MAC), false)
  assert.equal(hasGrid(3, { ...MAC, picture: 500 }), false)
  assert.equal(hasGrid(2, MAC), true)
})

test("a picture is fitted whole, and a small one isn't blown up", () => {
  const big = { ...MAC, picture: 4000 }
  const { boxes } = layOutPages([0.5], big, 1)
  assert.ok(boxes[2] <= MAC.width && boxes[1] >= MAC.top && boxes[1] + boxes[3] <= MAC.height)
  assert.equal(layOutPages([1], { ...MAC, picture: 40 }, 1).boxes[2], 60)
})

test("only pages near the window are asked for", () => {
  const layout = layOutPages(new Array<number>(600).fill(1.414), MAC, 1)
  const near = pagesWithin(layout, 50_000, 51_000)
  assert.ok(near.length <= 3)
  assert.ok(near.includes(pageInView(layout, 50_000, 51_000)))
})

test("the page being read is the first one that is mostly there, even when several fit", () => {
  const slides = layOutPages(new Array<number>(18).fill(0.5625), PHONE, 1)
  assert.equal(pageInView(slides, PHONE.top, PHONE.height - PHONE.bottom), 0)
  const step = slides.boxes[5] - slides.boxes[1]
  assert.equal(pageInView(slides, PHONE.top + step * 4.6, PHONE.height + step * 4.6), 5)
  assert.equal(pageInView(slides, slides.height - 700, slides.height - PHONE.bottom), 17)
  // All of a short deck fits, so nothing has been read past yet.
  const two = layOutPages([0.5625, 0.5625], PHONE, 1)
  assert.equal(pageInView(two, PHONE.top, PHONE.height - PHONE.bottom), 0)
})

test("a very long document can't be zoomed past what a browser lays out", () => {
  const book = new Array<number>(2_000).fill(1.414)
  const sizes = pageSizes(book, MAC)
  assert.ok(sizes.highest >= 2 && sizes.highest < 7)
  assert.ok(pageSizes(new Array<number>(8_000).fill(1.414), MAC).highest === 2)
})

test("a pinch goes past the ends slowly, and settles on one of them", () => {
  const sizes = pageSizes(A4, MAC)
  assert.ok(stretched(sizes.highest * 2, sizes) < sizes.highest * 1.3)
  assert.equal(restingScale(sizes.highest * 1.1, 2, sizes, true), sizes.highest)
  // A little way out springs back, and further goes to the grid.
  assert.equal(restingScale(0.95, 1, sizes, true), 1)
  assert.equal(restingScale(0.6, 1, sizes, true), sizes.lowest)
  // On the way in from the grid, a small pinch is enough.
  assert.equal(restingScale(sizes.lowest + 0.2, sizes.lowest, sizes, true), 1)
  assert.equal(restingScale(1.7, 1, sizes, true), null)
})
