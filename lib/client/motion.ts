/**
 * The timing every moving part of Blitz shares, and the few things CSS can't
 * do on its own: moving something from where it was to where it is now, and
 * remembering that place across a page change.
 *
 * The curve is also Tailwind's `ease-out` (`app/globals.css`), so classes and
 * scripts move alike. Everything here does nothing for people who ask for
 * reduced motion, which leaves the page in its finished state.
 */

/** Quick off the mark with a long, soft stop. Matches `--ease-out`. */
export const EASE_OUT = "cubic-bezier(0.22, 1, 0.36, 1)"

/** How long a place is remembered after what stood there has gone, in milliseconds. */
const FRESH_MS = 700

/** Where something was on the screen. */
type Place = { left: number; top: number; width: number; height: number; fontSize: number; at: number }

/**
 * How something moves. `travel` sizes it by its text, for words that may wrap
 * differently, and `scale` by its width, for icons. `stretch` moves its four
 * edges instead, so a rounded background keeps its corners; the element must be
 * absolutely positioned to its parent's edges.
 */
export type CarryStyle = "travel" | "scale" | "stretch"

/** Places left behind by things that have just gone, by the name they were carried under. */
const places = new Map<string, Place>()

/** The move each element is making, so measuring it again doesn't measure it part way. */
const carrying = new WeakMap<HTMLElement, Animation>()

/** Whether the reader has asked for less motion. True where there is no browser to ask. */
export function prefersStill(): boolean {
  return typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches
}

/**
 * Plays keyframes on an element with the shared curve.
 * @returns The animation, or nothing when motion is off or the browser can't play it.
 */
export function play(
  element: Element,
  frames: Keyframe[],
  { duration = 420, easing = EASE_OUT, delay = 0 }: { duration?: number; easing?: string; delay?: number } = {}
): Animation | undefined {
  if (prefersStill() || typeof element.animate !== "function") return undefined
  return element.animate(frames, { duration, easing, delay, fill: "backwards" })
}

/**
 * Remembers where an element is, for whatever next takes the same name.
 * Something that isn't on the screen leaves no place behind.
 */
export function rememberPlace(name: string, element: HTMLElement): void {
  const { left, top, width, height } = element.getBoundingClientRect()
  if (!width || !height || top > window.innerHeight || top + height < 0) return
  places.set(name, {
    left,
    top,
    width,
    height,
    fontSize: parseFloat(getComputedStyle(element).fontSize) || 16,
    at: performance.now(),
  })
}

/** Everything on screen that will be carried somewhere, by element. */
const carriable = new Map<HTMLElement, string>()

/**
 * Lists something that will be carried once it goes.
 * @returns Takes it off the list.
 */
export function listCarriable(name: string, element: HTMLElement): () => void {
  carriable.set(element, name)
  return () => void carriable.delete(element)
}

/**
 * Remembers where everything is just before a change that shows one kept panel
 * in place of another. By the time each part is told it is going, the new panel
 * can already have pushed the old one down the page.
 */
export function rememberEverything(): void {
  for (const [element, name] of carriable) rememberPlace(name, element)
}

/** Takes a remembered place, unless it is too old to have anything to do with what is here now. */
function takePlace(name: string): Place | undefined {
  const place = places.get(name)
  places.delete(name)
  return place && performance.now() - place.at < FRESH_MS ? place : undefined
}

/**
 * Moves an element from the last place its name was seen to where it is now.
 * Does nothing when the name hasn't just been seen anywhere.
 */
export function carryFrom(name: string, element: HTMLElement, how: CarryStyle): void {
  carrying.get(element)?.cancel()
  const from = takePlace(name)
  if (!from) return
  const to = element.getBoundingClientRect()
  if (!to.width || !to.height) return
  const x = from.left - to.left
  const y = from.top - to.top
  let animation: Animation | undefined
  if (how === "stretch") {
    const right = to.right - (from.left + from.width)
    const bottom = to.bottom - (from.top + from.height)
    if (Math.max(Math.abs(x), Math.abs(y), Math.abs(right), Math.abs(bottom)) < 1) return
    animation = play(element, [
      { left: `${x}px`, top: `${y}px`, right: `${right}px`, bottom: `${bottom}px` },
      { left: "0px", top: "0px", right: "0px", bottom: "0px" },
    ])
  } else {
    const size =
      how === "scale"
        ? from.width / to.width
        : from.fontSize / (parseFloat(getComputedStyle(element).fontSize) || 16)
    if (Math.abs(x) < 1 && Math.abs(y) < 1 && Math.abs(size - 1) < 0.01) return
    animation = play(
      element,
      [
        { transformOrigin: "0 0", transform: `translate(${x}px, ${y}px) scale(${size})` },
        { transformOrigin: "0 0", transform: "none" },
      ],
      { duration: 480 }
    )
  }
  if (animation) carrying.set(element, animation)
}
