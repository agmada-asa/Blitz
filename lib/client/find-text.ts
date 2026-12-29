/**
 * Finds words in what is drawn on the page and lights them up, for Find in a
 * lesson or chat, search's previews and the pages its results open. The marks
 * are painted through the CSS Custom Highlight API, so the page's markup is
 * never changed. Browsers without that API still go to the words.
 */

/** Highlights in `app/globals.css`: every match, and the one Find is on. */
type HighlightName = "found" | "found-now"

/** Most matches marked at once, for a letter typed in a very long chat. */
export const MAX_MATCHES = 2_000

/** Text that isn't the page's own words: hidden copies, icons and the reader's controls. */
const SKIPPED = ".katex, .sr-only, svg, style, script, [aria-hidden='true'], [data-find-skip]"

/** Elements whose text runs on into what is beside them. The rest start and end a line. */
const INLINE = new Set([
  "A", "ABBR", "B", "BDI", "BDO", "CITE", "CODE", "DATA", "DEL", "DFN", "EM", "I", "INS", "KBD", "LABEL", "MARK",
  "Q", "S", "SAMP", "SMALL", "SPAN", "STRONG", "SUB", "SUP", "TIME", "U", "VAR", "WBR",
])

/** Goes between two lines, so words in different paragraphs aren't read as one phrase. */
const LINE_END = "\u0000"

/** Finds the element whose line a run of text is part of. */
function lineOf(node: Text, root: Element): Element {
  let element = node.parentElement ?? root
  while (element !== root && INLINE.has(element.tagName) && element.parentElement) element = element.parentElement
  return element
}

/**
 * Reads what was typed in Find as an expression that matches it exactly, apart
 * from its case, spacing and kind of quote mark. Null when nothing was typed.
 */
export function phraseMatcher(typed: string): RegExp | null {
  const words = typed.trim().split(/\s+/).filter(Boolean)
  if (!words.length) return null
  const source = words
    .map((word) =>
      word
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        .replace(/['‘’]/g, "['‘’]")
        .replace(/["“”]/g, '["“”]')
    )
    .join("\\s+")
  return new RegExp(source, "giu")
}

/**
 * Lists every place in an element that matches, in reading order.
 *
 * @param matcher A global expression. It never matches across two paragraphs.
 */
export function findRanges(root: Element, matcher: RegExp, limit = MAX_MATCHES): Range[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node instanceof Element
        ? node.matches(SKIPPED)
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_SKIP
        : NodeFilter.FILTER_ACCEPT,
  })
  const nodes: Text[] = []
  const starts: number[] = []
  let text = ""
  let line: Element | null = null
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (!node.data) continue
    const own = lineOf(node, root)
    if (line && own !== line) text += LINE_END
    line = own
    nodes.push(node)
    starts.push(text.length)
    text += node.data
  }

  /** Finds which run of text a position is in. */
  function nodeAt(position: number): number {
    let low = 0
    let high = starts.length - 1
    while (low < high) {
      const middle = Math.ceil((low + high) / 2)
      if (starts[middle] <= position) low = middle
      else high = middle - 1
    }
    return low
  }

  const ranges: Range[] = []
  for (const match of text.matchAll(matcher)) {
    if (!match[0]) continue
    const first = nodeAt(match.index)
    const end = match.index + match[0].length
    const last = nodeAt(end - 1)
    // Text in a closed part of the page has no place to go to.
    if (nodes[first].parentElement?.checkVisibility?.() === false) continue
    const range = document.createRange()
    range.setStart(nodes[first], match.index - starts[first])
    range.setEnd(nodes[last], Math.min(nodes[last].length, end - starts[last]))
    ranges.push(range)
    if (ranges.length >= limit) break
  }
  return ranges
}

/** Whether this browser can paint named highlights. */
function canHighlight(): boolean {
  return typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight !== "undefined"
}

/**
 * Lights up places on the page. Several parts of the app can have some lit at
 * once, each taking away only its own.
 *
 * @returns Takes these away again.
 */
export function lightUp(name: HighlightName, ranges: readonly Range[]): () => void {
  if (!canHighlight() || !ranges.length) return () => undefined
  let highlight = CSS.highlights.get(name)
  if (!highlight) {
    highlight = new Highlight()
    CSS.highlights.set(name, highlight)
  }
  const lit = highlight
  for (const range of ranges) lit.add(range)
  return () => {
    for (const range of ranges) lit.delete(range)
  }
}

/** Finds the nearest part of the page that scrolls up and down around an element. */
export function scrollerOf(element: Element | null): HTMLElement | null {
  for (let node = element?.parentElement ?? null; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node)
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight) return node
  }
  return document.scrollingElement as HTMLElement | null
}

/** Works out how far to scroll for a place to sit a third of the way down, clear of the page's header and controls. */
export function scrollTopFor(range: Range, scroller: HTMLElement): number {
  const place = range.getBoundingClientRect()
  const page = scroller === document.scrollingElement
  const top = page ? 0 : scroller.getBoundingClientRect().top
  return Math.max(0, scroller.scrollTop + place.top - top - scroller.clientHeight / 3)
}

/**
 * Brings a place into view, without moving anything when it already is.
 *
 * @param scroller The part of the page that scrolls; the nearest one when left out.
 * @param scrollTo Moves it, for a page that has to know. It jumps there when left out.
 */
export function showRange(
  range: Range,
  scroller: HTMLElement | null = scrollerOf(range.startContainer.parentElement),
  scrollTo?: (top: number) => void
): void {
  if (!scroller) return
  const place = range.getBoundingClientRect()
  const page = scroller === document.scrollingElement
  const top = page ? 0 : scroller.getBoundingClientRect().top
  const margin = Math.min(96, scroller.clientHeight / 6)
  if (place.top >= top + margin && place.bottom <= top + scroller.clientHeight - margin * 1.6) return
  const goal = scrollTopFor(range, scroller)
  if (scrollTo) scrollTo(goal)
  else scroller.scrollTop = goal
}

/**
 * Brings a place on a drawn page into view, where there is no text to go to. A
 * page can scroll inside a frame that scrolls with the rest, so each is moved.
 *
 * @param top How far down the element the place is, in pixels.
 */
export function showPlace(element: Element, top: number): void {
  const page = document.scrollingElement as HTMLElement | null
  for (let inside = element; ; ) {
    const scroller = scrollerOf(inside)
    if (!scroller) return
    const frame = scroller === page ? 0 : scroller.getBoundingClientRect().top
    const place = element.getBoundingClientRect().top + top - frame
    if (place < scroller.clientHeight * 0.1 || place > scroller.clientHeight * 0.7)
      scroller.scrollTop += place - scroller.clientHeight / 3
    if (scroller === page) return
    inside = scroller
  }
}

/** How long words that a link went to stay lit, in milliseconds. */
const ARRIVED_MS = 5_000

/** Puts out the words the last link went to. */
let clearLast: () => void = () => undefined

/** Puts out words a link went to before their time is up, for Find to light its own. */
export function clearArrived(): void {
  clearLast()
}

/**
 * Lights up the words a link was about for a few seconds, and goes to the first.
 *
 * @param options.scroller As for `showRange`.
 * @param options.scrollTo As for `showRange`.
 * @returns Whether any were found.
 */
export function arriveAt(
  root: Element,
  matcher: RegExp,
  { scroller, scrollTo }: { scroller?: HTMLElement; scrollTo?: (top: number) => void } = {}
): boolean {
  const ranges = findRanges(root, matcher)
  if (!ranges.length) return false
  showRange(ranges[0], scroller, scrollTo)
  clearLast()
  const clear = lightUp("found", ranges)
  clearLast = clear
  window.setTimeout(clear, ARRIVED_MS)
  return true
}
