/** Marks words that were searched for on a page of a PDF, once it has been drawn. */

import type { PDFPageProxy, TextContent, TextItem } from "pdfjs-dist/types/src/display/api"

/** The part of PDF.js that places text on the page. */
type PdfTransform = { Util: { transform: (first: number[], second: number[]) => number[] } }

/**
 * Marks every match in the page's text.
 *
 * @param options.pdfjs - The library that drew the page.
 * @param options.content - The page's text.
 * @param options.viewport - The size the page was drawn at.
 * @param options.ratio - Canvas pixels for each pixel of the page.
 * @param options.matcher - A global expression for the words.
 * @returns How far down the page, in its own pixels, the line with the most of
 *   the words is, the first of them when several have as many. Null when none do.
 */
export function markPdfWords({
  pdfjs,
  context,
  content,
  viewport,
  ratio,
  matcher,
}: {
  pdfjs: PdfTransform
  context: CanvasRenderingContext2D
  content: TextContent
  viewport: ReturnType<PDFPageProxy["getViewport"]>
  ratio: number
  matcher: RegExp
}): number | null {
  let best: { top: number; words: number } | null = null
  context.save()
  context.scale(ratio, ratio)
  // Pages are light whatever the app's theme is, so the mark is one that shows on them.
  context.fillStyle = "rgba(255, 210, 60, 0.42)"
  for (const item of content.items) {
    if (!("str" in item)) continue
    const matches = [...item.str.matchAll(matcher)]
    if (!matches.length) continue
    const [, , c, d, x, y] = pdfjs.Util.transform(viewport.transform, item.transform)
    const height = Math.hypot(c, d)
    const along = measureAlong(context, item, content.styles[item.fontName]?.fontFamily, viewport.scale)
    for (const match of matches) {
      const start = along(match.index)
      context.fillRect(x + start - 1, y - height, along(match.index + match[0].length) - start + 2, height * 1.2)
    }
    const words = new Set(matches.map(([word]) => word.toLowerCase())).size
    if (words > (best?.words ?? 0)) best = { top: y - height, words }
  }
  context.restore()
  return best?.top ?? null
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
