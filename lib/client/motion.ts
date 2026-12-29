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

/** Where something was on the screen, and until when that is worth knowing. */
type Place = {
  left: number
  top: number
  width: number
  height: number
  /** Where its row of choices was, when it was in one. */
  row?: { left: number; top: number }
  fontSize: number
  until: number
}

/** The rows of choices a pill slides along. */
const ROW = '[role="tablist"], [role="group"], nav'

/**
 * How something moves. `travel` sizes it by its text, for words that may wrap
 * differently, and `scale` by its width, for icons. `stretch` moves its four
 * edges instead, so a rounded background keeps its corners; the element must be
 * absolutely positioned to its parent's edges. It moves along its row of
 * choices, wherever the change has put that row on the screen.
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
 * @param keepMs How long it may take for the next one to arrive.
 */
export function rememberPlace(name: string, element: HTMLElement, keepMs = FRESH_MS): void {
  const now = performance.now()
  for (const [old, { until }] of places) if (until < now) places.delete(old)
  const { left, top, width, height } = element.getBoundingClientRect()
  if (!width || !height || top > window.innerHeight || top + height < 0) return
  places.set(name, {
    left,
    top,
    width,
    height,
    row: element.closest(ROW)?.getBoundingClientRect(),
    fontSize: parseFloat(getComputedStyle(element).fontSize) || 16,
    until: now + keepMs,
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
  return place && performance.now() < place.until ? place : undefined
}

/** The name words go by between being sent from the message box and showing in the chat. */
const sentName = (text: string): string => `sent:${text.trim()}`

/** How long a message may take to be saved and still rise from the message box, in milliseconds. */
const SENT_MS = 4_000

/** Remembers where a message was typed as it is sent. */
export function rememberSent(text: string, box: HTMLElement): void {
  rememberPlace(sentName(text), box, SENT_MS)
}

/** Lifts a message that has just been sent out of the message box to its place in the chat. */
export function liftSent(text: string, bubble: HTMLElement): void {
  const from = takePlace(sentName(text))
  if (!from) return
  play(
    bubble,
    [
      { transform: `translateY(${from.top - bubble.getBoundingClientRect().top}px)`, opacity: 0.2 },
      { opacity: 1, offset: 0.4 },
      { transform: "none", opacity: 1 },
    ],
    { duration: 520 }
  )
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
  let x = from.left - to.left
  let y = from.top - to.top
  let animation: Animation | undefined
  if (how === "stretch") {
    // Choosing can move the row itself, as when it makes a centred dialog taller.
    const row = from.row && element.closest(ROW)?.getBoundingClientRect()
    if (from.row && row) {
      x += row.left - from.row.left
      y += row.top - from.row.top
    }
    const right = to.width - from.width - x
    const bottom = to.height - from.height - y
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
