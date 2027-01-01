/**
 * Keeps the line someone is reading at the same height on the screen while the
 * page around it gets narrower or wider, which wraps everything above it anew.
 */

import { isTypingTarget } from "@/hooks/use-quiz-shortcuts"

/** Where down the page reading is taken to be when nothing was pressed in it, as parts of its height. */
const READING_AT = [0.4, 0.3, 0.5, 0.2, 0.6, 0.1, 0.7]

/** The tallest thing that can stand for a line, as a part of the page's height. Holding more would hold nothing. */
const LINE_MOST = 0.6

/** Anything the reader does in the area that could scroll it. Keys are apart, as they can be pressed with nothing in focus. */
const TAKES_OVER = ["wheel", "touchmove", "pointerdown"] as const

/** Keys that scroll, when they aren't typed into something. */
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "])

/** The hold on each scroller, so that there is only ever one: what puts its line back, and what ends it. */
const holding = new WeakMap<HTMLElement, { putBack: () => void; stop: () => void }>()

/** Finds what scrolls an element up and down, no further out than `area`. */
function scrollerIn(area: HTMLElement, element: Element): HTMLElement | undefined {
  for (let node: Element | null = element; node && area.contains(node); node = node.parentElement)
    if (
      node instanceof HTMLElement &&
      node.scrollHeight > node.clientHeight &&
      /auto|scroll/.test(getComputedStyle(node).overflowY)
    )
      return node
  return undefined
}

/** Finds the line to hold: the one with what was just pressed, or else the one being read. */
function lineIn(area: HTMLElement): { line: Element; scroller: HTMLElement } | undefined {
  const { left, top, width, height } = area.getBoundingClientRect()
  /** Takes an element if it is a line that scrolls, and on the screen. */
  const take = (line: Element | null): { line: Element; scroller: HTMLElement } | undefined => {
    if (!line || !area.contains(line)) return undefined
    const scroller = scrollerIn(area, line)
    const box = line.getBoundingClientRect()
    const seen = box.bottom > top && box.top < top + height && box.height < height * LINE_MOST
    // The scroller's own bars, and what is stuck to it, don't move with the lines.
    return scroller && scroller !== line && seen && !isStuck(line, scroller) ? { line, scroller } : undefined
  }
  const pressed = take(document.activeElement)
  if (pressed) return pressed
  for (const part of READING_AT) {
    // A pane that is only starting to open is already over the page, so this looks behind it.
    const here = document.elementsFromPoint(left + width / 2, top + height * part)
    const found = take(here.find((element) => area.contains(element)) ?? null)
    if (found) return found
  }
  return undefined
}

/** Whether an element stays put in its scroller, as a message box at its end does. */
function isStuck(element: Element, scroller: Element): boolean {
  for (let node: Element | null = element; node && node !== scroller; node = node.parentElement)
    if (/sticky|fixed/.test(getComputedStyle(node).position)) return true
  return false
}

/**
 * Puts a line that is being held back in its place. Call it after making a
 * scroller's content taller, as until then it couldn't scroll far enough.
 */
export function putHeldLineBack(scroller: HTMLElement): void {
  holding.get(scroller)?.putBack()
}

/** Ends the hold on a scroller's line, if there is one. Call it before scrolling there from a script. */
export function letLineGo(scroller: HTMLElement): void {
  holding.get(scroller)?.stop()
}

/**
 * Holds the line that was pressed in an area, or the one being read there. Call
 * it just before the area changes width, or from a layout effect as it starts to.
 *
 * @param area The page, or the part of it that changes width.
 * @param ms How long that takes, in milliseconds.
 * @returns Stops holding it. It also stops as soon as the reader scrolls, or is found to be scrolling
 *   already, as after a flick on a phone.
 */
export function holdLine(area: HTMLElement, ms: number): () => void {
  const found = lineIn(area)
  if (!found) return () => {}
  const { line, scroller } = found
  holding.get(scroller)?.stop()
  const at = line.getBoundingClientRect().top
  const until = performance.now() + ms
  // The browser's own way of doing this picks another line, and would move the page as well.
  const { overflowAnchor } = scroller.style
  scroller.style.overflowAnchor = "none"
  let frame = 0
  let stopped = false
  /** Where the scroller was left, which only something else scrolling it changes. */
  let left = scroller.scrollTop
  const onKeyDown = (event: KeyboardEvent): void => {
    if (SCROLL_KEYS.has(event.key) && !isTypingTarget(event.target)) stop()
  }
  const stop = (): void => {
    stopped = true
    window.cancelAnimationFrame(frame)
    scroller.style.overflowAnchor = overflowAnchor
    for (const event of TAKES_OVER) area.removeEventListener(event, stop)
    window.removeEventListener("keydown", onKeyDown)
    if (holding.get(scroller)?.stop === stop) holding.delete(scroller)
  }
  const putBack = (): void => {
    const { scrollTop } = scroller
    // The browser moves it up too, when it was at the end and what it scrolls got shorter.
    const shortened = scrollTop < left && scroller.scrollHeight - scroller.clientHeight - scrollTop < 2
    if (!line.isConnected || (Math.abs(scrollTop - left) >= 1 && !shortened)) return stop()
    const moved = line.getBoundingClientRect().top - at
    if (Math.abs(moved) >= 0.5) scroller.scrollTop += moved
    left = scroller.scrollTop
  }
  holding.set(scroller, { putBack, stop })
  const keep = (now: number): void => {
    putBack()
    if (stopped) return
    if (now >= until) return stop()
    frame = window.requestAnimationFrame(keep)
  }
  for (const event of TAKES_OVER) area.addEventListener(event, stop, { passive: true })
  window.addEventListener("keydown", onKeyDown)
  frame = window.requestAnimationFrame(keep)
  return stop
}
