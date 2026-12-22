/**
 * Everything a lab can import from "blitz".
 *
 * This file is the one description of the lab kit. The agent that writes a lab
 * reads it word for word in its prompt, `lib/server/labs/compile.ts` checks the
 * lab's code against it, and `components/labs/kit/index.tsx` must implement
 * it (a mismatch fails `npm run typecheck`). Write comments here for the agent:
 * say when to use a component, not how it is built.
 */
import type { PointerEvent as ReactPointerEvent, ReactElement, ReactNode } from "react"

/** What a colour means. "brand" is the learner's accent colour. */
export type Tone = "neutral" | "brand" | "good" | "warn" | "bad"
/** A tone, or a series colour from 1 to 6 for telling things apart. */
export type Colour = Tone | 1 | 2 | 3 | 4 | 5 | 6
/** Returns a CSS colour that follows light and dark themes, for SVG fills and strokes. */
export function colour(name: Colour | "text" | "muted" | "border" | "surface" | "background"): string

// ---------------------------------------------------------------- Layout

/** Children in a column with even gaps. Start every lab with one. */
export function Stack(props: { gap?: "sm" | "md" | "lg"; children?: ReactNode }): ReactElement
/** Children in a line that wraps on narrow screens. */
export function Row(props: {
  gap?: "sm" | "md" | "lg"
  align?: "start" | "center" | "end"
  justify?: "start" | "center" | "between" | "end"
  children?: ReactNode
}): ReactElement
/** Equal columns that become fewer as the screen narrows. `min` is the narrowest a column may get, in pixels (default 260). */
export function Columns(props: { min?: number; gap?: "sm" | "md" | "lg"; children?: ReactNode }): ReactElement
/** A wide main area with a narrower side area, which goes underneath on a phone. */
export function Split(props: { main: ReactNode; side: ReactNode }): ReactElement
/** A bordered group. Don't put one inside another. */
export function Card(props: { title?: ReactNode; note?: ReactNode; action?: ReactNode; children?: ReactNode }): ReactElement
/** A section heading. Blitz shows the lab's title itself, so don't repeat it. */
export function Heading(props: { children?: ReactNode }): ReactElement
/** A paragraph. `muted` for secondary text. */
export function Text(props: { muted?: boolean; strong?: boolean; size?: "sm" | "md" | "lg"; children?: ReactNode }): ReactElement
/** Typeset maths from LaTeX, without dollar signs. Escape backslashes in strings, or use String.raw. */
export function Maths(props: { tex: string; block?: boolean }): ReactElement
/** A short status label. */
export function Badge(props: { tone?: Tone; children?: ReactNode }): ReactElement
export function Divider(): ReactElement
/** Sections of one lab, shown one at a time. */
export function Tabs(props: {
  tabs: { id: string; label: string; content: ReactNode }[]
  value?: string
  onChange?: (id: string) => void
}): ReactElement
/** Text that starts folded away. */
export function Disclosure(props: { title: ReactNode; open?: boolean; children?: ReactNode }): ReactElement

// ---------------------------------------------------------------- Controls

/** "primary" for the one main action, "outline" (default) for others, "quiet" for minor ones. `pressed` makes it a toggle. */
export function Button(props: {
  children?: ReactNode
  onClick?: () => void
  variant?: "primary" | "outline" | "quiet" | "danger"
  size?: "sm" | "md"
  disabled?: boolean
  pressed?: boolean
  /** Name for screen readers when the content is only a symbol. */
  label?: string
}): ReactElement
/** A slider with its label and current value above it. */
export function Slider(props: {
  label: string
  value: number
  onChange: (value: number) => void
  min: number
  max: number
  step?: number
  format?: (value: number) => string
  disabled?: boolean
}): ReactElement
/** A number box. Gives null while it is empty. */
export function NumberInput(props: {
  label: string
  value: number | null
  onChange: (value: number | null) => void
  min?: number
  max?: number
  step?: number
  unit?: string
  disabled?: boolean
  status?: "right" | "wrong"
}): ReactElement
export function TextInput(props: {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  /** Keeps the label for screen readers only. */
  hideLabel?: boolean
  onEnter?: () => void
  disabled?: boolean
  status?: "right" | "wrong"
}): ReactElement
/** A box for longer writing. `count` shows how many words are in it. */
export function TextArea(props: {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  rows?: number
  count?: boolean
  disabled?: boolean
}): ReactElement
export function Select(props: {
  label: string
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string }[]
  hideLabel?: boolean
  disabled?: boolean
}): ReactElement
export function Switch(props: { label: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }): ReactElement
export function Checkbox(props: { label: ReactNode; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }): ReactElement
/** A choice between 2 to 5 short options, all visible, with its label above. */
export function Segmented(props: {
  label: string
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string }[]
  /** Keeps the label for screen readers only, when what it chooses is plain. */
  hideLabel?: boolean
  disabled?: boolean
}): ReactElement

// ---------------------------------------------------------------- Studying

/** A complete multiple-choice question: options, a Check button, marking and the explanation. */
export function Question(props: {
  prompt: ReactNode
  options: ReactNode[]
  /** Index of the right option, or every right index when several are right. */
  answer: number | number[]
  explanation?: ReactNode
  /** Called once, when the learner checks their answer. */
  onAnswer?: (right: boolean, picked: number[]) => void
}): ReactElement
/** What happened and why, after the learner acts. */
export function Feedback(props: { tone: "right" | "wrong" | "partial" | "info"; title?: ReactNode; children?: ReactNode }): ReactElement
/** Help the learner chooses to open. */
export function Hint(props: { label?: string; children?: ReactNode }): ReactElement
/** Back, Play, Next and Reset for a process with `count` steps, numbered from 0. */
export function StepControls(props: {
  step: number
  count: number
  onStep: (step: number) => void
  /** Milliseconds per step while playing; default 1000. */
  speed?: number
  /** Turns off Next and Play, such as until a prediction is made. */
  locked?: boolean
}): ReactElement
/** A countdown. Give `saveAs` a key so it carries on where it was when the lab is reopened. */
export function Timer(props: { seconds: number; running: boolean; onEnd?: () => void; saveAs?: string }): ReactElement
/** With label="Goals met" it reads "Goals met" on the left and "3 of 10" on the right, so leave the numbers out of the label. */
export function ProgressBar(props: { value: number; max: number; label?: string; tone?: Tone }): ReactElement
/** What to aim for, each ticked once it is met, with a count. `note` is for progress so far. Fits in a Card or a Split's side. */
export function Goals(props: { title?: string; items: { label: ReactNode; done: boolean; note?: ReactNode }[] }): ReactElement
/** Two to four figures that matter, side by side. */
export function Stats(props: { items: { label: string; value: ReactNode; note?: ReactNode; tone?: Tone }[] }): ReactElement
/** The end of a scored activity: the score, what was right and wrong, and Try again. */
export function Results(props: {
  score: number
  outOf: number
  items?: { label: ReactNode; right: boolean; detail?: ReactNode }[]
  onRetry?: () => void
  children?: ReactNode
}): ReactElement

// ---------------------------------------------------------------- Data

export function Table(props: {
  columns: { key: string; label: string; align?: "left" | "right" }[]
  rows: Record<string, ReactNode>[]
  /** Colours a row. */
  highlight?: (index: number) => Tone | undefined
  onRowClick?: (index: number) => void
  /** Height in pixels before the table scrolls; default 360. */
  maxHeight?: number
}): ReactElement
/** Numbers on x and y axes, with a readout under the pointer. Fix min and max when controls change the data, so the axes stay still. */
export function Chart(props: {
  series: {
    label: string
    points: [number, number][]
    type?: "line" | "area" | "points" | "bars"
    colour?: Colour
    dashed?: boolean
  }[]
  x?: { label?: string; min?: number; max?: number }
  y?: { label?: string; min?: number; max?: number }
  /** Reference lines: give x for an upright line or y for a level one. */
  lines?: { x?: number; y?: number; label: string; colour?: Colour }[]
  height?: number
}): ReactElement
/** One bar per named thing. */
export function BarChart(props: {
  items: { label: string; value: number; colour?: Colour }[]
  max?: number
  format?: (value: number) => string
}): ReactElement
/** Read-only code with highlighting. */
export function Code(props: { code: string; language?: string }): ReactElement
/** A code box with highlighting. `onRun` puts a Run button above it, so don't add another, and also runs on Ctrl or Cmd and Enter. */
export function CodeEditor(props: {
  label: string
  value: string
  onChange: (value: string) => void
  language?: string
  rows?: number
  onRun?: () => void
}): ReactElement

// ---------------------------------------------------------------- Interactive

/**
 * A drawing surface: an SVG `width` by `height` units that scales to fit. Put any SVG inside, coloured with `colour()`.
 * It shrinks on a phone, so text should be at least 20 units tall when width is about 640, or 12 when it is about 360.
 * Keep all of the text inside the drawing, with room for the longest value: anything outside is cut off.
 * onPoint gives the position in SVG units.
 */
export function Stage(props: {
  width: number
  height: number
  /** What the drawing shows, for screen readers. */
  label: string
  onPoint?: (point: { x: number; y: number }, kind: "down" | "move" | "up") => void
  children?: ReactNode
}): ReactElement
/** Something to drag inside a Stage, also moved with the arrow keys. Draws a round handle, or its children centred on 0,0. */
export function Handle(props: {
  x: number
  y: number
  onMove: (x: number, y: number) => void
  label: string
  colour?: Colour
  /** Keeps it inside these limits, in SVG units. */
  bounds?: { minX: number; maxX: number; minY: number; maxY: number }
  children?: ReactNode
}): ReactElement
/** A list to put in order, by dragging or with arrow buttons. `order` lists the ids from top to bottom. */
export function SortList(props: {
  items: { id: string; label: ReactNode }[]
  order: string[]
  onChange: (order: string[]) => void
  marks?: Record<string, "right" | "wrong">
  locked?: boolean
}): ReactElement
/** Cards to sort into groups, by dragging or by tapping a card and then a group. `placed` maps an item's id to its group's id. */
export function Buckets(props: {
  items: { id: string; label: ReactNode }[]
  buckets: { id: string; label: string; note?: string }[]
  placed: Record<string, string>
  onChange: (placed: Record<string, string>) => void
  marks?: Record<string, "right" | "wrong">
  locked?: boolean
}): ReactElement
/**
 * A text the learner marks up: pick a label, then tap words or drag across them. For close reading, grammar, scansion, evidence and coding interviews.
 * Marks count words from 0, both ends included. Line breaks in `text` are kept. Use `passageWords(text)` to turn an answer key into word numbers.
 */
export function Passage(props: {
  text: string
  labels: { id: string; label: string; colour: Colour }[]
  marks: PassageMark[]
  onChange: (marks: PassageMark[]) => void
  locked?: boolean
}): ReactElement
export type PassageMark = { from: number; to: number; label: string }
/** The words of a passage, in the order Passage numbers them. */
export function passageWords(text: string): string[]
/** Events along an axis. `at` is a number, such as a year; `format` writes it. */
export function Timeline(props: {
  events: { id: string; at: number; label: string; detail?: ReactNode; tone?: Tone }[]
  format?: (at: number) => string
  selected?: string
  onSelect?: (id: string) => void
}): ReactElement
/** Boxes joined by arrows. x and y are percentages of the width and height, for each box's centre. */
export function Diagram(props: {
  nodes: { id: string; label: string; note?: string; x: number; y: number; tone?: Tone }[]
  edges: { from: string; to: string; label?: string; tone?: Tone; dashed?: boolean }[]
  /** What the diagram shows, for screen readers. */
  label: string
  height?: number
  selected?: string
  onSelect?: (id: string) => void
}): ReactElement

// ---------------------------------------------------------------- State and tools

/**
 * useState that Blitz saves: the value is still there when the lab is reopened, on any device.
 * Use it for answers, progress and settings; use useState for things like what is being dragged.
 * Values must be plain JSON (no Map, Set, Date or functions). Keys must be different from each other.
 */
export function useSaved<T>(key: string, initial: T): [T, (next: T | ((previous: T) => T)) => void]
/** Scores Blitz keeps, oldest first. Record one when a scored activity is finished. */
export function useAttempts(): {
  attempts: { score: number; outOf: number; label?: string; at: number }[]
  record: (attempt: { score: number; outOf: number; label?: string }) => void
}
/** Calls `tick` with the seconds since the last call, about 60 times a second, while `running`. For simulations and games. */
export function useTicker(tick: (seconds: number) => void, running: boolean): void
/** A real SQLite database made by running `setup`. It is rebuilt every time the lab opens, so it can be changed freely. */
export function useDatabase(setup: string): {
  ready: boolean
  /** Runs SQL and returns the last statement's rows, or an error message. */
  run: (sql: string) => QueryResult
  /** Puts the starting data back. */
  reset: () => void
}
export type QueryResult = {
  columns: string[]
  /** At most 500 rows. */
  rows: (string | number | null)[][]
  error?: string
  /** Rows changed by INSERT, UPDATE or DELETE. */
  changed: number
}
/** Opens a database outside a component, for checks. */
export function openDatabase(setup: string): Promise<{ run: (sql: string) => QueryResult; close: () => void }>
/** Plays a note. `note` is a frequency in hertz or a name such as "A4" or "C#5". `after` delays it, in seconds. */
export function playNote(note: number | string, options?: { seconds?: number; after?: number; wave?: "sine" | "triangle" | "square" | "sawtooth"; volume?: number }): void
/** Opens a chat beside the lab with this question typed but not sent. Blitz also gives the chat what is on the lab's screen. */
export function askBlitz(question: string): void

/** Shuffles a copy. The same seed gives the same order; without one it differs each time. */
export function shuffle<T>(items: readonly T[], seed?: number): T[]
/** Returns a function giving repeatable random numbers from 0 to 1. */
export function random(seed: number): () => number
export function clamp(value: number, min: number, max: number): number
/** Writes a number with thousands separators and at most `digits` decimals (default 2). */
export function formatNumber(value: number, digits?: number): string
/** Writes money, such as "£1,250", "£3.20" or "−£48". `symbol` defaults to "£". Use it for every amount. */
export function formatMoney(value: number, symbol?: string): string
/**
 * Whether two short answers match, ignoring case, accents, punctuation around words and extra spaces.
 * Symbols count: "-5" isn't "5", and "x > 5" isn't "x < 5". "−" and "-" are the same, as are "≥" and ">=".
 */
export function sameText(a: string, b: string): boolean

/**
 * A test Blitz runs before the learner sees the lab. Return true when it passes. When it doesn't, return
 * what was expected and what came out, such as `expected 12.5, got ${profit}`, so the fault can be found.
 */
export type Check = { name: string; run: () => true | string | Promise<true | string> }

/** Not used directly: kept so event types resolve. */
export type StagePointerEvent = ReactPointerEvent<SVGSVGElement>
