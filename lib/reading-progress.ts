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
  /** Where each part on the page begins, in any order. A part that isn't on the page is left out. */
  parts: readonly { key: string; top: number }[]
  /** Where the last part ends. */
  end: number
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
 */
export function readingProgress({
  scrollTop,
  height,
  scrollHeight,
  covered,
  parts,
  end,
}: ReadingPlace): Map<string, number> {
  const left = scrollHeight - height - scrollTop
  // Browsers round scroll positions, so the last pixel may never be reached.
  const ending = left <= 1 ? 1 : share(1 - left / height)
  const under = Math.min(covered + READING_OFFSET, height)
  const reading = scrollTop + under + (height - under) * ending

  const inOrder = [...parts].sort((a, b) => a.top - b.top)
  return new Map(
    inOrder.map(({ key, top }, index): [string, number] => {
      const length = (inOrder[index + 1]?.top ?? end) - top
      if (ending === 1) return [key, 1]
      return [key, length > 0 ? share((reading - top) / length) : reading >= top ? 1 : 0]
    })
  )
}
