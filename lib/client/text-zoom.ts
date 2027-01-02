/**
 * Zooms anything made of text. A pinch makes the words bigger and they wrap
 * again to the same width, so nothing has to be scrolled sideways, and the line
 * under the fingers stays there while everything around it moves. A table
 * doesn't wrap, so it grows like a picture about the spot under the fingers.
 */

import { followPinch, followTaps } from "@/lib/client/gestures"
import { prefersStill } from "@/lib/client/motion"

/** The smallest and largest text, where 1 is the size it opens at. */
const SMALLEST = 0.5
const LARGEST = 3

/** How much two taps on a phone enlarge it. */
const TWICE = 1.5

/** How long a glide takes, in milliseconds. */
const GLIDE_MS = 260

/** Parts of a page whose place can stand for the words in them. */
const BLOCKS = "p, li, pre, tr, h1, h2, h3, h4, h5, h6, figure, [data-line]"

/** Somewhere in the text, and how far down it the point is. */
type Hold = { top: () => { top: number; height: number }; share: number }

/** What a text zoom needs to know. */
type TextZoomOptions = {
  /** Whether it grows as a whole instead of wrapping again. */
  whole?: boolean
  phone: () => boolean
  onScale: (scale: number) => void
  onTap: () => void
}

/** Whether this browser measures what is inside a zoomed element in screen pixels. Older Safari doesn't. */
let measuresZoomed: boolean | undefined
function readsScreenPixels(): boolean {
  if (measuresZoomed === undefined) {
    const probe = document.createElement("div")
    probe.style.cssText = "position:absolute;visibility:hidden;zoom:2"
    const inside = probe.appendChild(document.createElement("div"))
    inside.style.cssText = "width:10px;height:10px"
    document.body.append(probe)
    measuresZoomed = inside.getBoundingClientRect().width > 15
    probe.remove()
  }
  return measuresZoomed
}

/** Makes the text in a scrolling box zoom. Call `stop` when it goes. */
export class TextZoom {
  private scale = 1
  private frame = 0
  private readonly stops: (() => void)[]
  private readonly box: HTMLElement
  private readonly text: HTMLElement
  private readonly options: TextZoomOptions

  constructor(box: HTMLElement, text: HTMLElement, options: TextZoomOptions) {
    this.box = box
    this.text = text
    this.options = options
    let from = { scale: 1, hold: null as Hold | null }
    this.stops = [
      followPinch(box, {
        start: ({ x, y }) => {
          cancelAnimationFrame(this.frame)
          from = { scale: this.scale, hold: this.holdAt(x, y) }
        },
        move: (factor, { x, y }) => {
          cancelAnimationFrame(this.frame)
          // A long text takes a while to wrap, so at most once a frame.
          this.frame = requestAnimationFrame(() => this.put(from.scale * factor, from.hold, x, y))
        },
        end: () => undefined,
      }),
      followTaps(box, {
        once: () => options.onTap(),
        twice: ({ x, y }) => {
          if (options.phone()) this.glide(this.scale > 1.05 ? 1 : TWICE, x, y)
        },
      }),
    ]
  }

  /** Stops following the learner. */
  stop(): void {
    cancelAnimationFrame(this.frame)
    for (const stop of this.stops) stop()
  }

  /** Zooms to a scale about the middle of the window. */
  zoomTo(scale: number): void {
    this.glide(scale, this.box.clientWidth / 2, this.box.clientHeight * 0.4)
  }

  /** Measures something inside the text, in screen pixels. */
  private measure(part: Element | Range): { top: number; height: number } {
    const { top, height } = part.getBoundingClientRect()
    const times = readsScreenPixels() ? 1 : this.scale
    return { top: top * times, height: height * times }
  }

  /** Takes hold of the words at a point of the window. */
  private holdAt(x: number, y: number): Hold | null {
    if (this.options.whole) return null
    const box = this.box.getBoundingClientRect()
    const at = { x: box.left + x, y: box.top + y }
    let element = document.elementFromPoint(at.x, at.y)
    element = element?.shadowRoot?.elementFromPoint(at.x, at.y) ?? element
    let part: Element | Range | null = element?.closest(BLOCKS) ?? null
    if (!part || this.measure(part).height > 120) part = this.letterAt(at.x, at.y) ?? part
    if (!part || (part instanceof Element && part.contains(this.box))) part = this.text
    const held = part
    const { top, height } = this.measure(held)
    return { top: () => this.measure(held), share: height ? (at.y - top) / height : 0 }
  }

  /** Finds the letter at a point, for text that is one long block. */
  private letterAt(x: number, y: number): Range | null {
    const places = document as Document & {
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
      caretRangeFromPoint?: (x: number, y: number) => Range | null
    }
    const caret = places.caretPositionFromPoint?.(x, y)
    const old = caret ? null : places.caretRangeFromPoint?.(x, y)
    const node = caret?.offsetNode ?? old?.startContainer
    const offset = caret?.offset ?? old?.startOffset ?? 0
    if (!(node instanceof Text) || !this.text.contains(node) || !node.length) return null
    const range = document.createRange()
    range.setStart(node, Math.min(offset, node.length - 1))
    range.setEnd(node, Math.min(offset, node.length - 1) + 1)
    return range.getBoundingClientRect().height ? range : null
  }

  /** Sets the scale, and scrolls so that what was held is back at a point of the window. */
  private put(wanted: number, hold: Hold | null, x: number, y: number): void {
    const scale = Math.min(LARGEST, Math.max(SMALLEST, wanted))
    const grown = scale / this.scale
    const { scrollLeft, scrollTop } = this.box
    this.scale = scale
    this.text.style.zoom = String(scale)
    this.text.style.setProperty("--text-scale", String(scale))
    if (hold) {
      const { top, height } = hold.top()
      this.box.scrollTop += top + hold.share * height - this.box.getBoundingClientRect().top - y
    } else {
      this.box.scrollLeft = (scrollLeft + x) * grown - x
      this.box.scrollTop = (scrollTop + y) * grown - y
    }
    this.options.onScale(scale)
  }

  /** Moves smoothly to a scale about a point of the window. */
  private glide(to: number, x: number, y: number): void {
    cancelAnimationFrame(this.frame)
    const from = this.scale
    const hold = this.holdAt(x, y)
    const began = performance.now()
    const length = prefersStill() ? 1 : GLIDE_MS
    /** Draws one frame. */
    const step = (now: number) => {
      const share = Math.min(1, (now - began) / length)
      this.put(from + (to - from) * (1 - Math.pow(1 - Math.max(0, share), 3)), hold, x, y)
      if (share < 1) this.frame = requestAnimationFrame(step)
    }
    this.frame = requestAnimationFrame(step)
  }
}
