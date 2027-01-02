/** Finds where text is on a page of a PDF, to mark a cited passage or words that were searched for. */

import type { PDFPageProxy, TextContent, TextItem } from "pdfjs-dist/types/src/display/api"

/** The part of PDF.js that places text on the page. */
type PdfTransform = { Util: { transform: (first: number[], second: number[]) => number[] } }

/** A page at the size it is looked at. */
type Viewport = ReturnType<PDFPageProxy["getViewport"]>

/** A box on the page, in the viewport's pixels. */
export type PdfBox = { left: number; top: number; width: number; height: number }

/** The colour of words that were searched for. Pages are light whatever the app's theme is, so it is one that shows on them. */
export const PDF_WORDS_COLOUR = "rgba(255, 210, 60, 0.42)"

/**
 * Finds the box around part of a run of text, whichever way the text or the page is turned.
 *
 * @param from How far along the run it starts, and `to` where it ends, in the viewport's pixels.
 */
export function pdfTextBox(pdfjs: PdfTransform, viewport: Viewport, item: TextItem, from?: number, to?: number): PdfBox {
  const [a, b, c, d, x, y] = pdfjs.Util.transform(viewport.transform, item.transform)
  const length = Math.hypot(a, b) || 1
  const size = Math.hypot(c, d) || 1
  const along = [a / length, b / length]
  const up = [c / size, d / size]
  const start = from ?? 0
  const end = to ?? item.width * viewport.scale
  // From a little under the line to the top of its letters.
  const corners = [start, end].flatMap((across) =>
    [-0.2 * size, size].map((over) => [x + along[0] * across + up[0] * over, y + along[1] * across + up[1] * over])
  )
  const lefts = corners.map(([left]) => left)
  const tops = corners.map(([, top]) => top)
  const left = Math.min(...lefts)
  const top = Math.min(...tops)
  return { left, top, width: Math.max(...lefts) - left, height: Math.max(...tops) - top }
}

/**
 * Finds every match in a page's text.
 *
 * @param options.pdfjs - The library that reads the page.
 * @param options.context - Any canvas's context, to measure letters with.
 * @param options.content - The page's text.
 * @param options.viewport - The size the boxes are for.
 * @param options.matcher - A global expression for the words.
 * @returns Each match's box, and how far down the page the line with the most
 *   of the words is, the first of them when several have as many. Null when none do.
 */
export function pdfWordBoxes({
  pdfjs,
  context,
  content,
  viewport,
  matcher,
}: {
  pdfjs: PdfTransform
  context: CanvasRenderingContext2D
  content: TextContent
  viewport: Viewport
  matcher: RegExp
}): { boxes: PdfBox[]; best: number | null } {
  const boxes: PdfBox[] = []
  let best: { top: number; words: number } | null = null
  for (const item of content.items) {
    if (!("str" in item)) continue
    const matches = [...item.str.matchAll(matcher)]
    if (!matches.length) continue
    const along = measureAlong(context, item, content.styles[item.fontName]?.fontFamily, viewport.scale)
    for (const match of matches)
      boxes.push(pdfTextBox(pdfjs, viewport, item, along(match.index) - 1, along(match.index + match[0].length) + 1))
    const words = new Set(matches.map(([word]) => word.toLowerCase())).size
    if (words > (best?.words ?? 0)) best = { top: boxes[boxes.length - matches.length].top, words }
  }
  return { boxes, best: best?.top ?? null }
}

/**
 * Marks every match on a page that has been drawn.
 *
 * @param options.ratio - Canvas pixels for each pixel of the page.
 * @returns As `best` in {@link pdfWordBoxes}.
 */
export function markPdfWords({
  ratio,
  ...options
}: Parameters<typeof pdfWordBoxes>[0] & { ratio: number }): number | null {
  const { context } = options
  context.save()
  const { boxes, best } = pdfWordBoxes(options)
  context.scale(ratio, ratio)
  context.fillStyle = PDF_WORDS_COLOUR
  for (const { left, top, width, height } of boxes) context.fillRect(left, top, width, height)
  context.restore()
  return best
}

/**
 * Works out how far along a line each letter is. Only the whole line's width is
 * known, so it is shared out as a similar font would.
 */
function measureAlong(
  context: CanvasRenderingContext2D,
  item: TextItem,
  family: string | undefined,
  scale: number
): (letters: number) => number {
  context.font = `100px ${family || "sans-serif"}`
  const width = item.width * scale
  const whole = context.measureText(item.str).width || 1
  return (letters) => (context.measureText(item.str.slice(0, letters)).width / whole) * width
}
