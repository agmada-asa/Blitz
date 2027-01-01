/** Where a scrolling part of a page starts being seen, for one that passes behind a floating header. */

/** Space left above a message that is brought to the top of a chat, in pixels. */
export const SPACE_ABOVE = 24

/**
 * Finds the top of what can be seen of a scroller, in the window's pixels. The
 * height of a header over it is its scroll padding (`under-header` in
 * `app/navigation.css`).
 */
export function viewTop(scroller: Element): number {
  // Reads "auto" where there is no header over it.
  const covered = parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0
  return scroller.getBoundingClientRect().top + covered
}
