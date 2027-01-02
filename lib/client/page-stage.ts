/**
 * Moves a document's pages: zooms them about the fingers, glides between
 * reading and seeing every page at once, and says which pages are near enough
 * to draw. `lib/viewer/page-layout.ts` works out where each page goes, and
 * `components/viewer/page-stage.tsx` puts them on the screen.
 *
 * A zoom changes only how each page is scaled, which the browser can do sixty
 * times a second. Once it is over the pages take their real size, and whoever
 * draws them is told, so they can be drawn again as sharp as they are large.
 */

import { followPinch, followTaps } from "@/lib/client/gestures"
import { prefersStill } from "@/lib/client/motion"
import {
  clamp,
  hasGrid,
  layOutPages,
  pageInView,
  pageSizes,
  pagesWithin,
  placeOf,
  restingScale,
  spotAt,
  stretched,
  type PageLayout,
  type PageSizes,
  type PageSpot,
  type StageShape,
} from "@/lib/viewer/page-layout"

/** How long a glide takes, in milliseconds. */
const GLIDE_MS = 340

/** How long the pages have to be still to be drawn again. */
const REST_MS = 140

/** What a viewer's controls show. */
export type StageState = {
  /** The page being read, from 0. */
  page: number
  /** Whether every page is laid out. */
  all: boolean
  /** How large the pages are, where 1 fits. */
  scale: number
}

/** What a stage needs to know from whoever puts it on the screen. */
type StageOptions = {
  aspects: readonly number[]
  shape: StageShape
  /** The page to open at, from 0. */
  page: number
  /** Whether that is where the learner left it, so nothing marked is brought into view instead. */
  left: boolean
  /** Called with the pages to have on the screen, in order, when they change. */
  onPages: (pages: readonly number[]) => void
  onState: (state: StageState) => void
  /** Called when the learner scrolls, and not when the stage moves itself. */
  onScrolled: () => void
  /** One tap on a page that is being read. */
  onTap: () => void
}

/** Slows down towards the end. */
function eased(share: number): number {
  return 1 - Math.pow(1 - share, 3.2)
}

/** The moving part of a page viewer. Make one for each document, and call `stop` when it goes. */
export class PageStage {
  readonly box: HTMLElement
  private readonly sheet: HTMLElement
  private readonly options: StageOptions
  private aspects: number[]
  private shape: StageShape
  private sizes: PageSizes
  private layout: PageLayout
  private scale = 1
  /** Pages on the screen, each with the width it was last given for good. */
  private readonly pages = new Map<number, { element: HTMLElement; width: number }>()
  private shown: readonly number[] = []
  private frame = 0
  private restTimer: ReturnType<typeof setTimeout> | undefined
  private readonly atRest = new Set<() => void>()
  private readonly stops: (() => void)[]
  /** Where the learner was before every page was laid out. */
  private readingPage = 0
  /** Where the scroll position was last put by the stage, to tell its own moves from the learner's. */
  private placed = { left: 0, top: 0 }
  /** Whether the learner has moved anything, after which nothing is brought into view for them. */
  private touched = false
  /** The place the document opened at, and how far down the room it sits. */
  private home: { page: number; down: number; share: number }
  private pinch: { scale: number; spot: PageSpot; x: number; y: number; moved: boolean } | null = null
  /** Whether the pages are changing size right now. */
  moving = false

  constructor(box: HTMLElement, sheet: HTMLElement, options: StageOptions) {
    this.box = box
    this.sheet = sheet
    this.options = options
    this.aspects = [...options.aspects]
    this.shape = options.shape
    this.sizes = pageSizes(this.aspects, this.shape)
    this.layout = layOutPages(this.aspects, this.shape, 1, this.sizes)
    this.stops = [
      followPinch(box, {
        start: (at) => this.pinchStart(at.x, at.y),
        move: (factor, at) => this.pinchMove(factor, at.x, at.y),
        end: () => this.pinchEnd(),
      }),
      followTaps(box, {
        atOnce: () => this.all,
        once: (target) => {
          if (!this.all) return options.onTap()
          const page = target.closest<HTMLElement>("[data-page]")?.dataset.page
          if (page) this.open(Number(page))
        },
        twice: (at) => this.toggleZoom(at.x, at.y),
      }),
    ]
    box.addEventListener("scroll", this.scrolled, { passive: true })
    this.home = { page: clamp(options.page, 0, this.aspects.length - 1), down: 0, share: 0 }
    this.draw()
    this.goHome()
    this.touched = options.left
    this.settle()
  }

  /** Whether every page is laid out. */
  get all(): boolean {
    return this.layout.spread > 0.98
  }

  /** Whether the learner has moved anything since the document opened. */
  get moved(): boolean {
    return this.touched
  }

  /** The page being read, from 0. */
  get page(): number {
    const { scrollTop } = this.box
    if (this.all) {
      const [first, ...rest] = pagesWithin(this.layout, scrollTop + this.shape.top, scrollTop + this.shape.height - this.shape.bottom)
      return first === undefined || rest.includes(this.readingPage) ? this.readingPage : first
    }
    const { top, bottom, height } = this.shape
    return pageInView(this.layout, scrollTop + top, scrollTop + height - bottom)
  }

  /** Stops following the learner. */
  stop(): void {
    cancelAnimationFrame(this.frame)
    clearTimeout(this.restTimer)
    for (const stop of this.stops) stop()
    this.box.removeEventListener("scroll", this.scrolled)
    this.atRest.clear()
  }

  /** Takes a page's element as it is drawn, and lets it go when there is none. */
  adopt(page: number, element: HTMLElement | null): void {
    if (!element) {
      this.pages.delete(page)
      return
    }
    this.pages.set(page, { element, width: this.layout.boxes[page * 4 + 2] })
    this.place(page)
  }

  /** Calls back each time the pages come to rest. Returns how to stop it. */
  onRest(run: () => void): () => void {
    this.atRest.add(run)
    return () => this.atRest.delete(run)
  }

  /** A page's width now, in pixels. */
  widthOf(page: number): number {
    return this.layout.boxes[page * 4 + 2]
  }

  /** How far a page is from the middle of the window, for drawing the nearest first. */
  awayFrom(page: number): number {
    const at = page * 4
    const middle = this.box.scrollTop + this.shape.height / 2
    return Math.abs(this.layout.boxes[at + 1] + this.layout.boxes[at + 3] / 2 - middle)
  }

  /** The part of a page in the window, from 0 to 1 each way; null when none of it is. */
  partInView(page: number): { left: number; top: number; right: number; bottom: number } | null {
    const [x, y, width, height] = this.layout.boxes.subarray(page * 4, page * 4 + 4)
    const { scrollLeft, scrollTop } = this.box
    const part = {
      left: clamp((scrollLeft - x) / width, 0, 1),
      top: clamp((scrollTop - y) / height, 0, 1),
      right: clamp((scrollLeft + this.shape.width - x) / width, 0, 1),
      bottom: clamp((scrollTop + this.shape.height - y) / height, 0, 1),
    }
    return part.right > part.left && part.bottom > part.top ? part : null
  }

  /** Takes new room, keeping what is in the middle where it is. */
  setShape(shape: StageShape): void {
    const home = this.atHome()
    const atTop = this.box.scrollTop < 2 && this.scale >= 1
    const spot = this.spot(this.shape.width / 2, this.shape.height / 2)
    this.shape = shape
    this.sizes = pageSizes(this.aspects, shape)
    const grid = this.scale < 1 && hasGrid(this.aspects.length, shape)
    if (!this.pinch) this.scale = grid ? this.sizes.lowest : clamp(this.scale, 1, this.sizes.highest)
    if (home) this.goHome()
    // At the very top, a header that comes back pushes the page down instead of covering it.
    else if (atTop) this.put(this.scale, { ...spot, page: 0, down: 0 }, shape.width / 2, shape.top)
    else this.put(this.scale, spot, shape.width / 2, shape.height / 2)
    this.settle()
  }

  /** Takes a page's real shape once it is known, keeping what is being read where it is. */
  setAspect(page: number, aspect: number): void {
    if (Math.abs(this.aspects[page] - aspect) < 0.001) return
    const home = this.atHome()
    const middle = this.middle()
    const spot = this.spot(middle.x, middle.y)
    this.aspects[page] = aspect
    this.sizes = pageSizes(this.aspects, this.shape)
    if (home) this.goHome()
    else this.put(this.scale, spot, middle.x, middle.y)
    this.settle()
  }

  /** Zooms to a scale about the middle. */
  zoomTo(scale: number): void {
    const { x, y } = this.middle()
    this.touched = true
    const least = hasGrid(this.aspects.length, this.shape) ? 1 : this.sizes.lowest
    this.glide(clamp(scale, least, this.sizes.highest), this.spot(x, y), x, y)
  }

  /** Lays out every page, or goes back to the one being read. */
  toggleAll(): void {
    if (this.all) return this.open(this.page)
    if (!hasGrid(this.aspects.length, this.shape)) return
    this.touched = true
    this.readingPage = this.page
    const x = this.shape.width / 2
    const y = this.shape.top + 60
    this.glide(this.sizes.lowest, this.spot(x, y), x, y)
  }

  /** Goes to a page, at the size that fits. */
  open(page: number): void {
    const target = clamp(page, 0, this.aspects.length - 1)
    const spot = { page: target, across: 0.5, down: 0 }
    const x = this.shape.width / 2
    const y = this.shape.top + (this.shape.picture || target === 0 ? 0 : 6)
    this.touched = true
    const now = placeOf(this.layout, spot)
    const { clientHeight } = this.box
    const from = {
      x: now.x - this.box.scrollLeft,
      // Only the last stretch of a long way is shown.
      y: clamp(now.y - this.box.scrollTop, -clientHeight, clientHeight * 2),
    }
    this.glide(1, spot, from.x, from.y, x, y)
  }

  /**
   * Brings a place on a page into view, unless it already is or the learner has
   * moved since the document opened.
   * @param down How far down the page it is, from 0 to 1.
   */
  show(page: number, down: number): void {
    if (this.touched) return
    const { y } = placeOf(this.layout, { page, across: 0, down })
    const { top, bottom, height } = this.shape
    const room = height - top - bottom
    const at = y - this.box.scrollTop - top
    if (at > room * 0.08 && at < room * 0.7) return
    this.home = { page, down, share: 1 / 3 }
    this.goHome()
    this.settle()
  }

  /** Whether the learner is still where the document opened. */
  private atHome(): boolean {
    return !this.touched && this.scale === 1
  }

  /** Goes to where the document opens, at once. */
  private goHome(): void {
    const { page, down, share } = this.home
    const { width, height, top, bottom, picture } = this.shape
    const y = top + (height - top - bottom) * share + (picture || page === 0 ? 0 : 6)
    this.put(1, { page, across: 0.5, down }, width / 2, y)
  }

  /** The middle of the room nothing covers. */
  private middle(): { x: number; y: number } {
    const { width, height, top, bottom } = this.shape
    return { x: width / 2, y: top + (height - top - bottom) / 2 }
  }

  /** The spot on a page under a point of the window. */
  private spot(x: number, y: number): PageSpot {
    return spotAt(this.layout, x + this.box.scrollLeft, y + this.box.scrollTop)
  }

  /** Lays the pages out at a scale with a spot held at a point of the window. */
  private put(scale: number, spot: PageSpot, x: number, y: number): void {
    this.scale = scale
    this.layout = layOutPages(this.aspects, this.shape, scale, this.sizes)
    this.sheet.style.width = `${this.layout.width}px`
    this.sheet.style.height = `${this.layout.height}px`
    const to = placeOf(this.layout, spot)
    const left = Math.max(0, to.x - x)
    const top = Math.max(0, to.y - y)
    // Setting a position at all stops a flick that is still carrying on.
    if (Math.abs(this.box.scrollLeft - left) > 0.5) this.box.scrollLeft = left
    if (Math.abs(this.box.scrollTop - top) > 0.5) this.box.scrollTop = top
    this.placed = { left: this.box.scrollLeft, top: this.box.scrollTop }
    this.draw()
  }

  /** Puts each page on the screen where it goes now. */
  private place(page: number): void {
    const held = this.pages.get(page)
    if (!held) return
    const at = page * 4
    const [x, y, width, height] = this.layout.boxes.subarray(at, at + 4)
    const { style } = held.element
    const grown = width / held.width
    style.width = `${held.width}px`
    style.height = `${height / grown}px`
    style.transform = `translate(${x}px, ${y}px)${Math.abs(grown - 1) < 1e-6 ? "" : ` scale(${grown})`}`
    style.setProperty("--grown", String(grown))
    style.setProperty("--page-width", String(held.width))
  }

  /** Moves the pages on the screen, and says so when others are near enough to be on it. */
  private draw(): void {
    const { scrollTop } = this.box
    const near = this.shape.height * 0.75
    const pages = pagesWithin(this.layout, scrollTop - near, scrollTop + this.shape.height + near)
    for (const page of this.pages.keys()) this.place(page)
    this.box.style.setProperty("--spread", String(this.layout.spread))
    this.box.dataset.all = String(this.all)
    if (pages.length !== this.shown.length || pages.some((page, index) => page !== this.shown[index])) {
      this.shown = pages
      this.options.onPages(pages)
    }
    this.options.onState({ page: this.page, all: this.all, scale: this.scale })
  }

  /** Gives the pages their size for good once nothing has moved for a moment. */
  private settle(): void {
    clearTimeout(this.restTimer)
    this.restTimer = setTimeout(() => {
      if (this.pinch || this.moving) return
      for (const [page, held] of this.pages) {
        held.width = this.layout.boxes[page * 4 + 2]
        this.place(page)
      }
      for (const run of [...this.atRest]) run()
    }, REST_MS)
  }

  /** Moves smoothly to a scale, with a spot going from one point of the window to another. */
  private glide(to: number, spot: PageSpot, x: number, y: number, toX = x, toY = y): void {
    cancelAnimationFrame(this.frame)
    const from = this.scale
    const began = performance.now()
    const length = prefersStill() ? 1 : GLIDE_MS
    this.moving = true
    /** Draws one frame. */
    const step = (now: number) => {
      const share = eased(clamp((now - began) / length, 0, 1))
      this.put(from * Math.pow(to / from, share), spot, x + (toX - x) * share, y + (toY - y) * share)
      if (share < 1) this.frame = requestAnimationFrame(step)
      else {
        this.moving = false
        this.settle()
      }
    }
    this.frame = requestAnimationFrame(step)
  }

  /** Two taps, or a double click beside the words: closer, or back to fitting. */
  toggleZoom(x: number, y: number): void {
    const spot = this.spot(x, y)
    this.touched = true
    if (this.all) return this.open(spot.page)
    this.glide(this.scale > 1.05 ? 1 : this.shape.phone ? 2.5 : 2, spot, x, y)
  }

  private pinchStart(x: number, y: number): void {
    cancelAnimationFrame(this.frame)
    clearTimeout(this.restTimer)
    this.touched = true
    this.moving = true
    if (this.scale >= 1) this.readingPage = this.page
    this.pinch = { scale: this.scale, spot: this.spot(x, y), x, y, moved: false }
  }

  private pinchMove(factor: number, x: number, y: number): void {
    const { pinch } = this
    if (!pinch) return
    Object.assign(pinch, { x, y, moved: true })
    cancelAnimationFrame(this.frame)
    // A trackpad can report several times in one frame.
    this.frame = requestAnimationFrame(() =>
      this.put(stretched(pinch.scale * factor, this.sizes), pinch.spot, x, y)
    )
    this.scale = stretched(pinch.scale * factor, this.sizes)
  }

  private pinchEnd(): void {
    const { pinch } = this
    this.pinch = null
    this.moving = false
    if (!pinch) return
    cancelAnimationFrame(this.frame)
    if (pinch.moved) this.put(this.scale, pinch.spot, pinch.x, pinch.y)
    const grid = hasGrid(this.aspects.length, this.shape)
    const to = restingScale(this.scale, pinch.scale, this.sizes, grid)
    if (to === null) this.settle()
    // Pinching in from the grid opens a page. Springing back to reading leaves it where it was.
    else if (to === 1 && grid && pinch.scale < 1) this.open(pinch.spot.page)
    else this.glide(to, pinch.spot, pinch.x, pinch.y)
  }

  /** Follows the learner's own scrolling. */
  private readonly scrolled = (): void => {
    const { scrollLeft, scrollTop } = this.box
    const own = Math.abs(scrollTop - this.placed.top) < 1 && Math.abs(scrollLeft - this.placed.left) < 1
    if (own) return
    this.draw()
    if (this.moving) return
    this.touched = true
    this.options.onScrolled()
    this.settle()
  }
}
