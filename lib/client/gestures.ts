/**
 * Reads the gestures a document viewer is moved with: a pinch on a trackpad or
 * with two fingers, and taps. Scrolling is left to the browser, which does it
 * better than a script can. A viewer gives the element `touch-action: pan-x
 * pan-y`, or the browser would zoom the whole page instead.
 */

/** A point, from the left and top of the element. */
type Point = { x: number; y: number }

/** What to do with a pinch. */
type PinchHandlers = {
  start: (at: Point) => void
  /** @param factor How much bigger than at the start, so 2 is twice the size. */
  move: (factor: number, at: Point) => void
  end: () => void
}

/** Safari's own pinch events, which TypeScript doesn't know. */
type GestureEvent = UIEvent & { scale: number; clientX: number; clientY: number }

/** How long a trackpad has to be still for a pinch to be over. It never says so itself. */
const WHEEL_END_MS = 160

/** How far a finger may drift, and how long it may stay, for a touch to be a tap. */
const TAP_DRIFT = 9
const TAP_MS = 350

/** How soon and how near a second tap has to be. */
const TWICE_MS = 300
const TWICE_DRIFT = 36

/** Finds a place on the screen from the corner of an element. */
function pointIn(element: HTMLElement, x: number, y: number): Point {
  const box = element.getBoundingClientRect()
  return { x: x - box.left, y: y - box.top }
}

/**
 * Moves and zooms a file from something lying over it, such as a button, so the
 * wheel still works after pressing one. Otherwise nothing would move, and a
 * pinch there would zoom the whole app.
 * @param scroller Finds what to move. What is inside it is left alone.
 * @returns Stops passing it on.
 */
export function passWheel(from: HTMLElement, scroller: () => HTMLElement | null): () => void {
  /** Hands one turn of the wheel over. */
  function pass(event: WheelEvent): void {
    const to = scroller()
    if (!to || event.defaultPrevented || to.contains(event.target as Node)) return
    // Sideways is left for a long row of tabs.
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
    event.preventDefault()
    if (event.ctrlKey || event.metaKey) to.dispatchEvent(new WheelEvent("wheel", event))
    else to.scrollBy({ left: event.deltaX, top: event.deltaMode ? event.deltaY * 16 : event.deltaY, behavior: "instant" })
  }
  from.addEventListener("wheel", pass, { passive: false })
  return () => from.removeEventListener("wheel", pass)
}

/**
 * Follows pinches on an element, and turning the wheel with ⌘ or Ctrl held.
 * @returns Stops following.
 */
export function followPinch(element: HTMLElement, { start, move, end }: PinchHandlers): () => void {
  const listening = new AbortController()
  const options = { passive: false, signal: listening.signal } as const

  let wheelEnds: ReturnType<typeof setTimeout> | undefined
  let factor = 1
  /** A trackpad's pinch arrives as a wheel turned with Ctrl held, in every browser but Safari. */
  element.addEventListener(
    "wheel",
    (event) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      const at = pointIn(element, event.clientX, event.clientY)
      if (wheelEnds === undefined) {
        factor = 1
        start(at)
      }
      // A mouse's wheel counts in far larger steps than a trackpad, and some count in lines.
      const turned = event.deltaMode ? event.deltaY * 16 : event.deltaY
      factor *= Math.exp(-Math.min(40, Math.max(-40, turned)) * 0.011)
      move(factor, at)
      clearTimeout(wheelEnds)
      wheelEnds = setTimeout(() => {
        wheelEnds = undefined
        end()
      }, WHEEL_END_MS)
    },
    options
  )

  /** How far apart two fingers were at the start. */
  let apart = 0
  /** Measures two fingers. */
  function measure({ touches }: TouchEvent): { apart: number; at: Point } {
    const [a, b] = [touches[0], touches[1]]
    return {
      apart: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
      at: pointIn(element, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2),
    }
  }
  let overflow = ""
  /** Ends a pinch with two fingers, giving the scrolling back to the browser. */
  function lift(): void {
    if (!apart) return
    apart = 0
    element.style.overflow = overflow
    end()
  }
  element.addEventListener(
    "touchstart",
    (event) => {
      if (event.touches.length !== 2) return lift()
      if (event.cancelable) event.preventDefault()
      const now = measure(event)
      apart = now.apart
      // One finger may be scrolling already, which would go on under the pinch.
      overflow = element.style.overflow
      element.style.overflow = "hidden"
      start(now.at)
    },
    options
  )
  element.addEventListener(
    "touchmove",
    (event) => {
      if (!apart || event.touches.length !== 2) return
      if (event.cancelable) event.preventDefault()
      const now = measure(event)
      move(now.apart / apart, now.at)
    },
    options
  )
  for (const name of ["touchend", "touchcancel"] as const)
    element.addEventListener(name, (event) => event.touches.length < 2 && lift(), options)

  // Safari sends these for a trackpad, and for fingers too, where the touches above are used.
  let pinched: Point | null = null
  const safari = element as unknown as EventTarget
  /** Listens for one of Safari's events. */
  const onGesture = (name: string, run: (event: GestureEvent) => void) =>
    safari.addEventListener(
      name,
      (event) => {
        event.preventDefault()
        run(event as GestureEvent)
      },
      options
    )
  onGesture("gesturestart", (event) => {
    if (apart) return
    pinched = pointIn(element, event.clientX, event.clientY)
    start(pinched)
  })
  onGesture("gesturechange", (event) => pinched && move(event.scale, pinched))
  onGesture("gestureend", () => {
    if (pinched) end()
    pinched = null
  })

  return () => {
    listening.abort()
    clearTimeout(wheelEnds)
    if (apart) element.style.overflow = overflow
  }
}

/** What to do with a tap. */
type TapHandlers = {
  /** One tap of a finger, once it is clear no second one follows. */
  once?: (target: Element) => void
  /** Two taps of a finger. */
  twice?: (at: Point) => void
  /** Whether a tap can be acted on without waiting for a second. */
  atOnce?: () => boolean
}

/** What a finger presses for itself, so a tap on it is nothing else. */
const PRESSABLE = "a[href], button, input, summary, select, textarea, label"

/**
 * Follows taps of a finger on an element. Presses of a mouse are ordinary clicks.
 * @returns Stops following.
 */
export function followTaps(element: HTMLElement, { once, twice, atOnce }: TapHandlers): () => void {
  const listening = new AbortController()
  const { signal } = listening
  let down: { x: number; y: number; at: number } | null = null
  let last: { x: number; y: number; at: number } | null = null
  let waiting: ReturnType<typeof setTimeout> | undefined
  element.addEventListener(
    "touchstart",
    ({ touches }) => {
      down = touches.length === 1 ? { x: touches[0].clientX, y: touches[0].clientY, at: performance.now() } : null
    },
    { passive: true, signal }
  )
  element.addEventListener(
    "touchend",
    (event) => {
      const touch = event.changedTouches[0]
      // Inside a Word document the event names the element that holds it.
      const target = event.composedPath()[0]
      if (!down || !touch || !(target instanceof Element) || target.closest(PRESSABLE)) return
      const now = performance.now()
      if (now - down.at > TAP_MS || Math.hypot(touch.clientX - down.x, touch.clientY - down.y) > TAP_DRIFT) return
      if (atOnce?.()) {
        event.preventDefault()
        once?.(target)
        return
      }
      const second =
        twice && last && now - last.at < TWICE_MS && Math.hypot(touch.clientX - last.x, touch.clientY - last.y) < TWICE_DRIFT
      clearTimeout(waiting)
      if (second) {
        last = null
        event.preventDefault()
        twice(pointIn(element, touch.clientX, touch.clientY))
        return
      }
      last = { x: touch.clientX, y: touch.clientY, at: now }
      // A tap that lets go of selected text does only that.
      const selecting = Boolean(window.getSelection()?.toString())
      waiting = setTimeout(() => {
        last = null
        if (!selecting) once?.(target)
      }, TWICE_MS - 10)
    },
    { passive: false, signal }
  )
  return () => {
    listening.abort()
    clearTimeout(waiting)
  }
}
