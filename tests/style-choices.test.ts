/**
 * Checks the two looks a learner can choose in Settings, the navigation and the
 * panels: each is saved, marked on the page for the stylesheet, follows other
 * tabs, and still applies in this tab when the browser won't save it.
 *
 * The real hooks run in React over a stand-in page and storage.
 */

import assert from "node:assert/strict"
import { createRequire } from "node:module"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"

const root = fileURLToPath(new URL("..", import.meta.url))

/** What the browser has saved, and whether it refuses to read or write. */
const storage = { saved: new Map<string, string>(), blocked: false }
/** What follows the browser's storage event. */
const followers = new Set<(event: { key: string | null }) => void>()
/** The root element's data attributes. */
const dataset: Record<string, string> = {}

/** Throws as a browser that blocks storage does. */
function allowed(): void {
  if (storage.blocked) throw new Error("Storage is blocked")
}

/** An element React can attach an empty root to. */
const element = {
  nodeType: 1,
  nodeName: "DIV",
  tagName: "DIV",
  namespaceURI: "http://www.w3.org/1999/xhtml",
  childNodes: [],
  addEventListener() {},
  removeEventListener() {},
  ownerDocument: {
    nodeType: 9,
    addEventListener() {},
    removeEventListener() {},
    activeElement: null,
    documentElement: { dataset },
  },
}
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => (allowed(), storage.saved.get(key) ?? null),
    setItem: (key: string, value: string) => (allowed(), void storage.saved.set(key, value)),
  },
})
Object.assign(globalThis, {
  document: element.ownerDocument,
  window: Object.assign(globalThis, {
    HTMLIFrameElement: class {},
    addEventListener: (name: string, listener: () => void) => name === "storage" && followers.add(listener),
    removeEventListener: (name: string, listener: () => void) => name === "storage" && followers.delete(listener),
  }),
})

const bundle = await build({
  stdin: {
    contents: `
      import { createElement } from "react"
      import { flushSync } from "react-dom"
      import { createRoot } from "react-dom/client"
      import { renderToString } from "react-dom/server"
      import { setNavigationStyle, useNavigationStyle } from "@/components/navigation-style"
      import { setPanelStyle, usePanelStyle } from "@/components/panel-style"
      export const choices = {
        navigation: { set: setNavigationStyle, use: useNavigationStyle },
        panels: { set: setPanelStyle, use: usePanelStyle },
      }
      export const onServer = (use) => renderToString(createElement(() => use()))
      export const act = (change) => flushSync(change)
      export function mount(container, use, seen) {
        const Screen = () => (seen.push(use()), null)
        const root = createRoot(container)
        flushSync(() => root.render(createElement(Screen)))
        return () => flushSync(() => root.unmount())
      }`,
    resolveDir: root,
    loader: "js",
  },
  bundle: true,
  write: false,
  format: "cjs",
  platform: "node",
  define: { "process.env.NODE_ENV": '"production"' },
  alias: { "@": root },
})
const loaded = { exports: {} as Record<string, unknown> }
new Function("require", "module", "exports", bundle.outputFiles[0]!.text)(
  createRequire(import.meta.url),
  loaded,
  loaded.exports
)
type Choice = { set: (style: string) => void; use: () => string }
const { choices, mount, act, onServer } = loaded.exports as {
  choices: Record<"navigation" | "panels", Choice>
  mount: (container: object, use: () => string, seen: string[]) => () => void
  act: (change: () => void) => void
  onServer: (use: () => string) => string
}

/** Each choice, with where it is saved, the default and the other style. */
const CASES = [
  { name: "navigation", key: "blitz-navigation", standard: "sidebar", other: "menu" },
  { name: "panels", key: "blitz-message-box", standard: "solid", other: "glass" },
] as const

/** Makes a change in another tab and tells this one. */
function inAnotherTab(key: string | null, change: () => void): void {
  change()
  act(() => followers.forEach((listener) => listener({ key })))
}

for (const { name, key, standard, other } of CASES) {
  const { set, use } = choices[name]

  test(`${name}: a choice is saved, marked on the page and shown at once`, () => {
    storage.saved.clear()
    const seen: string[] = []
    const unmount = mount(element, use, seen)
    assert.equal(seen.at(-1), standard)
    act(() => set(other))
    assert.equal(seen.at(-1), other)
    assert.equal(storage.saved.get(key), other)
    assert.equal(dataset[name], other)
    unmount()
    assert.equal(followers.size, 0)

    assert.equal(onServer(use), standard, "the server doesn't know the choice")
    storage.saved.set(key, "something else")
    const unknown: string[] = []
    mount(element, use, unknown)()
    assert.deepEqual(unknown, [standard])
  })

  test(`${name}: a choice made in another tab is followed, and other keys are not`, () => {
    storage.saved.clear()
    const seen: string[] = []
    const unmount = mount(element, use, seen)
    const drawn = seen.length
    inAnotherTab("something-else", () => storage.saved.set(key, other))
    assert.equal(seen.length, drawn)
    inAnotherTab(key, () => undefined)
    assert.equal(seen.at(-1), other)
    assert.equal(dataset[name], other)
    inAnotherTab(null, () => storage.saved.clear())
    assert.equal(seen.at(-1), standard)
    assert.equal(dataset[name], standard)
    unmount()
  })

  test(`${name}: a choice that can't be saved still applies here, until another tab makes one`, () => {
    storage.saved.clear()
    const seen: string[] = []
    const unmount = mount(element, use, seen)
    storage.blocked = true
    act(() => set(other))
    assert.equal(seen.at(-1), other)
    assert.equal(dataset[name], other)
    storage.blocked = false
    assert.equal(storage.saved.has(key), false)
    inAnotherTab(key, () => storage.saved.set(key, standard))
    assert.equal(seen.at(-1), standard)
    unmount()
  })
}

test("one choice doesn't touch the other", () => {
  storage.saved.clear()
  act(() => choices.panels.set("solid"))
  act(() => choices.navigation.set("menu"))
  assert.equal(dataset.panels, "solid")
  assert.deepEqual([...storage.saved], [
    ["blitz-message-box", "solid"],
    ["blitz-navigation", "menu"],
  ])
})
