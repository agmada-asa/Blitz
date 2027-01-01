/**
 * Brings a lesson's next section in when it arrives already written: the page
 * glides to its heading while the words on the first screen fade in, a phrase
 * at a time in reading order, and questions and tables rise into place.
 *
 * Nothing waits for it. The section is laid out in full from the first frame,
 * so nothing moves under the reader, and what is further down is already there.
 */

import { EASE_OUT, play, prefersStill } from "./motion.ts"

/** The most words that come in together when nothing in the sentence breaks them up. */
const PHRASE_WORDS = 6

/** When the first phrase starts, how long there is for the last to, and the most between two, in milliseconds. */
const PHRASES_MS = { from: 200, within: 850, step: 48 }

/** How long one phrase, or the heading, takes, in milliseconds. */
const PIECE_MS = 420

/**
 * When the first screen's last phrase has started, in milliseconds. What is
 * still being written waits for that, so nothing comes in before what it follows.
 */
export const SECTION_LANDING_MS = PHRASES_MS.from + PHRASES_MS.within

/** Shown as one piece that rises into place, because it isn't read word by word. */
const CARDS =
  "[data-ask-block], .markdown-code-block, .markdown-table, .markdown-diagram, .markdown-math-display, pre, img, hr"

/** The smallest parts of a line. Markdown puts each word in one while a section arrives. */
const WORDS = ".word-in, .markdown-math, .markdown-math-fallback, a, button"

/** Blocks with a mark of their own, such as a bullet, which comes in with their first words. */
const MARKED = "li, blockquote, aside"

/** Blocks that carry on the line they are in. */
const INLINE = "span, strong, em, del"

/** What comes in together: some words of a line, or one card. */
export type SectionPiece = { elements: Element[]; card: boolean }

/** Whether a phrase ends with this word, as a sentence is naturally broken up. */
export function endsPhrase(word: string, count: number): boolean {
  return count >= PHRASE_WORDS || /[,.;:!?—–]["'”’)]*$/.test(word.trim())
}

/**
 * Splits a drawn section into what comes in together, in reading order.
 * @param body The section's text, drawn with each word in an element of its own.
 */
export function sectionPieces(body: Element): SectionPiece[] {
  const pieces: SectionPiece[] = []
  let words: Element[] = []
  let count = 0
  /** Blocks whose mark is waiting for their first words. */
  let marked: Element[] = []
  const endPhrase = (): void => {
    if (words.length) pieces.push({ elements: words, card: false })
    words = []
    count = 0
  }
  const visit = (parent: Element): void => {
    for (const element of parent.children) {
      if (element.matches(CARDS)) {
        endPhrase()
        pieces.push({ elements: [...marked, element], card: true })
        marked = []
      } else if (element.matches(WORDS)) {
        words.push(...marked, element)
        marked = []
        count += 1
        if (endsPhrase(element.textContent ?? "", count)) endPhrase()
      } else if (element.matches(INLINE)) visit(element)
      else {
        endPhrase()
        if (element.matches(MARKED)) marked.push(element)
        visit(element)
        endPhrase()
      }
    }
  }
  visit(body)
  endPhrase()
  return pieces
}

/** Finds what scrolls an element up and down. */
function scrollerOf(element: Element): HTMLElement | null {
  let parent = element.parentElement
  while (parent && !/auto|scroll/.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement
  return parent
}

/**
 * Plays a section's arrival. Call it from a layout effect, before the section
 * has been painted.
 *
 * @param article The section, with its heading in a `header` and its text in `.chat-markdown`.
 * @returns Stops it and leaves the section as it is.
 */
export function playSection(article: HTMLElement): () => void {
  const playing: (Animation | undefined)[] = []
  const heading = article.querySelector("header")
  if (heading)
    playing.push(
      play(heading, [{ opacity: 0, transform: "translateY(14px)" }, { opacity: 1, transform: "none" }], {
        duration: PIECE_MS,
        delay: 60,
      })
    )
  const body = article.querySelector(".chat-markdown")
  // Below the first screen it is already there by the time anyone gets to it.
  const fold = article.getBoundingClientRect().top + (scrollerOf(article)?.clientHeight ?? window.innerHeight)
  const seen = body
    ? sectionPieces(body).filter(({ elements }) => elements.at(-1)!.getBoundingClientRect().top < fold)
    : []
  const step = Math.min(PHRASES_MS.step, PHRASES_MS.within / Math.max(1, seen.length))
  seen.forEach(({ elements, card }, index) => {
    const delay = PHRASES_MS.from + index * step
    for (const element of elements)
      playing.push(
        card
          ? play(element, [{ opacity: 0, transform: "translateY(12px)" }, { opacity: 1, transform: "none" }], {
              duration: PIECE_MS,
              delay,
              easing: EASE_OUT,
            })
          : play(element, [{ opacity: 0 }, { opacity: 1 }], { duration: PIECE_MS, delay, easing: "ease-out" })
      )
  })
  return () => playing.forEach((animation) => animation?.cancel())
}

/** How long a section takes to arrive, in milliseconds. */
export const SECTION_ARRIVAL_MS = SECTION_LANDING_MS + PIECE_MS

/** The spring the page glides on: a quick start and a soft stop, with no overshoot. */
const SPRING = { stiffness: 95, damping: 19.5 }

/**
 * Moves something on towards where it is going, on that spring.
 * @param from Where it is, and how fast it is moving in a second.
 * @param seconds How long it moves for, which should be a frame.
 */
export function springTowards(
  aim: number,
  { position, speed }: { position: number; speed: number },
  seconds: number
): { position: number; speed: number } {
  const next = speed + (SPRING.stiffness * (aim - position) - SPRING.damping * speed) * seconds
  return { position: position + next * seconds, speed: next }
}

/**
 * How long a page that jumped, under reduced motion, keeps its place, in
 * milliseconds: what is above the section can still change height as it arrives.
 */
const STILL_MS = 400

/** Anything the reader does to scroll for themselves. */
const TAKES_OVER = ["wheel", "touchmove", "pointerdown", "keydown"] as const

/**
 * Glides the page until an element is at its top, or as near as the page goes.
 * While more is being written under it, it carries on until it gets there. It
 * lets go as soon as the reader scrolls, and is there at once under reduced motion.
 *
 * @param growing Whether the page is still getting longer.
 * @returns Stops it where it is.
 */
export function glideToTop(element: HTMLElement, growing: () => boolean = () => false): () => void {
  const scroller = scrollerOf(element)
  if (!scroller) return () => {}
  /** Where the page would be with the element at its top, and how far down it can go. */
  const measure = (): { top: number; end: number } => ({
    top:
      scroller.scrollTop +
      element.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top -
      (parseFloat(getComputedStyle(element).scrollMarginTop) || 0) -
      (parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0),
    end: scroller.scrollHeight - scroller.clientHeight,
  })
  const still = prefersStill()
  const started = performance.now()
  let position = scroller.scrollTop
  let speed = 0
  let last = started
  let frame = 0
  const stop = (): void => {
    window.cancelAnimationFrame(frame)
    for (const event of TAKES_OVER) window.removeEventListener(event, stop)
  }
  /** Moves on by the time that has passed. */
  const move = (now: number): void => {
    const passed = Math.min(0.033, Math.max(0, (now - last) / 1_000))
    last = now
    const { top, end } = measure()
    const aim = Math.max(0, Math.min(top, end))
    ;({ position, speed } = springTowards(aim, { position, speed }, passed))
    if (still || (Math.abs(aim - position) < 0.5 && Math.abs(speed) < 4)) {
      position = aim
      speed = 0
      scroller.scrollTop = aim
      const settled = !still || now - started > STILL_MS
      if (settled && (top <= end || !growing())) return stop()
    } else scroller.scrollTop = position
    frame = window.requestAnimationFrame(move)
  }
  for (const event of TAKES_OVER) window.addEventListener(event, stop, { passive: true })
  if (still) move(started)
  else frame = window.requestAnimationFrame(move)
  return stop
}
