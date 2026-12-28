/**
 * Reads quotable passages out of a rendered lesson or chat reply: the sentence
 * or component at a point on screen, or a selection, as text with its maths
 * written in TeX. Chat annotations use it too, to find a saved quote again.
 * Also paints the highlight that shows which passage the Ask Blitz control
 * would quote, through the CSS Custom Highlight API, so the lesson's markup is
 * never changed. Browsers without that API simply show no highlight.
 */

import {
  findPhrase,
  findQuote,
  hasCopiedMath,
  normalizePassage,
  sentenceBoundsAt,
} from "../lesson-passage.ts"

/** A passage the learner can ask about, located in the lesson. */
export type LessonPassage = {
  /** The tutor reply holding the passage. */
  messageId: string
  /** The quote, with maths as TeX. */
  text: string
  /** Where the passage is, for highlighting it. */
  range: Range
  /** Vertical centre of the passage's line on screen, in viewport pixels. */
  lineCenter: number
}

/** Things quoted whole: a sentence of a table or a quiz would mean little. */
const COMPONENT_SELECTOR = [
  "[data-ask-block]",
  ".markdown-diagram",
  ".markdown-math-display",
  "pre",
  "table",
].join(", ")

/**
 * Left out of a quote: icon buttons, source chips and hidden text. A link to an
 * annotation is a button too, but its words are part of the sentence.
 */
const UNQUOTED_SELECTOR =
  'button[aria-label]:not([data-quotable]), .sr-only, [aria-hidden="true"]'

/** Prose quoted one sentence at a time. */
const PROSE_SELECTOR = "p, li, blockquote, h1, h2, h3, h4, h5, h6"

/** Elements that end a line in a quote. */
const LINE_BREAK_SELECTOR =
  "p, li, tr, div, blockquote, h1, h2, h3, h4, h5, h6, pre, br"

/** One run of quote text and what it came from in the lesson. */
type TextPiece =
  | { kind: "text"; node: Text; start: number; length: number }
  | { kind: "math"; element: Element; start: number; length: number }

/**
 * Reads the TeX source KaTeX keeps beside what it draws, on one line, since a
 * formula between single dollars can't span several. Dollars inside it, as in
 * `\text{if $x>0$}`, become `\(` and `\)`, which mean the same there.
 */
function mathSource(element: Element): string {
  const source = element
    .querySelector('annotation[encoding="application/x-tex"]')
    ?.textContent?.trim()
    .replace(/\s+/g, " ")
    .replace(/(?<!\\)\$((?:\\.|[^\\$])*)\$/g, "\\($1\\)")
  return source ? `$${source}$` : ""
}

/**
 * Flattens an element into quote text. Maths becomes TeX, because KaTeX's
 * drawn glyphs read as noise. Icon buttons and hidden text are left out.
 *
 * @param root The element to read.
 * @returns The text and which node each run of it came from.
 */
function readPieces(root: Node): { text: string; pieces: TextPiece[] } {
  let text = ""
  const pieces: TextPiece[] = []
  /** Appends one node and its descendants. */
  const visit = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      const value = node.nodeValue ?? ""
      if (value)
        pieces.push({ kind: "text", node: node as Text, start: text.length, length: value.length })
      text += value
      return
    }
    if (!(node instanceof Element)) {
      // A selection's copied fragment is not an element but holds them.
      if (node.nodeType === Node.DOCUMENT_FRAGMENT_NODE) node.childNodes.forEach(visit)
      return
    }
    if (node.matches(UNQUOTED_SELECTOR)) return
    if (node.matches(".katex")) {
      const source = mathSource(node)
      pieces.push({ kind: "math", element: node, start: text.length, length: source.length })
      text += source
      return
    }
    node.childNodes.forEach(visit)
    if (node.matches("td, th") && node.nextElementSibling) text += " | "
    else if (node.matches(LINE_BREAK_SELECTOR)) text += "\n"
  }
  visit(root)
  return { text, pieces }
}

/** Returns the Range position of a caret on screen, in the browser's own form. */
function caretAtPoint(x: number, y: number): { node: Node; offset: number } | null {
  if (typeof document.caretPositionFromPoint === "function") {
    const position = document.caretPositionFromPoint(x, y)
    return position ? { node: position.offsetNode, offset: position.offset } : null
  }
  const range = document.caretRangeFromPoint?.(x, y)
  return range ? { node: range.startContainer, offset: range.startOffset } : null
}

/** Turns a caret position into an offset in text read by {@link readPieces}. */
function textOffsetOf(pieces: TextPiece[], caret: { node: Node; offset: number }): number | null {
  for (const piece of pieces) {
    if (piece.kind === "text" && piece.node === caret.node) return piece.start + caret.offset
    if (piece.kind === "math" && piece.element.contains(caret.node)) return piece.start
  }
  return null
}

/** Builds the Range covering part of the text read by {@link readPieces}. */
function rangeOverText(pieces: TextPiece[], start: number, end: number): Range | null {
  const first = pieces.find((piece) => piece.length && start < piece.start + piece.length)
  const last = pieces.findLast((piece) => piece.length && end > piece.start)
  if (!first || !last) return null
  const range = document.createRange()
  if (first.kind === "text")
    range.setStart(first.node, Math.max(0, start - first.start))
  else range.setStartBefore(first.element)
  if (last.kind === "text")
    range.setEnd(last.node, Math.min(last.length, end - last.start))
  else range.setEndAfter(last.element)
  return range
}

/** Returns the formula a node is drawn in, if any. */
function formulaAround(node: Node): Element | null {
  const element = node instanceof Element ? node : node.parentElement
  return element?.closest(".katex") ?? null
}

/**
 * Reads a selected range as a quote. A formula has no TeX for a part of it, so
 * one the range starts or ends in is taken whole.
 *
 * @param range The selected range, which is left as it is.
 * @returns The quote, empty when nothing readable is selected, and the range it covers.
 */
export function quoteFromRange(range: Range): { text: string; range: Range } {
  const whole = range.cloneRange()
  const first = formulaAround(range.startContainer)
  const last = formulaAround(range.endContainer)
  if (first) whole.setStartBefore(first)
  if (last) whole.setEndAfter(last)
  return { text: normalizePassage(readPieces(whole.cloneContents()).text), range: whole }
}

/**
 * Reads text the way the browser copies a selection: both of KaTeX's drawn
 * forms of a formula, but not the TeX hidden beside them. Quotes saved before
 * maths was kept as TeX look like this.
 */
function readDrawnPieces(root: Node): { text: string; pieces: TextPiece[] } {
  let text = ""
  const pieces: TextPiece[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    if (node.parentElement?.closest("annotation")) continue
    pieces.push({ kind: "text", node, start: text.length, length: node.data.length })
    text += node.data
  }
  return { text, pieces }
}

/**
 * Finds where a saved quote is in the content it came from.
 *
 * @param root The element holding the rendered content.
 * @param quote The quote, with its maths as TeX or as the browser copied it.
 * @returns The range it covers, or null when the content doesn't hold it.
 */
export function rangeOfQuote(root: Element, quote: string): Range | null {
  const drawn = readDrawnPieces(root)
  if (hasCopiedMath(quote)) {
    // A copied `𝑛` reads as `nn`, which is also in "running", so it must touch a formula.
    const formulas = drawn.pieces.filter(
      (piece) => piece.kind === "text" && formulaAround(piece.node)
    )
    const found = findQuote(drawn.text, quote, {
      accepts: (start, end) =>
        formulas.some((piece) => start < piece.start + piece.length && end > piece.start),
    })
    if (found) return rangeOverText(drawn.pieces, found.start, found.end)
  }
  // A whole match in either reading is surer than an opening in the first.
  for (const byOpening of [false, true]) {
    for (const { text, pieces } of [readPieces(root), drawn]) {
      const found = findQuote(text, quote, { byOpening })
      if (found) return rangeOverText(pieces, found.start, found.end)
    }
  }
  return null
}

/**
 * Measures a formula as one box per line it is drawn on. KaTeX draws each part
 * in its own box and hides a second copy for screen readers, so the browser's
 * own boxes for it are many, uneven, and partly beside the formula.
 */
function formulaRects(formula: Element): DOMRect[] {
  const lines: DOMRect[] = []
  for (const part of formula.querySelectorAll(".katex-html > *")) {
    const rect = part.getBoundingClientRect()
    const line = lines.at(-1)
    if (!line || rect.top >= line.bottom || rect.bottom <= line.top) {
      lines.push(rect)
      continue
    }
    const left = Math.min(line.left, rect.left)
    const top = Math.min(line.top, rect.top)
    lines[lines.length - 1] = new DOMRect(
      left,
      top,
      Math.max(line.right, rect.right) - left,
      Math.max(line.bottom, rect.bottom) - top
    )
  }
  return lines
}

/**
 * Measures what a quote's range covers on screen, for drawing over it.
 *
 * @param root The element holding the rendered content.
 * @param range A range within it.
 * @returns Boxes over the text and formulas, in reading order and viewport pixels.
 */
export function rectsOfQuote(root: Element, range: Range): DOMRect[] {
  return readPieces(root)
    .pieces.flatMap((piece) => {
      if (piece.kind === "math")
        return range.intersectsNode(piece.element) ? formulaRects(piece.element) : []
      if (!range.intersectsNode(piece.node)) return []
      const part = document.createRange()
      part.selectNodeContents(piece.node)
      if (range.startContainer === piece.node) part.setStart(piece.node, range.startOffset)
      if (range.endContainer === piece.node) part.setEnd(piece.node, range.endOffset)
      return Array.from(part.getClientRects())
    })
    .filter((rect) => rect.width > 0 && rect.height > 0)
}

/**
 * Finds the passage at a point: the whole component there, otherwise the
 * sentence of prose on that line.
 *
 * @param lesson The element holding the lesson; anything outside it is ignored.
 * @param x Horizontal position to read at, in viewport pixels.
 * @param y Vertical position to read at, in viewport pixels.
 * @returns The passage, or null over a gap or anything that isn't lesson text.
 */
export function passageAtPoint(lesson: Element, x: number, y: number): LessonPassage | null {
  const hit = document.elementFromPoint(x, y)
  if (!hit || !lesson.contains(hit)) return null
  const reply = hit.closest("[data-message-id]")
  const messageId = reply?.getAttribute("data-message-id")
  // A reply's own header holds the section number, title and read aloud.
  if (!reply || !messageId || hit.closest("header")) return null

  const component = hit.closest(COMPONENT_SELECTOR)
  if (component && reply.contains(component)) {
    const text = normalizePassage(
      component.getAttribute("data-ask-text") ?? readPieces(component).text
    )
    if (!text) return null
    const range = document.createRange()
    range.selectNodeContents(component)
    const box = component.getBoundingClientRect()
    // A tall component's control stays with the reader rather than off screen.
    return {
      messageId,
      text,
      range,
      lineCenter: box.height > 80 ? Math.max(box.top + 20, Math.min(y, box.bottom - 20)) : box.top + box.height / 2,
    }
  }

  const prose = hit.closest(PROSE_SELECTOR)
  if (!prose || !reply.contains(prose)) return null
  const { text, pieces } = readPieces(prose)
  const caret = caretAtPoint(x, y)
  const offset = caret ? textOffsetOf(pieces, caret) : null
  if (offset === null) return null
  const { start, end } = sentenceBoundsAt(text, offset)
  const quote = normalizePassage(text.slice(start, end))
  const range = rangeOverText(pieces, start, end)
  if (!quote || !range) return null
  // The line under the point, which a sentence's whole box can't tell us.
  const lineRects = Array.from(range.getClientRects()).filter((rect) => rect.height > 0)
  const line =
    lineRects.find((rect) => y >= rect.top && y <= rect.bottom) ?? lineRects[0]
  return {
    messageId,
    text: quote,
    range,
    lineCenter: line ? line.top + line.height / 2 : y,
  }
}

/**
 * Reads the learner's current selection when it lies within the lesson.
 *
 * @param lesson The element holding the lesson.
 * @returns The selected passage, or null with nothing quotable selected.
 */
export function selectedPassage(lesson: Element): LessonPassage | null {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null
  const selected = selection.getRangeAt(0)
  const start =
    selected.startContainer instanceof Element
      ? selected.startContainer
      : selected.startContainer.parentElement
  if (!start || !lesson.contains(start)) return null
  const messageId = start.closest("[data-message-id]")?.getAttribute("data-message-id")
  if (!messageId) return null
  const { text, range } = quoteFromRange(selected)
  if (text.length < 2) return null
  const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0)
  const last = rects.at(-1)
  return {
    messageId,
    text,
    range,
    lineCenter: last ? last.top + last.height / 2 : 0,
  }
}

/**
 * Finds where the lesson covers something, such as the topic of a question
 * answered in a test. Questions in the lesson are passed over, since they ask
 * about a topic rather than explain it.
 *
 * @param lesson The element holding the lesson.
 * @param phrase What to look for.
 * @returns The heading or block of prose, or null when nothing is close enough.
 */
export function findInLesson(lesson: Element, phrase: string): Element | null {
  const blocks = Array.from(lesson.querySelectorAll("[data-message-id]"))
    .flatMap((reply) => Array.from(reply.querySelectorAll(PROSE_SELECTOR)))
    .filter((block) => !block.closest("[data-ask-block]"))
  return blocks[findPhrase(blocks.map((block) => readPieces(block).text), phrase)] ?? null
}

/** Name of the highlight in `app/globals.css`. */
const HIGHLIGHT_NAME = "lesson-ask"

/**
 * Shows which passage the side chat would quote, or clears it.
 *
 * @param range The passage to highlight, or null for none.
 */
export function setLessonHighlight(range: Range | null): void {
  if (typeof CSS === "undefined" || !("highlights" in CSS) || typeof Highlight === "undefined")
    return
  if (range) CSS.highlights.set(HIGHLIGHT_NAME, new Highlight(range))
  else CSS.highlights.delete(HIGHLIGHT_NAME)
}
