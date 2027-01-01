/**
 * Checks when a conversation scrolls by itself: a message that was sent goes to
 * the top once, its reply is written below it without moving anything, and only
 * the button over the composer follows the end.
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

/** Space the composer takes at the end of the scroller, in pixels. */
const COMPOSER = 100

/** Space left above a message at the top, in pixels. */
const ABOVE = 24

/** Long enough after one message that the next has nothing to do with it, in milliseconds. */
const LATER = 60_000

/** Heights of the messages in a chat with more in it than fits on the screen. */
const LONG = [60, 1_400, 60, 1_400]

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
/** What the clock says, in milliseconds. Drawing a frame moves it on, and so do tests. */
let clock = 0
performance.now = () => clock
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
    /** Draws the next frame at once, so a glide is over by the time it is checked. */
    requestAnimationFrame: (run: () => void) => {
      clock += 16
      run()
    },
    matchMedia: () => ({ matches: false }),
    addEventListener: (name: string, listener: (event: object) => void) => {
      if (name === "keydown") press = (event) => listener({ target: body, ...event })
    },
    removeEventListener: () => {},
  },
  document: { body },
  HTMLElement: FakeElement,
  Node: FakeElement,
  getComputedStyle: () => ({ paddingBottom: "0px", scrollPaddingTop: "auto" }),
  ResizeObserver: class {
    /** Keeps the newest observer's callback; the hook has one at a time. */
    constructor(callback: () => void) {
      resized = callback
    }
    observe() {}
    disconnect() {}
  },
})

/** One message on the page. The learner's have an ID. */
type Block = { id?: string; tall: number }

/**
 * Opens a conversation, read from the top as chats open, on its own or beside a lesson.
 *
 * @param heights - Heights of its messages, the learner's and Blitz's in turn.
 */
function openChat(heights: number[], beside = false) {
  mount()
  let asked = 0
  /** Makes messages of these heights. */
  const blocksOf = (all: number[]): Block[] =>
    all.map((tall, index) => (index % 2 ? { tall } : { id: `question ${(asked += 1)}`, tall }))
  let blocks = blocksOf(heights)
  /** Measures the messages, without the room kept under them. */
  const written = (): number => blocks.reduce((sum, { tall }) => sum + tall, 0)
  const section = {
    style: { minHeight: "" },
    get offsetHeight(): number {
      return Math.max(written(), parseFloat(section.style.minHeight) || 0, scroller.clientHeight - COMPOSER)
    },
    getBoundingClientRect: () => ({ bottom: section.offsetHeight - scroller.scrollTop }),
    lastElementChild: { getBoundingClientRect: () => ({ bottom: written() - scroller.scrollTop }) },
  }
  let position = 0
  const scroller = {
    clientHeight: SCREEN,
    firstElementChild: section,
    /** Says the browser reports where scrolling ends. */
    onscrollend: null,
    /** Where a smooth scroll is going; `land` takes it there. */
    heading: undefined as number | undefined,
    get scrollHeight(): number {
      return section.offsetHeight + COMPOSER
    },
    /** As in a browser, never past the end, even once the end has moved up. */
    get scrollTop(): number {
      position = Math.max(0, Math.min(position, scroller.scrollHeight - scroller.clientHeight))
      return position
    },
    set scrollTop(top: number) {
      position = top
    },
    scrollTo({ top, behavior }: { top: number; behavior?: string }): void {
      // Nothing scrolls while out of sight.
      if (!scroller.clientHeight) return
      scroller.heading = behavior === "smooth" ? top : undefined
      if (behavior !== "smooth") scroller.scrollTop = top
    },
    getBoundingClientRect: () => ({ top: 0, bottom: scroller.clientHeight }),
    /** Finds the learner's messages, which is all it is asked for. */
    querySelectorAll() {
      let above = 0
      return blocks.flatMap(({ id, tall }) => {
        const start = above
        above += tall
        if (!id) return []
        const getBoundingClientRect = () => ({
          top: start - scroller.scrollTop,
          bottom: start + tall - scroller.scrollTop,
        })
        return [{ dataset: { sentMessage: id }, getBoundingClientRect }]
      })
    },
    /** What the hook listens for, by event. */
    listeners: new Map<string, (event: object) => void>(),
    addEventListener(name: string, listener: (event: object) => void) {
      scroller.listeners.set(name, listener)
    },
    removeEventListener(name: string) {
      scroller.listeners.delete(name)
    },
  }
  let latest = "Reply"
  let writing = false
  let follow: ReturnType<typeof useFollowLatest>
  /** Draws the conversation as it now is. */
  const render = (): void => {
    const question = blocks.findLast(({ id }) => id)?.id
    const { result, commit } = draw(() => hook(blocks.length, latest, question, writing, beside))
    follow = result
    follow.scrollerRef.current = scroller as unknown as HTMLDivElement
    commit()
  }
  render()
  return {
    scroller,
    /** Draws it again first, as React does once what is on screen has changed. */
    follow: () => {
      render()
      return follow
    },
    fromEnd: () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight,
    /** Measures how far down the screen the learner's newest message starts. */
    question: () => scroller.querySelectorAll().at(-1)!.getBoundingClientRect().top,
    /** Scrolls as the reader does. */
    scroll: (top: number): void => {
      scroller.scrollTo({ top })
      follow.onScroll()
    },
    /** Carries a smooth scroll part or all of the way, reporting it as the browser does. */
    land: (part = 1): void => {
      const from = scroller.scrollTop
      if (scroller.heading === undefined) return
      scroller.scrollTop = from + (scroller.heading - from) * part
      follow.onScroll()
      if (part < 1) return
      scroller.heading = undefined
      follow.onScrollEnd()
    },
    /** Adds a message of the learner's and the reply started for it. */
    add: (tall = 60): void => {
      blocks.push({ id: `question ${(asked += 1)}`, tall }, { tall: 30 })
      writing = true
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
    /** Makes the last message taller without changing its text, as thoughts do. */
    grow: (tall: number): void => {
      blocks.at(-1)!.tall += tall
      resized()
    },
    /** Grows the reply being written by this height. */
    write: (tall: number): void => {
      latest += " more"
      blocks.at(-1)!.tall += tall
      render()
    },
    /** Changes the height of the window, or puts the chat out of sight with 0. */
    resize: (tall: number): void => {
      scroller.clientHeight = tall
      resized()
    },
    /** Shows another chat, which is empty while it loads. */
    load: (next: number[]): void => {
      blocks = []
      latest = ""
      render()
      follow.onScroll()
      blocks = blocksOf(next)
      latest = "Another reply"
      render()
    },
  }
}

/** Opens a long chat where a message was just sent and its reply is being written. */
function askedChat(beside = false) {
  const chat = openChat(LONG, beside)
  chat.follow().followSent()
  chat.add()
  return chat
}

/** Opens one whose reply has outgrown the screen and is followed from its end. */
function followedChat(beside = false) {
  const chat = askedChat(beside)
  chat.write(900)
  chat.follow().scrollToLatest()
  return chat
}

/** Runs something with each frame held back until it is drawn, telling the hook of scrolling after each. */
function frameByFrame(chat: ReturnType<typeof openChat>, run: (draws: (count: number) => void) => void): void {
  const { requestAnimationFrame } = window
  const frames: FrameRequestCallback[] = []
  window.requestAnimationFrame = (next) => frames.push(next)
  try {
    run((count) => {
      for (let frame = 0; frame < count; frame += 1) {
        clock += 16
        frames.shift()?.(clock)
        chat.follow().onScroll()
      }
    })
  } finally {
    window.requestAnimationFrame = requestAnimationFrame
  }
}

test("a sent message goes to the top from anywhere, whichever arrives first", () => {
  const before = openChat(LONG)
  before.scroll(300)
  before.follow().followSent()
  before.add()
  assert.equal(before.question(), ABOVE)

  clock += LATER
  const after = openChat(LONG)
  after.scroll(300)
  after.add()
  assert.equal(after.scroller.scrollTop, 300)
  after.follow().followSent()
  assert.equal(after.question(), ABOVE)
})

test("nothing moves while its reply is thought about, written and finished", () => {
  const chat = askedChat()
  const { scrollTop } = chat.scroller
  chat.grow(300)
  chat.write(100)
  assert.equal(chat.follow().scrolledUp, false)
  chat.write(900)
  chat.grow(100)
  assert.equal(chat.follow().scrolledUp, true)
  chat.finish()
  chat.grow(400)
  assert.equal(chat.scroller.scrollTop, scrollTop)
  assert.equal(chat.question(), ABOVE)
})

test("a short reply keeps the room under its question, which the next one takes over", () => {
  const chat = askedChat()
  chat.finish()
  assert.equal(chat.question(), ABOVE)
  assert.equal(chat.follow().scrolledUp, false)
  const { scrollHeight } = chat.scroller
  clock += LATER
  chat.follow().followSent()
  chat.add()
  assert.equal(chat.question(), ABOVE)
  assert.equal(chat.scroller.scrollHeight, scrollHeight + 90)
})

test("a question too long for the screen leaves its reply in view", () => {
  const chat = openChat(LONG)
  chat.follow().followSent()
  chat.add(1_000)
  assert.equal(chat.question() + 1_000, SCREEN * 0.4)
})

test("a message that wasn't just sent from here leaves someone reading where they are", () => {
  const chat = askedChat()
  chat.write(1_200)
  const { scrollTop } = chat.scroller
  clock += LATER
  chat.finish()
  chat.add()
  assert.equal(chat.scroller.scrollTop, scrollTop)
  assert.equal(chat.follow().scrolledUp, true)
})

test("a message that wasn't just sent from here goes to the top for someone who has read it all", () => {
  const chat = askedChat()
  chat.write(100)
  clock += LATER
  chat.finish()
  chat.add()
  assert.equal(chat.question(), ABOVE)
})

test("only the button over the composer follows the end, until the reader scrolls up", () => {
  const chat = askedChat()
  chat.write(900)
  // Getting to the end by themselves is still reading.
  chat.scroll(99_999)
  chat.write(300)
  assert.equal(chat.fromEnd(), 300)

  chat.follow().scrollToLatest()
  assert.equal(chat.fromEnd(), 0)
  chat.write(400)
  chat.grow(200)
  assert.equal(chat.fromEnd(), 0)

  const reading = chat.scroller.scrollTop - 200
  chat.scroll(reading)
  chat.write(400)
  chat.write(50)
  assert.equal(chat.scroller.scrollTop, reading)
  chat.follow().scrollToLatest()
  chat.write(50)
  assert.equal(chat.fromEnd(), 0)
})

test("the next question stops following the end", () => {
  const chat = followedChat()
  clock += LATER
  chat.follow().followSent()
  chat.add()
  chat.write(1_500)
  assert.equal(chat.question(), ABOVE)
})

test("a question is glided to over several frames, which scrolling either way stops", () => {
  for (const deltaY of [-3, 3]) {
    const chat = openChat(LONG)
    chat.scroll(99_999)
    frameByFrame(chat, (draws) => {
      chat.follow().followSent()
      chat.add()
      assert.equal(chat.follow().isFollowing(), true)
      draws(5)
      const partWay = chat.question()
      assert.ok(partWay > ABOVE && partWay < SCREEN)
      chat.scroller.listeners.get("wheel")!({ deltaY })
      draws(5)
      assert.equal(chat.question(), partWay)
      assert.equal(chat.follow().isFollowing(), false)
    })
  }
})

test("typing the next message doesn't stop the glide to this one", () => {
  const chat = openChat(LONG)
  frameByFrame(chat, (draws) => {
    chat.follow().followSent()
    chat.add()
    draws(5)
    press({ key: " ", target: new FakeElement(true) })
    press({ key: "ArrowUp", target: new FakeElement(true) })
    draws(300)
    assert.equal(chat.question(), ABOVE)
  })
})

test("a key that scrolls up stops following, but not one pressed while typing", () => {
  const chat = followedChat()
  press({ key: "ArrowUp", target: new FakeElement(true) })
  press({ key: " " })
  chat.write(100)
  assert.equal(chat.fromEnd(), 0)
  for (const key of [{ key: "ArrowUp" }, { key: "PageUp" }, { key: " ", shiftKey: true }]) {
    press(key)
    const { scrollTop } = chat.scroller
    chat.write(100)
    assert.equal(chat.scroller.scrollTop, scrollTop, key.key)
    chat.follow().scrollToLatest()
    chat.write(100)
    assert.equal(chat.fromEnd(), 0)
  }
})

test("a key that scrolls the lesson beside a chat doesn't stop the chat following", () => {
  const chat = followedChat(true)
  press({ key: "PageUp" })
  chat.write(100)
  assert.equal(chat.fromEnd(), 0)
})

test("a jump to an earlier message isn't pulled back by a reply being written", () => {
  const chat = followedChat()
  assert.equal(chat.follow().jumpTo(500), 500)
  chat.land(0.01)
  chat.write(400)
  assert.equal(chat.scroller.heading, 500)
  chat.land()
  chat.write(400)
  chat.grow(300)
  assert.equal(chat.scroller.scrollTop, 500)
  assert.equal(chat.follow().isJumping(), false)
})

test("the end of following a reply, reported just after a jump sets off, doesn't end the jump", () => {
  const chat = openChat(LONG)
  chat.scroll(99_999)
  chat.follow().jumpTo(500)
  chat.follow().onScrollEnd()
  assert.equal(chat.follow().isJumping(), true)
  chat.land()
  assert.equal(chat.follow().isJumping(), false)
})

test("a jump cut off by the chat going out of sight is over", () => {
  const chat = openChat(LONG)
  chat.follow().jumpTo(900)
  chat.land(0.5)
  chat.resize(0)
  chat.resize(SCREEN)
  assert.equal(chat.follow().isJumping(), false)
})

test("a jump goes no further than the end, and one to where the chat is already isn't one", () => {
  const chat = openChat(LONG)
  const end = chat.scroller.scrollHeight - SCREEN
  assert.equal(chat.follow().jumpTo(99_999), end)
  chat.land()
  chat.follow().jumpTo(end)
  assert.equal(chat.follow().isJumping(), false)
})

test("sending a message during a jump goes to the message", () => {
  const chat = openChat(LONG)
  chat.follow().jumpTo(900)
  chat.land(0.5)
  chat.follow().followSent()
  chat.add()
  assert.equal(chat.question(), ABOVE)
})

test("opening something in a message while following keeps it in place", () => {
  const chat = followedChat()
  const opener = { getAttribute: () => "true" }
  chat.follow().onMessageClick({ target: { closest: () => opener } } as never)
  const { scrollTop } = chat.scroller
  chat.write(300)
  assert.equal(chat.scroller.scrollTop, scrollTop)
})

test("another chat opens at its top with no room left over, and a new one shows what was just sent", () => {
  const chat = askedChat()
  chat.follow().stopFollowing()
  chat.load([60, 100])
  assert.equal(chat.scroller.scrollTop, 0)
  assert.equal(chat.fromEnd(), 0)

  clock += LATER
  chat.follow().followSent()
  chat.load([60, 2_000])
  assert.equal(chat.scroller.scrollTop, 0)
  assert.equal(chat.follow().scrolledUp, true)
})

test("a message sent just after opening a chat goes to the top, not the one before it", () => {
  const chat = openChat([60, 30])
  chat.follow().stopFollowing()
  chat.load(LONG)
  chat.follow().followSent()
  chat.add()
  assert.equal(chat.question(), ABOVE)
})

test("something growing in a finished chat doesn't move the reader, then or later", () => {
  const chat = openChat(LONG)
  chat.follow().scrollToLatest()
  const { scrollTop } = chat.scroller
  chat.grow(1_200)
  assert.equal(chat.scroller.scrollTop, scrollTop)

  // Nor when the chat is hidden and shown again, or its last reply is carried on.
  chat.scroll(scrollTop - 300)
  chat.resize(0)
  chat.resize(SCREEN)
  assert.equal(chat.scroller.scrollTop, scrollTop - 300)
  chat.resume()
  chat.write(400)
  assert.equal(chat.scroller.scrollTop, scrollTop - 300)
})

test("a chat back in sight shows a message sent meanwhile, or stays where it was", () => {
  const sent = openChat(LONG)
  sent.scroll(300)
  sent.resize(0)
  sent.follow().followSent()
  sent.add()
  sent.finish()
  sent.resize(SCREEN)
  assert.equal(sent.question(), ABOVE)

  const reading = openChat(LONG)
  reading.scroll(300)
  reading.resize(0)
  reading.follow().onScroll()
  reading.resize(SCREEN)
  reading.write(400)
  assert.equal(reading.scroller.scrollTop, 300)
})

test("the question is still at the top after the window gets shorter and taller again", () => {
  const chat = askedChat()
  chat.resize(SCREEN - 200)
  chat.resize(SCREEN + 100)
  assert.equal(chat.question(), ABOVE)
})
