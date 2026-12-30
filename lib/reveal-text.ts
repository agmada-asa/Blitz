/**
 * Works out where a reply can be shown up to while it is still being written,
 * so it arrives a phrase at a time. A stop never falls inside something that
 * would show its Markdown first and its meaning later: half a link, a bold
 * phrase, a formula, or the first row of a table. `hooks/use-smooth-text.ts`
 * walks along the stops.
 */

/** The most words shown at once when nothing in the sentence breaks them up. */
const PHRASE_WORDS = 6

/** How far something opened may run before it is taken to be ordinary text, such as a price's dollar. */
const HOLD = { inline: 160, display: 2_000 }

/** What a line can start with before its first word: quote marks, then a heading, bullet, number or box. */
const LINE_START = /^[ \t>]*(?:(?:#{1,6}|[-*+]|\d{1,9}[.)])(?:[ \t]+(?:\[[ xX]\][ \t]+)?|(?=\r?\n|$)))?/

/** A line that opens a block of code, after any quote marks or bullet. */
const FENCE = /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?(`{3,}|~{3,})[ \t]*([^\s,`]*)/

/** Blocks drawn as something other than their text, which mean nothing in part. */
const FORMULA_FENCES = new Set(["math", "latex", "tex", "katex"])

/** Blocks with a placeholder of their own for as long as they are unfinished. */
const DRAWN_FENCES = new Set([
  "quiz", "steps", "graph", "viz", "followups", "lab", "mermaid", "outline", "section",
])

/** One line of the text: where it starts, and where the next one does. */
type Line = { from: number; to: number; ended: boolean }

/** Reads the line starting at a place. */
function lineAt(text: string, from: number): Line {
  const end = text.indexOf("\n", from)
  return end < 0 ? { from, to: text.length, ended: false } : { from, to: end + 1, ended: true }
}

/**
 * Finds where something opened at `at` closes.
 * @returns Its end, `0` when nothing opens here, or `undefined` when what closes it hasn't been written.
 */
function spanEnd(text: string, at: number): { end: number | undefined; open: number; hold: number } | 0 {
  const rest = text[at + 1]
  /** Looks for what closes it, on this line unless it is a displayed formula. */
  const closed = (opener: string, closer: string, hold = HOLD.inline) => {
    const found = text.indexOf(closer, at + opener.length)
    const line = hold === HOLD.inline ? text.indexOf("\n", at) : -1
    const end = found < 0 || (line >= 0 && found > line) ? undefined : found + closer.length
    // Once the line has ended without it, it isn't coming.
    return { end, open: opener.length, hold: end === undefined && line >= 0 ? 0 : hold }
  }
  switch (text[at]) {
    case "`": {
      const ticks = /^`+/.exec(text.slice(at, at + 8))![0]
      return closed(ticks, ticks)
    }
    case "$":
      if (rest === "$") return closed("$$", "$$", HOLD.display)
      // "$5 and" is money. A formula never starts with a space.
      return rest === undefined || /[\s\d]/.test(rest) ? { end: undefined, open: 1, hold: rest ? 0 : 1 } : closed("$", "$")
    case "\\":
      if (rest === "[") return closed("\\[", "\\]", HOLD.display)
      if (rest === "(") return closed("\\(", "\\)")
      return { end: at + 2 <= text.length ? at + 2 : undefined, open: 1, hold: 1 }
    case "*":
    case "_": {
      const mark = text[at]!
      // `snake_case` and `2 * 3` open nothing.
      const before = text[at - 1] ?? " "
      if (mark === "_" && /\w/.test(before)) return 0
      const marks = rest === mark ? mark + mark : mark
      const inside = text[at + marks.length]
      if (inside !== undefined && /\s/.test(inside)) return 0
      return closed(marks, marks)
    }
    case "~":
      return rest === "~" ? closed("~~", "~~") : 0
    case "[": {
      const label = closed("[", "]")
      if (label.end === undefined) return label
      if (label.end >= text.length) return { ...label, end: undefined }
      if (text[label.end] !== "(") return 0
      const address = text.indexOf(")", label.end)
      const line = text.indexOf("\n", at)
      if (address < 0 || (line >= 0 && address > line))
        return { ...label, end: undefined, hold: line >= 0 ? 0 : HOLD.inline }
      return { ...label, end: address + 1 }
    }
    default:
      return 0
  }
}

/**
 * Reads one word, with anything opened in it taken to its end.
 * @returns Where it ends, or nothing while it may still be growing.
 */
function wordEnd(text: string, from: number, to: number, done: boolean): number | undefined {
  let at = from
  while (at < text.length && /\s/.test(text[at]!) && at < to) at += 1
  while (at < text.length && (at < to || !/\s/.test(text[at - 1]!))) {
    if (/\s/.test(text[at]!)) return at
    const span = spanEnd(text, at)
    if (!span) at += 1
    else if (span.end !== undefined) at = span.end
    else if (!done && text.length - at < span.hold) return undefined
    else at += span.open
  }
  return done || at >= to ? (at < text.length || done ? Math.min(at, text.length) : undefined) : undefined
}

/**
 * Finds every place a reply can be shown up to.
 * @param text What has been written so far.
 * @param done Whether nothing more is coming, when everything is shown.
 * @returns Lengths of `text`, in order.
 */
export function revealStops(text: string, done: boolean): number[] {
  const stops: number[] = []
  let at = 0
  /** Whether the line before was a row of a table. */
  let inTable = false
  while (at < text.length) {
    let line = lineAt(text, at)
    const source = text.slice(line.from, line.to)
    const settled = line.ended || done

    const fence = FENCE.exec(source)
    if (fence) {
      if (!settled) return stops
      const language = fence[2]!.toLowerCase()
      const [mark] = fence[1]!
      const closing = new RegExp(`^[ \\t>]*\\${mark}{${fence[1]!.length},}[ \\t]*\\r?$`)
      const whole = DRAWN_FENCES.has(language) || FORMULA_FENCES.has(language)
      if (!whole) stops.push(line.to)
      let body = line.to
      let closed = false
      while (body < text.length && !closed) {
        const next = lineAt(text, body)
        closed = closing.test(text.slice(next.from, next.to).replace(/\n$/, ""))
        if (!whole && !closed && !next.ended && !done) return stops
        body = next.to
        if (!whole) stops.push(body)
      }
      if (whole) {
        // A placeholder stands in for the rest; a formula has none, so it waits.
        if (!closed && !done && FORMULA_FENCES.has(language)) return stops
        stops.push(body)
      }
      at = body
      continue
    }

    if (/^[ \t>]*\|/.test(source)) {
      if (!settled) return stops
      // The first row is only a table's once the line under it is there, so they come together.
      if (inTable || done) stops.push(line.to)
      else if (!lineAt(text, line.to).ended) return stops
      inTable = true
      at = line.to
      continue
    }
    inTable = false

    let words = 0
    let word = line.from + LINE_START.exec(source)![0].length
    // A bullet with nothing after it yet.
    if (word >= text.length && !done) return stops
    while (word < line.to) {
      // What is left of the line is only the space before the next.
      if (!text.slice(word, line.to).trim()) break
      const end = wordEnd(text, word, line.to, done)
      if (end === undefined) return stops
      // A displayed formula can run past the end of its line.
      if (end > line.to) line = lineAt(text, end - 1)
      words += 1
      word = end
      const last = (line.ended || done) && !text.slice(end, line.to).trim()
      if (words >= PHRASE_WORDS || last || /[,.;:!?—–]["'”’*_]*$/.test(text.slice(Math.max(0, end - 4), end))) {
        if (end > (stops.at(-1) ?? 0)) stops.push(end)
        words = 0
      }
    }
    at = line.to
  }
  if (done && text && stops.at(-1) !== text.length) stops.push(text.length)
  return stops
}

/**
 * Picks the next stop to show.
 * @param shown How much is on screen now.
 * @param behind How many stops may wait before more than one is taken at a time.
 * @returns The new length, or `shown` when there is nothing further to show yet.
 */
export function nextStop(stops: readonly number[], shown: number, behind = 8): number {
  const waiting = stops.findIndex((stop) => stop > shown)
  if (waiting < 0) return shown
  const count = stops.length - waiting
  return stops[waiting + Math.max(0, Math.ceil(count / behind) - 1)]!
}

/** The least that lands at once, in characters. Less than this is a reply that has only just begun. */
const LANDS_FROM = 300

/**
 * Finds how much of a reply that has just been asked for is shown at once,
 * because it was written beforehand.
 * @returns A length of `text`, or 0 for a reply to show as it is written.
 */
export function landingLength(text: string, streaming: boolean): number {
  if (!text.trim()) return 0
  if (!streaming) return text.length
  return text.length < LANDS_FROM ? 0 : (revealStops(text, false).at(-1) ?? 0)
}
