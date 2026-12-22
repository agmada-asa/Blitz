/**
 * What runs inside a lab's sandboxed frame around the lab itself: starting it,
 * saving through the host, catching crashes, and trying the lab out before a
 * learner sees it.
 *
 * Nothing here is trusted by Blitz. The frame has no access to the app, its
 * data or the network, and the host checks every message it sends
 * (`lib/labs/protocol.ts`).
 */
import {
  Component,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from "react"
import { createRoot } from "react-dom/client"

import type { Check } from "@/lib/labs/api"
import {
  LAB_CHANNEL,
  type LabAttempt,
  type LabBoot,
  type LabCheckReport,
  type LabCommand,
  type LabMessage,
  type LabScore,
  type LabTheme,
} from "@/lib/labs/protocol"

/** What a lab's module exports once it has run. */
export type LabModule = { default?: ComponentType; checks?: Check[] }

/** Boot data the document defines before this script. */
const boot: LabBoot = (window as unknown as { blitzLabBoot: LabBoot }).blitzLabBoot

/** Whether the lab is being tried out rather than used, so it stays silent. */
export const isChecking = boot.mode === "check"

/** Sends one message to Blitz. */
export function send(message: LabMessage): void {
  parent.postMessage({ channel: LAB_CHANNEL, ...message }, "*")
}

/** Saved values by key: the one copy every part of the lab reads and changes. */
const savedValues = new Map(Object.entries(boot.saved))

/** What to call when a saved value changes, by key. */
const savedListeners = new Map<string, Set<() => void>>()

/** Calls back when a saved value changes. Returns how to stop. */
function onSaved(key: string, listener: () => void): () => void {
  const listeners = savedListeners.get(key) ?? new Set()
  savedListeners.set(key, listeners.add(listener))
  return () => void listeners.delete(listener)
}

/** The scores every part of the lab shares. */
const Scores = createContext<{ attempts: LabAttempt[]; record: (attempt: LabScore) => void }>({
  attempts: [],
  record: () => undefined,
})

/** See `useSaved` in `lib/labs/api.d.ts`. */
export function useSaved<T>(key: string, initial: T): [T, (next: T | ((previous: T) => T)) => void] {
  // The first render's initial value stands until the key changes, as with useState.
  const [start, setStart] = useState({ key, initial })
  if (start.key !== key) setStart({ key, initial })
  const unsaved = start.key === key ? start.initial : initial
  const value = useSyncExternalStore(
    useCallback((listener: () => void) => onSaved(key, listener), [key]),
    () => (savedValues.has(key) ? (savedValues.get(key) as T) : unsaved)
  )
  // Saved here rather than after rendering, so an answer counts even when the same press closes the question.
  const setValue = useCallback(
    (next: T | ((previous: T) => T)) => {
      const previous = savedValues.has(key) ? (savedValues.get(key) as T) : unsaved
      const changed = typeof next === "function" ? (next as (previous: T) => T)(previous) : next
      if (Object.is(changed, previous)) return
      savedValues.set(key, changed)
      for (const listener of [...(savedListeners.get(key) ?? [])]) listener()
      // The host gathers quick changes before writing them.
      send({ type: "save", key, value: changed })
    },
    [key, unsaved]
  )
  return [value, setValue]
}

/** See `useAttempts` in `lib/labs/api.d.ts`. */
export function useAttempts() {
  return useContext(Scores)
}

/** See `useTicker` in `lib/labs/api.d.ts`. */
export function useTicker(tick: (seconds: number) => void, running: boolean): void {
  const latest = useRef(tick)
  useEffect(() => {
    latest.current = tick
  })
  useEffect(() => {
    if (!running) return
    let last = performance.now()
    let frame = requestAnimationFrame(function step(now) {
      // A hidden tab stops ticking; coming back shouldn't jump the simulation forward.
      const seconds = Math.min(0.1, (now - last) / 1000)
      last = now
      latest.current(seconds)
      frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [running])
}

/** See `askBlitz` in `lib/labs/api.d.ts`. */
export function askBlitz(question: string): void {
  if (!isChecking) send({ type: "ask", question })
}

/** Turns anything thrown into one line, with where it happened when that is known. */
function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error)
  return `${error.name}: ${error.message}`
}

/** Errors seen since the lab started, for the check run. */
const errors: string[] = []

/** Notes an error, once each. Returns it as one line. */
function noteError(error: unknown, component?: string): string {
  const line = `${describeError(error)}${component ? ` (in ${component})` : ""}`
  if (!errors.includes(line)) errors.push(line)
  return line
}

/** Shows a way back when the lab's own code throws while rendering. */
class LabBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  /** Switches to the crash screen. */
  static getDerivedStateFromError() {
    return { failed: true }
  }

  /** Reports the crash to Blitz, which offers to fix the lab. */
  componentDidCatch(error: unknown, info: { componentStack?: string | null }) {
    const component = info.componentStack?.match(/at (\w+)/)?.[1]
    send({ type: "crash", message: noteError(error, component) })
  }

  /** Renders the lab, or nothing once it has crashed: Blitz covers the frame with its own message. */
  render() {
    return this.state.failed ? null : this.props.children
  }
}

/** Provides scores to the lab. */
function LabRoot({ lab: Lab }: { lab: ComponentType }) {
  const [attempts, setAttempts] = useState(boot.attempts)
  const record = useCallback((attempt: LabScore) => {
    const outOf = Number(attempt.outOf)
    const score = Math.min(outOf, Math.max(0, Number(attempt.score)))
    if (!(outOf > 0) || !Number.isFinite(score)) return
    const entry = { score, outOf, ...(attempt.label ? { label: attempt.label } : {}) }
    setAttempts((previous) => [...previous, { ...entry, at: Date.now() }])
    send({ type: "score", attempt: entry })
  }, [])
  const scores = useMemo(() => ({ attempts, record }), [attempts, record])
  return (
    <Scores.Provider value={scores}>
      <Lab />
    </Scores.Provider>
  )
}

/** Applies the app's light or dark theme and accent to the frame. */
function applyTheme(theme: LabTheme): void {
  const root = document.documentElement
  root.classList.toggle("dark", theme.dark)
  root.style.colorScheme = theme.dark ? "dark" : "light"
  root.dataset.accent = theme.accent
}

/** Resolves after `ms`. */
function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Rejects when a promise takes longer than `ms`. */
function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    wait(ms).then(() => {
      throw new Error(`took longer than ${ms / 1000} seconds`)
    }),
  ])
}

/** Names an element for a problem report, by its text or tag. */
function nameElement(element: Element): string {
  const name = element.getAttribute("aria-label") ?? element.textContent?.replace(/\s+/g, " ").trim() ?? ""
  return `<${element.tagName.toLowerCase()}>${name ? ` "${name.slice(0, 60)}"` : ""}`
}

/** Whether an element, or something around it, scrolls sideways by itself. */
function scrollsSideways(element: Element): boolean {
  for (let node: Element | null = element; node && node !== document.body; node = node.parentElement)
    if (/auto|scroll|hidden|clip/.test(getComputedStyle(node).overflowX)) return true
  return false
}

/** Returns a problem when the lab is wider than the frame, which the host sizes like a phone. */
function layoutProblem(): string | undefined {
  const width = document.documentElement.clientWidth
  let widest: Element | undefined
  let edge = width + 2
  // Drawings hide what is outside them, and `cutOffText` looks at those.
  for (const element of document.querySelectorAll("#lab *:not(svg *)")) {
    const right = element.getBoundingClientRect().right
    if (right > edge && !scrollsSideways(element)) {
      edge = right
      widest = element
    }
  }
  return widest
    ? `On a phone (${width}px wide) the lab is ${Math.round(edge - width)}px too wide. The part that sticks out is ${nameElement(widest)}. Let it wrap or shrink.`
    : undefined
}

/** Returns a problem when words in a drawing run off its left or right edge, further than a Stage shows. */
function cutOffText(): string | undefined {
  for (const text of document.querySelectorAll("#lab svg.lab-stage text")) {
    const box = text.getBoundingClientRect()
    const stage = text.closest("svg.lab-stage")!.getBoundingClientRect()
    // Something wholly outside is waiting to come in, so only words cut partway through count.
    if (box.right <= stage.left || box.left >= stage.right || !box.width) continue
    const over = Math.max(stage.left - box.left, box.right - stage.right)
    if (over > 14)
      return `In a drawing, the text "${(text.textContent ?? "").trim().slice(0, 60)}" runs off the ${box.right > stage.right ? "right" : "left"} edge and is cut off. Move it in, shorten it or make the drawing wider.`
  }
  return undefined
}

/**
 * Tries the lab out: it must render without errors, fit a phone, pass its own
 * checks, and survive every button being pressed.
 */
async function checkLab(lab: LabModule): Promise<LabCheckReport> {
  const problems: string[] = []
  let passed = 0
  await wait(700)
  if (errors.length) return { problems: errors.map((error) => `It failed when it opened: ${error}`), passed }
  if (!document.getElementById("lab")?.textContent?.trim())
    return { problems: ["It opened with nothing on the screen."], passed }
  const layout = layoutProblem()
  if (layout) problems.push(layout)
  const cutOff = cutOffText()
  if (cutOff) problems.push(cutOff)

  const checks = Array.isArray(lab.checks) ? lab.checks : []
  for (const check of checks) {
    try {
      const result = await within(Promise.resolve(check.run()), 6_000)
      if (result === true) passed += 1
      else problems.push(`The check "${check.name}" failed: ${String(result).slice(0, 600)}`)
    } catch (error) {
      problems.push(`The check "${check.name}" threw ${describeError(error)}`)
    }
  }

  // Press what a learner could press, looking again each time because the screen changes.
  const pressed = new Set<Element>()
  for (let count = 0; count < 40 && !errors.length; count += 1) {
    const button = [...document.querySelectorAll<HTMLButtonElement>("#lab button:not(:disabled)")].find(
      (candidate) => !pressed.has(candidate)
    )
    if (!button) break
    pressed.add(button)
    const name = nameElement(button)
    button.click()
    await wait(25)
    if (errors.length) problems.push(`Pressing ${name} broke it: ${errors[0]}`)
  }
  return { problems, passed }
}

/**
 * Returns the words on the lab's screen. A countdown is left out: it changes
 * every second, and Blitz takes different words to mean a different screen.
 */
function screenText(): string {
  let text = document.getElementById("lab")?.innerText ?? ""
  for (const timer of document.querySelectorAll<HTMLElement>("#lab [role=timer]"))
    text = text.replace(timer.innerText, "")
  return text
}

/** Runs the lab the document defined, then either shows it or checks it. */
export function startLab(load: () => LabModule): void {
  applyTheme(boot.theme)
  window.addEventListener("error", (event) => {
    const message = noteError(event.error ?? event.message)
    // A press or a timer that throws leaves a lab half working, so Blitz offers to fix it. A browser's own
    // notices, such as a resize taking two passes, come without an error and mean nothing is wrong.
    if (event.error) send({ type: "crash", message })
  })
  window.addEventListener("unhandledrejection", (event) => noteError(event.reason))
  window.addEventListener("message", (event: MessageEvent) => {
    if (event.source !== parent) return
    const command = event.data as ({ channel?: string } & LabCommand) | null
    if (command?.channel !== LAB_CHANNEL) return
    if (command.type === "theme") applyTheme(command.theme)
    if (command.type === "describe") send({ type: "screen", text: screenText().slice(0, 8_000) })
  })

  let lab: LabModule
  try {
    lab = load()
    if (typeof lab.default !== "function") throw new Error("The lab has no default export to show")
  } catch (error) {
    noteError(error)
    send({ type: "crash", message: errors[0] })
    if (isChecking) send({ type: "report", report: { problems: [`It could not start: ${errors[0]}`], passed: 0 } })
    return
  }
  createRoot(document.getElementById("lab")!).render(
    <LabBoundary>
      <LabRoot lab={lab.default} />
    </LabBoundary>
  )
  send({ type: "ready" })
  if (isChecking) void checkLab(lab).then((report) => send({ type: "report", report }))
}
