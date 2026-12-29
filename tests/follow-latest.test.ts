/**
 * Checks when a conversation follows its newest message, so that sending one
 * from further up, or one too tall for the screen, can't leave it out of sight
 * again, and reading further up is never interrupted.
 *
 * The real hook runs against a stand-in for the scroller and for the four React
 * hooks it uses, since following depends on heights that no test DOM works out.
 */

import assert from "node:assert/strict"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"

import type { useFollowLatest } from "../components/chat/use-follow-latest.ts"

const root = fileURLToPath(new URL("..", import.meta.url))

/** Height of the conversation on screen, in pixels. */
const SCREEN = 600

/** Enough of React for one hook: values kept between draws, and effects run when their inputs change. */
const REACT = `
  let slots = [], at = 0, effects = []
  const changed = (a, b) => !a || a.some((value, index) => !Object.is(value, b[index]))
  const slot = (make) => (slots[at] ??= make(), slots[at++])
  export const useRef = (current) => slot(() => ({ current }))
  export const useState = (first) => {
    const own = slot(() => ({ value: first }))
    return [own.value, (next) => { own.value = next }]
  }
  export const useCallback = (run, deps) => {
    const own = slot(() => ({}))
    if (changed(own.deps, deps)) Object.assign(own, { run, deps })
    return own.run
  }
  export const useLayoutEffect = (run, deps) => {
    const own = slot(() => ({}))
    if (changed(own.deps, deps)) effects.push(run)
    own.deps = deps
  }
  export const useEffect = useLayoutEffect
  export const mount = () => { slots = [] }
  export const draw = (hook) => {
    at = 0; effects = []
    const result = hook()
    return { result, commit: () => effects.forEach((run) => run()) }
  }
`

/** Bundles the hook with the stand-in for React. */
async function loadHook() {
  const { outputFiles } = await build({
    stdin: {
      contents: `export { useFollowLatest } from "@/components/chat/use-follow-latest"
        export { draw, mount } from "react"`,
      resolveDir: root,
    },
    bundle: true,
    format: "esm",
    write: false,
    alias: { "@": path.join(root, ".") },
    plugins: [
      {
        name: "react-stand-in",
        setup(builder) {
          builder.onResolve({ filter: /^react$/ }, () => ({ path: "react", namespace: "stand-in" }))
          builder.onLoad({ filter: /.*/, namespace: "stand-in" }, () => ({ contents: REACT }))
        },
      },
    ],
  })
  return (await import(
    `data:text/javascript;base64,${Buffer.from(outputFiles[0]!.contents).toString("base64")}`
  )) as {
    useFollowLatest: typeof useFollowLatest
    mount: () => void
    draw: <Result>(hook: () => Result) => { result: Result; commit: () => void }
  }
}

const { useFollowLatest: hook, draw, mount } = await loadHook()
/** Reports a change of size to the hook, as the browser does after laying the page out. */
let resized = (): void => {}
/** Presses a key with nothing in focus, or in what was given. */
let press = (_: { key: string; shiftKey?: boolean; target?: object }): void => {}
/** An element, as far as finding where a key was pressed goes. */
class FakeElement {
  isContentEditable = false
  field: boolean
  /** @param field Whether it is somewhere to type. */
  constructor(field: boolean) {
    this.field = field
  }
  /** Finds itself when it is a field, which is all it is asked. */
  closest() {
    return this.field ? this : null
  }
}
const body = new FakeElement(false)
Object.assign(globalThis, {
  window: {
    requestAnimationFrame: (run: () => void) => run(),
    matchMedia: () => ({ matches: false }),
    addEventListener: (name: string, listener: (event: object) => void) => {
      if (name === "keydown") press = (event) => listener({ target: body, ...event })
    },
    removeEventListener: () => {},
  },
  document: { body },
  HTMLElement: FakeElement,
  Node: FakeElement,
  ResizeObserver: class {
    /** Keeps the newest observer's callback; the hook has one at a time. */
    constructor(callback: () => void) {
      resized = callback
    }
    observe() {}
    disconnect() {}
  },
})

/** Opens a conversation of a given height, read from the top as chats open, on its own or beside a lesson. */
function openChat(height: number, beside = false) {
  mount()
  const scroller = {
    scrollTop: 0,
    scrollHeight: height,
    clientHeight: SCREEN,
    /** Says the browser reports where scrolling ends. */
    onscrollend: null,
    /** Where a smooth scroll is going; `glide` takes it there. */
    heading: undefined as number | undefined,
    /** Moves as a browser does, no further than the end. */
    scrollTo({ top, behavior }: { top: number; behavior?: string }) {
      const target = Math.max(0, Math.min(top, this.scrollHeight - this.clientHeight))
      this.heading = behavior === "smooth" ? target : undefined
      if (behavior !== "smooth") this.scrollTop = target
    },
    /** What the hook listens for, by event. */
    listeners: new Map<string, (event: object) => void>(),
    addEventListener(name: string, listener: (event: object) => void) {
      this.listeners.set(name, listener)
    },
    removeEventListener(name: string) {
      this.listeners.delete(name)
    },
  }
  let count = 4
  let latest = "Reply"
  let writing = false
  let follow: ReturnType<typeof useFollowLatest>
  /** Draws the conversation as it now is. */
  const render = (): void => {
    const { result, commit } = draw(() => hook(count, latest, writing, beside))
    follow = result
    follow.scrollerRef.current = scroller as unknown as HTMLDivElement
    commit()
  }
  render()
  return {
    scroller,
    follow: () => follow,
    fromEnd: () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight,
    /** Scrolls as the reader does. */
    scroll: (top: number): void => {
      scroller.scrollTo({ top })
      follow.onScroll()
    },
    /** Carries a smooth scroll part or all of the way, reporting it as the browser does. */
    glide: (part = 1): void => {
      const from = scroller.scrollTop
      if (scroller.heading === undefined) return
      scroller.scrollTop = from + (scroller.heading - from) * part
      follow.onScroll()
      if (part < 1) return
      scroller.heading = undefined
      follow.onScrollEnd()
    },
    /** Adds a message and the reply started for it, of this height together. */
    add: (tall: number): void => {
      count += 2
      writing = true
      scroller.scrollHeight += tall
      render()
    },
    /** Ends the reply being written. */
    finish: (): void => {
      writing = false
      render()
    },
    /** Carries the last reply on, without a new message. */
    resume: (): void => {
      writing = true
      render()
    },
    /** Makes a message taller without changing its text, as thoughts do. */
    grow: (tall: number): void => {
      scroller.scrollHeight += tall
      resized()
    },
    /** Puts the chat out of sight, or brings it back. */
    show: (shown: boolean): void => {
      scroller.clientHeight = shown ? SCREEN : 0
      resized()
    },
    /** Grows the reply being written by this height. */
    write: (tall: number): void => {
      latest += " more"
      scroller.scrollHeight += tall
      render()
    },
    /** Shows another chat, which is empty while it loads. */
    load: (tall: number): void => {
      count = 0
      latest = ""
      scroller.scrollHeight = SCREEN
      scroller.scrollTop = 0
      render()
      follow.onScroll()
      count = 6
      latest = "Another reply"
      scroller.scrollHeight = tall
      render()
    },
  }
}

test("a sent message comes into view from further up, whichever arrives first", () => {
  const before = openChat(3_000)
  before.scroll(300)
  before.follow().followSent()
  before.add(900)
  assert.equal(before.fromEnd(), 0)

  const after = openChat(3_000)
  after.scroll(300)
  after.add(900)
  assert.equal(after.scroller.scrollTop, 300)
  after.follow().followSent()
  assert.equal(after.fromEnd(), 0)
})

test("someone at the end follows messages and replies taller than the margin", () => {
  const chat = openChat(3_000)
  chat.scroll(9_999)
  chat.add(900)
  assert.equal(chat.fromEnd(), 0)
  chat.write(400)
  assert.equal(chat.fromEnd(), 0)
})

test("scrolling up while a reply is written stops following until the end is reached again", () => {
  const chat = openChat(3_000)
  chat.follow().followSent()
  chat.add(200)
  chat.scroll(1_800)
  chat.write(400)
  chat.write(50)
  assert.equal(chat.scroller.scrollTop, 1_800)
  chat.scroll(2_500)
  chat.write(50)
  assert.equal(chat.scroller.scrollTop, 2_500)
  chat.scroll(9_999)
  chat.write(400)
  assert.equal(chat.fromEnd(), 0)
})

test("new content is glided to over several frames, which the reader can stop", () => {
  const { requestAnimationFrame } = window
  const frames: (() => void)[] = []
  /** Lets the browser draw this many frames, telling the hook about the scrolling as it does. */
  const draws = (count: number): void => {
    for (let frame = 0; frame < count; frame += 1) {
      frames.shift()?.()
      chat.follow().onScroll()
    }
  }
  window.requestAnimationFrame = (run) => frames.push(run as () => void)
  const chat = openChat(3_000)
  try {
    chat.scroll(9_999)
    chat.add(300)
    assert.equal(chat.fromEnd(), 300)
    draws(4)
    assert.ok(chat.fromEnd() < 300 && chat.fromEnd() > 0)
    // More arrives on the way, and the same glide goes on to it.
    chat.write(100)
    assert.equal(frames.length, 1)
    assert.equal(chat.follow().scrolledUp, false)
    draws(200)
    assert.equal(chat.fromEnd(), 0)

    chat.write(300)
    draws(4)
    chat.scroller.listeners.get("wheel")!({ deltaY: -3 })
    const { scrollTop } = chat.scroller
    draws(4)
    chat.write(100)
    draws(4)
    assert.equal(chat.scroller.scrollTop, scrollTop)
    // Going on towards the end asks to follow again.
    chat.scroll(9_999)
    chat.write(100)
    draws(200)
    assert.equal(chat.fromEnd(), 0)
  } finally {
    window.requestAnimationFrame = requestAnimationFrame
  }
})

test("a key that scrolls up stops following, but not one pressed while typing", () => {
  const chat = openChat(3_000)
  chat.scroll(9_999)
  chat.add(300)
  press({ key: "ArrowUp", target: new FakeElement(true) })
  press({ key: " " })
  chat.write(100)
  assert.equal(chat.fromEnd(), 0)
  for (const key of [{ key: "ArrowUp" }, { key: "PageUp" }, { key: " ", shiftKey: true }]) {
    press(key)
    const { scrollTop } = chat.scroller
    chat.write(100)
    assert.equal(chat.scroller.scrollTop, scrollTop, key.key)
    chat.scroll(9_999)
    chat.write(100)
    assert.equal(chat.fromEnd(), 0)
  }
})

test("a key that scrolls the lesson beside a chat doesn't stop the chat following", () => {
  const chat = openChat(3_000, true)
  chat.scroll(9_999)
  chat.add(300)
  press({ key: "PageUp" })
  chat.write(100)
  assert.equal(chat.fromEnd(), 0)
})

test("a jump to an earlier message isn't pulled back by a reply being written", () => {
  const chat = openChat(3_000)
  chat.follow().followSent()
  chat.add(200)
  assert.equal(chat.follow().jumpTo(500), 500)
  // The first frames are still by the end, where new content would normally be followed.
  chat.glide(0.01)
  chat.write(400)
  assert.equal(chat.scroller.heading, 500)
  chat.glide()
  chat.write(400)
  chat.grow(300)
  assert.equal(chat.scroller.scrollTop, 500)
  assert.equal(chat.follow().isJumping(), false)
})

test("the end of following a reply, reported just after a jump sets off, doesn't end the jump", () => {
  const chat = openChat(3_000)
  chat.follow().followSent()
  chat.add(200)
  chat.follow().jumpTo(500)
  chat.follow().onScrollEnd()
  assert.equal(chat.follow().isJumping(), true)
  chat.write(400)
  assert.equal(chat.scroller.heading, 500)

  // Nor once the jump has moved a little.
  chat.scroller.scrollTop -= 5
  chat.follow().onScrollEnd()
  chat.write(50)
  assert.equal(chat.scroller.heading, 500)
  chat.glide()
  chat.write(400)
  assert.equal(chat.scroller.scrollTop, 500)
})

test("a jump that lands just short of the end stays there until the reader goes on", () => {
  const chat = openChat(3_000)
  chat.follow().followSent()
  chat.add(200)
  chat.scroll(500)
  const { scrollHeight } = chat.scroller
  const top = scrollHeight - SCREEN - 50
  chat.follow().jumpTo(top)
  chat.glide()
  chat.write(20)
  assert.equal(chat.scroller.scrollTop, top)
  // The same when it was already there.
  chat.follow().jumpTo(top)
  chat.write(20)
  assert.equal(chat.scroller.scrollTop, top)
  chat.scroll(top + 10)
  chat.write(400)
  assert.equal(chat.fromEnd(), 0)
})

test("a jump cut off by the chat going out of sight is over", () => {
  const chat = openChat(3_000)
  chat.follow().jumpTo(900)
  chat.glide(0.5)
  chat.show(false)
  chat.show(true)
  assert.equal(chat.follow().isJumping(), false)
})

test("a jump that lands at the end, or goes nowhere, leaves the reader following", () => {
  const landed = openChat(3_000)
  landed.scroll(300)
  // No further than the end, which is where it says it went.
  assert.equal(landed.follow().jumpTo(2_900), 2_400)
  landed.glide()
  landed.add(900)
  assert.equal(landed.fromEnd(), 0)

  const still = openChat(3_000)
  still.scroll(9_999)
  still.follow().jumpTo(2_400)
  assert.equal(still.follow().isJumping(), false)
  still.add(900)
  assert.equal(still.fromEnd(), 0)
})

test("sending a message during a jump goes to the message", () => {
  const chat = openChat(3_000)
  chat.follow().jumpTo(900)
  chat.glide(0.5)
  chat.follow().followSent()
  chat.add(900)
  assert.equal(chat.fromEnd(), 0)
})

test("opening something in a message at the end keeps it in place", () => {
  const chat = openChat(3_000)
  chat.scroll(9_999)
  chat.scroller.scrollHeight += 500
  chat.follow().onMessageClick()
  const { scrollTop } = chat.scroller
  chat.write(100)
  assert.equal(chat.scroller.scrollTop, scrollTop)
})

test("another chat opens at its top, but one just sent to opens at its end", () => {
  const chat = openChat(3_000)
  chat.scroll(9_999)
  chat.follow().stopFollowing()
  chat.load(3_000)
  assert.equal(chat.scroller.scrollTop, 0)

  chat.follow().followSent()
  chat.load(3_000)
  assert.equal(chat.fromEnd(), 0)
})

test("thoughts are followed as they grow, unless the reader has scrolled up", () => {
  const chat = openChat(3_000)
  chat.follow().followSent()
  chat.add(200)
  chat.grow(1_600)
  assert.equal(chat.fromEnd(), 0)

  // Moving down a little afterwards is still reading, so the reply's first text leaves them there.
  chat.scroll(3_000)
  chat.scroll(3_200)
  chat.grow(400)
  chat.write(100)
  assert.equal(chat.scroller.scrollTop, 3_200)
})

test("something growing in a finished chat doesn't move the reader, then or later", () => {
  const chat = openChat(3_000)
  chat.follow().followSent()
  chat.add(200)
  chat.finish()
  const { scrollTop } = chat.scroller
  chat.grow(1_200)
  assert.equal(chat.scroller.scrollTop, scrollTop)

  // Nor when the chat is hidden and shown again, or its last reply is carried on.
  chat.scroll(scrollTop + 300)
  chat.show(false)
  chat.show(true)
  assert.equal(chat.scroller.scrollTop, scrollTop + 300)
  chat.resume()
  chat.write(400)
  assert.equal(chat.scroller.scrollTop, scrollTop + 300)
})

test("a chat back in sight shows a message sent meanwhile, or stays where it was", () => {
  const sent = openChat(3_000)
  sent.scroll(300)
  sent.show(false)
  // Nothing scrolls while out of sight.
  const { scrollTo } = sent.scroller
  sent.scroller.scrollTo = () => {}
  sent.follow().followSent()
  sent.add(900)
  sent.finish()
  sent.scroller.scrollTo = scrollTo
  sent.show(true)
  assert.equal(sent.fromEnd(), 0)

  const reading = openChat(3_000)
  reading.scroll(300)
  reading.show(false)
  reading.follow().onScroll()
  reading.show(true)
  reading.write(400)
  assert.equal(reading.scroller.scrollTop, 300)
})
