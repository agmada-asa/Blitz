/**
 * Cuts text to a length without splitting a character.
 *
 * Emoji and some maths symbols take two code units, and half of one isn't valid
 * text: Convex rejects any argument or result that holds it, so a plain `slice`
 * at a fixed length can fail a whole request. Use these for text that is saved,
 * returned from Convex or sent to a model.
 */

/** Moves a boundary back by one when it falls in the middle of a character. */
export function characterBoundary(text: string, boundary: number): number {
  if (
    boundary > 0 &&
    boundary < text.length &&
    /[\uD800-\uDBFF]/.test(text[boundary - 1]!) &&
    /[\uDC00-\uDFFF]/.test(text[boundary]!)
  )
    return boundary - 1
  return boundary
}

/**
 * Returns the start of a text, in whole characters.
 *
 * @param limit - Most code units to keep, zero or more. The result is one
 *   shorter when the limit falls inside a character, so it can be empty.
 */
export function cutText(text: string, limit: number): string {
  return text.slice(0, characterBoundary(text, limit))
}

/**
 * Returns the end of a text, in whole characters.
 *
 * @param limit - Most code units to keep. The result is one shorter when the
 *   limit falls inside a character.
 */
export function cutTextToEnd(text: string, limit: number): string {
  const start = Math.max(0, text.length - limit)
  return text.slice(characterBoundary(text, start) === start ? start : start + 1)
}
