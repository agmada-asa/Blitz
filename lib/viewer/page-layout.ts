/**
 * Works out where every page of a document goes in the viewer: one under
 * another to read, or all of them in a grid once the learner has pinched out
 * past that, and anywhere in between on the way. Also finds the spot under a
 * point, so a zoom can hold it still. Everything here is plain arithmetic, so
 * it can be tested without a DOM. `lib/client/page-stage.ts` moves the pages.
 */

/** The room the pages have, in pixels. */
export type StageShape = {
  width: number
  height: number
  /** What lies over the top and bottom of the room, such as a header the pages pass behind. */
  top: number
  bottom: number
  /** A phone's page runs to the edges of the screen. */
  phone: boolean
  /** Beside something else, such as a chat, where a page takes all the width there is. */
  narrow: boolean
  /** The natural width of a picture, which is fitted whole instead of to the width. */
  picture?: number
}

/** Sizes that follow from the room and the shape of the first page. */
export type PageSizes = {
  /** A page's width when it fits. Scale 1 is this. */
  fit: number
  /** Clear space at each side of a page. */
  side: number
  /** Space between two pages. */
  gap: number
  columns: number
  /** A page's width in the grid. */
  cell: number
  /** Space between two columns, and the grid's own width. */
  cellGap: number
  gridWidth: number
  /** The scale at which the grid is complete, or the furthest out a document without one goes. */
  lowest: number
  highest: number
}

/** Where every page is. */
export type PageLayout = {
  /** Left, top, width and height of each page, one after another. */
  boxes: Float64Array
  /** The size of everything together. */
  width: number
  height: number
  /** How far the pages are from being read (0) to all being laid out (1). */
  spread: number
}

/** A place on a page: how far across and down it, from 0 to 1. Outside that range it is beside the page. */
export type PageSpot = { page: number; across: number; down: number }

/** The closest a document can be looked at. */
const HIGHEST = 6

/** Browsers stop laying out an element somewhere past this height, in pixels. */
const TALLEST = 16_000_000

/** Room under a page in the grid for its number. */
const NUMBER_ROOM = 40

/** Keeps a number within a range. */
export function clamp(value: number, least: number, most: number): number {
  return Math.min(most, Math.max(least, value))
}

/** Mixes two numbers. */
function between(from: number, to: number, share: number): number {
  return from + (to - from) * share
}

/** Whether the pages can be laid out in a grid: there has to be more than one. */
export function hasGrid(count: number, shape: StageShape): boolean {
  return count > 1 && !shape.picture
}

/**
 * Works out the sizes for a room.
 * @param aspects Each page's height over its width. There is always at least one.
 */
export function pageSizes(aspects: readonly number[], shape: StageShape): PageSizes {
  const { width, height, top, bottom, phone, narrow, picture } = shape
  const first = aspects[0]
  const wide = first < 1
  const side = phone ? 0 : narrow ? 14 : 28
  const room = Math.max(40, width - side * 2)
  const gap = phone ? 8 : 14
  let fit = Math.min(room, narrow ? Infinity : wide ? 1160 : 880)
  // A small picture isn't blown up to fill the window.
  if (picture) fit = Math.max(24, Math.min(room, (height - top - bottom - 16) / first, picture * 1.5))

  const columns = phone || narrow ? (wide ? 2 : 3) : wide ? 4 : 5
  const margin = phone ? 14 : narrow ? 20 : 32
  const cellGap = phone ? 12 : narrow ? 16 : 22
  const gridWidth = Math.min(Math.max(40, width - margin * 2), 1180)
  // A short document's pages are no smaller than they need to be.
  const used = Math.max(2, Math.min(columns, aspects.length))
  const cell = Math.min((gridWidth - cellGap * (used - 1)) / used, narrow || phone ? 220 : 320)

  let tall = 0
  for (const aspect of aspects) tall += aspect * fit + gap
  return {
    fit,
    side,
    gap,
    columns: used,
    cell,
    cellGap,
    gridWidth: used * cell + (used - 1) * cellGap,
    lowest: hasGrid(aspects.length, shape) ? Math.min(0.9, cell / fit) : picture ? 1 : 0.5,
    highest: picture
      ? Math.max(HIGHEST, (picture / fit) * 2)
      : clamp(TALLEST / Math.max(1, tall), 2, HIGHEST),
  }
}

/** Places every page for a scale. Below 1, pages with a grid move towards their places in it. */
export function layOutPages(
  aspects: readonly number[],
  shape: StageShape,
  scale: number,
  sizes: PageSizes = pageSizes(aspects, shape)
): PageLayout {
  const { fit, side, gap, columns, cell, cellGap, gridWidth } = sizes
  const grid = hasGrid(aspects.length, shape)
  const spread = grid && scale < 1 ? clamp((1 - scale) / (1 - sizes.lowest), 0, 1) : 0
  const width = fit * (spread > 0 ? 1 : scale)
  const full = Math.max(shape.width, width + side * 2)
  const boxes = new Float64Array(aspects.length * 4)

  let y = shape.top
  if (shape.picture)
    y += Math.max(0, (shape.height - shape.top - shape.bottom - width * aspects[0]) / 2)
  let gridTop = shape.top + 8
  let rowHeight = 0
  for (let page = 0; page < aspects.length; page += 1) {
    const height = width * aspects[page]
    const column = page % columns
    if (column === 0 && page > 0) {
      gridTop += rowHeight + NUMBER_ROOM
      rowHeight = 0
    }
    rowHeight = Math.max(rowHeight, cell * aspects[page])
    const at = page * 4
    boxes[at] = between((full - width) / 2, (shape.width - gridWidth) / 2 + column * (cell + cellGap), spread)
    boxes[at + 1] = between(y, gridTop, spread)
    boxes[at + 2] = between(width, cell, spread)
    boxes[at + 3] = boxes[at + 2] * aspects[page]
    y += height + gap
  }
  return {
    boxes,
    width: full,
    height: between(y - gap, gridTop + rowHeight + NUMBER_ROOM, spread) + shape.bottom,
    spread,
  }
}

/**
 * Finds the spot on a page at a point, or on the nearest page when the point is
 * between two.
 * @param x The point, from the left of everything and not of the window.
 */
export function spotAt({ boxes }: PageLayout, x: number, y: number): PageSpot {
  let page = 0
  let nearest = Infinity
  for (let at = 0; at < boxes.length; at += 4) {
    const away = Math.hypot(
      Math.max(boxes[at] - x, 0, x - boxes[at] - boxes[at + 2]),
      Math.max(boxes[at + 1] - y, 0, y - boxes[at + 1] - boxes[at + 3])
    )
    if (away >= nearest) continue
    nearest = away
    page = at / 4
    if (!away) break
  }
  const at = page * 4
  return { page, across: (x - boxes[at]) / boxes[at + 2], down: (y - boxes[at + 1]) / boxes[at + 3] }
}

/** Finds where a spot is now, from the left and top of everything. */
export function placeOf({ boxes }: PageLayout, { page, across, down }: PageSpot): { x: number; y: number } {
  const at = Math.min(page * 4, boxes.length - 4)
  return { x: boxes[at] + across * boxes[at + 2], y: boxes[at + 1] + down * boxes[at + 3] }
}

/** Lists the pages that touch a band across the document, in order. */
export function pagesWithin({ boxes }: PageLayout, from: number, to: number): number[] {
  const pages: number[] = []
  for (let at = 0; at < boxes.length; at += 4)
    if (boxes[at + 1] + boxes[at + 3] >= from && boxes[at + 1] <= to) pages.push(at / 4)
  return pages
}

/**
 * Finds the page being read: the first with half of it in the window, or that
 * fills half of the window. At the very end it is the last.
 * @param from The top of the window, and `to` its bottom, from the top of everything.
 */
export function pageInView({ boxes }: PageLayout, from: number, to: number): number {
  const last = boxes.length - 4
  if (boxes[last + 1] + boxes[last + 3] <= to + 1) return boxes[1] >= from - 1 ? 0 : last / 4
  let most = 0
  let page = 0
  for (let at = 0; at < boxes.length; at += 4) {
    const top = boxes[at + 1]
    if (top > to) break
    const seen = Math.min(to, top + boxes[at + 3]) - Math.max(from, top)
    const share = seen / Math.min(to - from, boxes[at + 3])
    if (share >= 0.5) return at / 4
    if (share > most) {
      most = share
      page = at / 4
    }
  }
  return page
}

/**
 * Lets a pinch go a little past the ends, more and more slowly, so it feels
 * like the end and not like the pinch has stopped working.
 */
export function stretched(scale: number, { lowest, highest }: Pick<PageSizes, "lowest" | "highest">): number {
  if (scale > highest) return highest * Math.pow(scale / highest, 0.25)
  if (scale < lowest) return lowest * Math.pow(scale / lowest, 0.3)
  return scale
}

/**
 * Decides where a pinch comes to rest once the fingers lift, when it stopped
 * part of the way between reading and the grid, or past an end.
 * @param from The scale the pinch began at.
 * @returns The scale to go to, or null to stay.
 */
export function restingScale(scale: number, from: number, sizes: PageSizes, grid: boolean): number | null {
  if (scale > sizes.highest) return sizes.highest
  if (grid && scale < 1) {
    const spread = (1 - scale) / (1 - sizes.lowest)
    // It takes little to set off in either direction.
    const reading = from < 0.99 ? spread < 0.82 : spread < 0.3
    return reading ? 1 : sizes.lowest
  }
  return scale < sizes.lowest ? sizes.lowest : null
}
