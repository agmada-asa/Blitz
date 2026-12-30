/**
 * Works out how far a learner has scrolled through each part of a page, such as
 * a lesson's sections or an exam's questions, for the page header's line.
 *
 * It only does the arithmetic, so it can be tested without a page.
 * `components/progress/use-reading-progress.ts` takes the measurements.
 */

/** How far under the header the learner is taken to be reading, in pixels. */
const READING_OFFSET = 90

/** Measurements of a scrolled page, in pixels. Places are from the top of what scrolls. */
export type ReadingPlace = {
  /** How far it is scrolled. */
  scrollTop: number
  /** Height of the part on screen. */
  height: number
  /** Height of everything that scrolls. */
  scrollHeight: number
  /** How much of the top of the screen the header covers. */
  covered: number
  /** Where each part on the page begins and ends, in any order. A part that isn't on the page is left out. */
  parts: readonly { key: string; top: number; bottom: number }[]
  /** Where something still being written begins, whether or not it is one of the parts. */
  writing?: number
}

/** Keeps a number from 0 to 1. */
function share(value: number): number {
  return Math.min(1, Math.max(0, value))
}

/**
 * Returns how much of each part has been read, from 0 to 1, by its key. A part
 * is read as it passes a point just under the header. With less than a screen
 * left to scroll, that point runs down to the bottom, so the end of the page
 * always counts as the end of the last part. A shorter page starts with the
 * point part of the way down, and one that needs no scrolling counts as read.
 *
 * What is still being written has no end yet, so its point stays under the
 * header. When it is the last thing on the page, the page counts as ending
 * where it begins, so the parts before it don't empty as it grows.
 */
export function readingProgress({
  scrollTop,
  height,
  scrollHeight,
  covered,
  parts,
  writing,
}: ReadingPlace): Map<string, number> {
  const writtenLast = writing !== undefined && parts.every(({ top }) => top <= writing)
  const left = (writtenLast ? writing : scrollHeight) - height - scrollTop
  // Browsers round scroll positions, so the last pixel may never be reached.
  const ending = left <= 1 ? 1 : share(1 - left / height)
  const under = Math.min(covered + READING_OFFSET, height)

  return new Map(
    parts.map(({ key, top, bottom }): [string, number] => {
      const unfinished = top === writing
      if (ending === 1 && !unfinished) return [key, 1]
      const reading = scrollTop + under + (unfinished ? 0 : (height - under) * ending)
      return [key, bottom > top ? share((reading - top) / (bottom - top)) : reading >= top ? 1 : 0]
    })
  )
}

/**
 * Follows one page through its measurements, and returns how much has been read
 * after each, as `readingProgress` does. When writing finishes, or a part arrives
 * already written, the page's end can move a long way down, so what had been read
 * by then is kept until the learner scrolls back up.
 */
export function followReading(): (place: ReadingPlace) => Map<string, number> {
  let before: { read: Map<string, number>; writing: boolean } | undefined
  /** What had been read when the page's end moved, and the furthest the page has been scrolled since. */
  let kept: { read: Map<string, number>; scrollTop: number } | undefined
  return (place) => {
    const { scrollTop } = place
    const writing = place.writing !== undefined
    const arrived = before !== undefined && place.parts.length > before.read.size
    if (before && !writing && (before.writing || arrived)) kept = { read: before.read, scrollTop }
    // Browsers round scroll positions, so less than a pixel isn't the learner scrolling.
    else if (writing || (kept && scrollTop < kept.scrollTop - 1)) kept = undefined
    if (kept) kept.scrollTop = Math.max(kept.scrollTop, scrollTop)

    const read = readingProgress(place)
    for (const [key, share] of read) read.set(key, Math.max(share, kept?.read.get(key) ?? 0))
    before = { read, writing }
    return read
  }
}
