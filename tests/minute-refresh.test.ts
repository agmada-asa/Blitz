/**
 * Checks that a new minute doesn't send a page back to its loading state. A
 * query that takes the current minute has no answer for a moment each time the
 * minute changes, and the Library once blinked out and back whenever it did.
 *
 * The real hooks run in React with the clock and Convex's answers stood in for.
 */

import assert from "node:assert/strict"
import { createRequire } from "node:module"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"
import { readFile } from "node:fs/promises"

import { localDayStart } from "../lib/progress.ts"

const root = fileURLToPath(new URL("..", import.meta.url))
const MINUTE = 60_000

/** What the stand-ins read: the time, and an answer for a query, if it has one yet. */
const world = {
  now: 0,
  answer: (() => undefined) as (name: string) => unknown,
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
  ownerDocument: { nodeType: 9, addEventListener() {}, removeEventListener() {}, activeElement: null },
}
Object.assign(globalThis, {
  world,
  document: element.ownerDocument,
  window: Object.assign(globalThis, { HTMLIFrameElement: class {}, addEventListener() {} }),
})

/** What stands in for the clock and for Convex. */
const STUBS: Record<string, string> = {
  "@/hooks/use-minute-clock": "export const useMinuteClock = () => globalThis.world.now",
  "@/convex/_generated/api": `export const api = {
    progress: { todayHistory: "todayHistory", todayLive: "todayLive" } }`,
  "convex/react": "export const useQuery = (name) => globalThis.world.answer(name)",
}

const bundle = await build({
  stdin: {
    contents: `
      import { createElement } from "react"
      import { flushSync } from "react-dom"
      import { createRoot } from "react-dom/client"
      import { useToday, useTodayAtOnce } from "@/hooks/use-today"
      export function mount(container, seen, atOnce) {
        const useSummary = atOnce ? useTodayAtOnce : useToday
        const Screen = () => (seen.today = useSummary(), null)
        const root = createRoot(container)
        return {
          draw: () => flushSync(() => root.render(createElement(Screen))),
          unmount: () => flushSync(() => root.unmount()),
        }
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
  plugins: [
    {
      name: "stubs",
      setup({ onResolve, onLoad }) {
        onResolve({ filter: /.*/ }, ({ path }) => (path in STUBS ? { path, namespace: "stub" } : undefined))
        onLoad({ filter: /.*/, namespace: "stub" }, ({ path }) => ({ contents: STUBS[path], loader: "js" }))
      },
    },
  ],
})
const loaded = { exports: {} as Record<string, unknown> }
new Function("require", "module", "exports", bundle.outputFiles[0]!.text)(
  createRequire(import.meta.url),
  loaded,
  loaded.exports
)
type Seen = { today?: { todayXp: number; today: string } }
const mount = loaded.exports.mount as (
  container: object,
  seen: Seen,
  atOnce?: boolean
) => { draw: () => void; unmount: () => void }

/** Today's activity with one right answer worth `xp`, given at `occurredAt`. */
const live = (xp: number, occurredAt: number) => ({
  answers: [{ occurredAt, xp, correct: true }],
  milestones: [],
  goal: 50,
  reminderHour: null,
  resume: null,
  dueConcepts: 0,
})
const history = { days: [], carry: null }

/** Sets each query's answer. Like Convex, it hands back the same object until the next one. */
function answers(given: { todayHistory?: object; todayLive?: object }): void {
  world.answer = (name) => given[name as keyof typeof given]
}

test("Today stays on screen through a new minute, then takes its answer", () => {
  const seen: Seen = {}
  world.now = Date.UTC(2026, 11, 29, 12)
  const view = mount(element, seen)

  answers({})
  view.draw()
  assert.equal(seen.today, undefined, "nothing to show before the first answer")

  answers({ todayHistory: history, todayLive: live(10, world.now) })
  view.draw()
  const first = seen.today
  assert.ok(first)

  // The new minute's query has no answer yet.
  world.now += MINUTE
  answers({ todayHistory: history })
  view.draw()
  assert.equal(seen.today, first)

  answers({ todayHistory: history, todayLive: live(20, world.now) })
  view.draw()
  assert.ok(seen.today)
  assert.notEqual(seen.today, first)
  view.unmount()
})

test("at midnight the old day stays whole until both halves of the new one are in", () => {
  const seen: Seen = {}
  const offset = new Date().getTimezoneOffset()
  const midnight = localDayStart(Date.UTC(2026, 11, 29, 12), offset) + 24 * 60 * MINUTE
  world.now = midnight - MINUTE
  answers({ todayHistory: history, todayLive: live(10, world.now) })
  const view = mount(element, seen)
  view.draw()
  const before = seen.today
  assert.ok(before)

  // Today's half of the new day comes first.
  world.now = midnight
  const newDay = live(0, midnight)
  answers({ todayLive: newDay })
  view.draw()
  assert.equal(seen.today, before)

  answers({ todayHistory: history, todayLive: newDay })
  view.draw()
  assert.notEqual(seen.today?.today, before.today)
  view.unmount()
})

test("the Library opens on the figures it last had, and Review waits for live ones", () => {
  world.now = Date.UTC(2026, 11, 29, 12)
  answers({ todayHistory: history, todayLive: live(10, world.now) })
  const earlier: Seen = {}
  const before = mount(element, earlier, true)
  before.draw()
  before.unmount()
  assert.ok(earlier.today?.todayXp)

  // Opened again an hour later, before the database has answered.
  world.now += 60 * MINUTE
  answers({})
  const library: Seen = {}
  const again = mount(element, library, true)
  again.draw()
  assert.equal(library.today?.todayXp, earlier.today.todayXp)
  const review: Seen = {}
  const round = mount(element, review)
  round.draw()
  assert.equal(review.today, undefined, "a round is sized from its first figures")
  round.unmount()

  // The live answer takes over, even when there is less in it.
  answers({ todayHistory: history, todayLive: { ...live(0, world.now), answers: [] } })
  again.draw()
  assert.equal(library.today?.todayXp, 0)
  again.unmount()
})

test("the Library's progress and the unread count are kept the same way", async () => {
  const kept = {
    "app/page.tsx": /useLastResult\(\s*useQuery\(api\.units\.libraryProgress,/,
    "components/notifications/notification-provider.tsx": /useLastResult\(\s*useQuery\(api\.activity\.list,/,
  }
  for (const [file, pattern] of Object.entries(kept))
    assert.match(await readFile(`${root}/${file}`, "utf8"), pattern, file)
})
