/**
 * Checks that the line being read keeps its height while the page around it
 * changes, and that holding it never gets in the way of scrolling. A stand-in
 * for the page is used, since no test DOM works out where things are.
 */

import assert from "node:assert/strict"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"

const root = fileURLToPath(new URL("..", import.meta.url))

/** Height of the page on screen, in pixels. */
const SCREEN = 600

/** Bundles the module, whose import of another has no file extension for Node to follow. */
async function loadHold() {
  const { outputFiles } = await build({
    entryPoints: [path.join(root, "lib/client/hold-line.ts")],
    bundle: true,
    format: "esm",
    write: false,
    platform: "node",
    alias: { "@": root },
    // Only a test for places to type in comes from there, and it doesn't use React.
    external: ["react"],
  })
  const code = outputFiles[0]!.text.replaceAll(/from "react"/g, `from "${import.meta.resolve("react")}"`)
  return (await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`)) as {
    holdLine: (area: HTMLElement, ms: number) => () => void
    letLineGo: (scroller: HTMLElement) => void
  }
}

const { holdLine, letLineGo } = await loadHold()

/** What is waiting for the next frame. */
let waiting: ((now: number) => void) | undefined
let clock = 0
performance.now = () => clock
/** What listens for keys on the whole page. */
let onKey: ((event: object) => void) | undefined

/** An element with a place on the page, as far as holding a line looks. */
class FakeElement {
  parentElement: FakeElement | null = null
  isConnected = true
  isContentEditable = false
  /** Whether it is somewhere to type. */
  field = false
  style = { overflowAnchor: "" }
  scrollHeight = 0
  clientHeight = 0
  overflowY = "visible"
  listeners = new Map<string, () => void>()
  box = (): { left: number; top: number; bottom: number; width: number; height: number } => ({
    left: 0,
    top: 0,
    bottom: SCREEN,
    width: 800,
    height: SCREEN,
  })
  getBoundingClientRect() {
    return this.box()
  }
  contains(other: FakeElement | null): boolean {
    return other !== null && (other === this || this.contains(other.parentElement))
  }
  closest() {
    return this.field ? this : null
  }
  addEventListener(name: string, listener: () => void) {
    this.listeners.set(name, listener)
  }
  removeEventListener(name: string) {
    this.listeners.delete(name)
  }
}

const body = new FakeElement()
/** What is behind a point of the page, from the front. */
let there: FakeElement[] = []
Object.assign(globalThis, {
  HTMLElement: FakeElement,
  getComputedStyle: (element: FakeElement) => ({ overflowY: element.overflowY, position: "static" }),
  document: { activeElement: body, body, elementsFromPoint: () => there },
  window: {
    requestAnimationFrame: (run: (now: number) => void) => {
      waiting = run
      return 1
    },
    cancelAnimationFrame: () => (waiting = undefined),
    addEventListener: (_: string, listener: (event: object) => void) => (onKey = listener),
    removeEventListener: () => (onKey = undefined),
  },
})

/** Opens a page 3,000 pixels long, read from 300 down, with a line 400 into it. */
function openPage() {
  const scroller = new FakeElement() as FakeElement & { scrollTop: number }
  Object.assign(scroller, { scrollHeight: 3_000, clientHeight: SCREEN, overflowY: "auto", scrollTop: 300 })
  const line = new FakeElement()
  line.parentElement = scroller
  /** What is above the line. */
  let above = 400
  line.box = () => {
    const top = above - scroller.scrollTop
    return { left: 0, top, bottom: top + 30, width: 800, height: 30 }
  }
  there = [line, scroller]
  clock = 0
  return {
    scroller,
    line,
    area: scroller as unknown as HTMLElement,
    /** Makes what is above the line this much taller. */
    wrap: (tall: number): void => {
      above += tall
      scroller.scrollHeight += tall
    },
    /** Draws the next frame. */
    frame: (): void => {
      clock += 16
      const run = waiting
      waiting = undefined
      run?.(clock)
    },
  }
}

test("the line stays where it is while what is above it changes height, until the time is up", () => {
  const page = openPage()
  holdLine(page.area, 100)
  for (const tall of [40, 80, -30]) {
    page.wrap(tall)
    page.frame()
    assert.equal(page.line.box().top, 100)
  }
  assert.equal(page.scroller.style.overflowAnchor, "none")
  clock = 200
  page.frame()
  assert.equal(page.scroller.style.overflowAnchor, "")
  page.wrap(50)
  page.frame()
  assert.equal(page.line.box().top, 150)
})

test("a line behind a pane that is opening over the page is found", () => {
  const page = openPage()
  there = [new FakeElement(), ...there]
  holdLine(page.area, 100)
  page.wrap(60)
  page.frame()
  assert.equal(page.line.box().top, 100)
})

test("scrolling that was already under way carries on", () => {
  const page = openPage()
  holdLine(page.area, 100)
  for (let frame = 0; frame < 3; frame += 1) {
    page.scroller.scrollTop += 40
    page.frame()
  }
  assert.equal(page.scroller.scrollTop, 420)
  assert.equal(waiting, undefined)
})

test("the browser moving up because the page got shorter isn't the reader", () => {
  const page = openPage()
  page.scroller.scrollTop = 2_400
  page.wrap(2_100)
  page.scroller.scrollHeight = 3_000
  holdLine(page.area, 100)
  // 100 pixels go from above the line, so the end is 100 further up.
  page.wrap(-100)
  page.scroller.scrollTop = 2_300
  page.frame()
  assert.notEqual(waiting, undefined)
  assert.equal(page.line.box().top, 100)
})

test("a key that scrolls lets go with nothing in focus, but typing doesn't", () => {
  const page = openPage()
  holdLine(page.area, 100)
  const field = new FakeElement()
  field.field = true
  onKey!({ key: "ArrowDown", target: field })
  onKey!({ key: "a", target: body })
  assert.notEqual(waiting, undefined)
  onKey!({ key: "PageDown", target: body })
  assert.equal(waiting, undefined)
  assert.equal(onKey, undefined)
})

test("a script that is about to scroll can let go", () => {
  const page = openPage()
  holdLine(page.area, 100)
  letLineGo(page.area)
  page.scroller.scrollTop = 900
  page.frame()
  assert.equal(page.scroller.scrollTop, 900)
  assert.equal(page.scroller.style.overflowAnchor, "")
})
