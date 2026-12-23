/**
 * Turns what an agent has done on a lab into a few plain steps for its tile.
 *
 * Agents report tools ("Run command", "Edit file") with a command or a path,
 * which means little to a learner and is too long for a tile. Each becomes a
 * short line about the lab instead: "Drawing the cover", "Running the tests".
 * One that can't be put plainly is either named by its file or left out.
 */
import type { ProviderActivityEvent } from "../provider-activity"

/** Steps a tile has room for. */
export const LAB_TRAIL_STEPS = 4

/** One line of the trail. */
export type LabStep = {
  id: string
  text: string
  /** Whether it ended without failing. A failed step isn't ticked. */
  done: boolean
}

/** Longest file name that is shown. */
const MAX_FILE_NAME = 28

/** Matches a word used as a folder or file in a command, such as `material` in `cat Labs/material/week-1.md`. */
function inPath(name: string): RegExp {
  return new RegExp(`(?:^|[\\s"'/])${name}(?=$|[\\s"'/;])`)
}

const GUIDE = /(?:^|[\s"'/])(?:AGENTS|CLAUDE)\.md\b/
const MATERIAL = [inPath("material"), inPath("Sources")]
const LOOK = inPath("look")

/** What a command is for, most telling first, because agents join several into one. */
const COMMANDS: readonly [RegExp, string][] = [
  [/\bcheck-lab\.ts\b/, "Trying it in a browser"],
  [/\bsetup-lab-node\.ts\b/, "Getting Node.js ready"],
  [/\bnode\b[^;&|]*\s--test\b|\b(?:npm|pnpm|yarn)\s+(?:run\s+)?test\b|\b(?:vitest|jest|pytest)\b/, "Running the tests"],
  [/\b(?:npm|pnpm|yarn)\s+run\s+build\b|\bvite\s+build\b|\bnext\s+build\b/, "Building the app"],
  [
    /\b(?:npm|pnpm)\s+(?:i|ci|install|add)\b|\byarn\s+(?:add|install)\b|\bpip3?\s+install\b|\bnpm\s+(?:create|init)\b/,
    "Installing what it needs",
  ],
  [GUIDE, "Reading how labs work"],
  [MATERIAL[0], "Reading your notes"],
  [MATERIAL[1], "Reading your notes"],
  [LOOK, "Matching Blitz’s look"],
  [/\bcurl\b[^;&|]*(?:127\.0\.0\.1|localhost)/, "Trying it out"],
  [/(?:^|[;&|]\s*)(?:cat|ls|sed|head|tail|grep|rg|find|wc|tree)\b/, "Looking through the files"],
  [/(?:^|[;&|]\s*)(?:mkdir|cp|mv)\b/, "Setting up the folder"],
]

/** Returns the last part of a path. */
function fileName(path: string): string {
  return path.split(/[\\/]/).at(-1) ?? path
}

/** Names what a file is to someone who doesn't know the code, such as "the page", or returns its own name. */
function fileRole(path: string): string {
  const name = fileName(path)
  if (/\.(?:test|spec)\.[a-z]+$/i.test(name)) return "the tests"
  if (/^cover\./i.test(name)) return "the cover"
  if (name === "lab.json") return "the title"
  if (name === "package.json" || /\.config\.[a-z]+$/i.test(name)) return "the setup"
  if (/\.(?:html|tsx|jsx|vue|svelte)$/i.test(name)) return "the page"
  if (/\.css$/i.test(name)) return "the styles"
  if (/^server\.[a-z]+$/i.test(name)) return "the server"
  return name.length > MAX_FILE_NAME ? `${name.slice(0, MAX_FILE_NAME - 1)}…` : name
}

/** Says what writing a file is. `written` holds the parts already written, so a second go reads as a change. */
function editText(path: string, written: Set<string>): string {
  const role = fileRole(path)
  const again = written.has(role)
  written.add(role)
  if (again) return `Changing ${role}`
  return role === "the cover" ? "Drawing the cover" : `Writing ${role}`
}

/** Says what reading a file is for. */
function readText(path: string): string {
  const name = fileName(path)
  if (GUIDE.test(path)) return "Reading how labs work"
  if (MATERIAL.some((folder) => folder.test(path))) return "Reading your notes"
  if (LOOK.test(path)) return "Matching Blitz’s look"
  if (/\.(?:png|jpe?g|webp)$/i.test(name)) {
    if (/^phone/i.test(name)) return "Looking at it on a phone"
    if (/^computer/i.test(name)) return "Looking at it on a computer"
    return /^cover/i.test(name) ? "Looking at the cover" : "Looking at it"
  }
  return "Looking through the files"
}

/** Says what a shell command is for, or which file it writes. */
function commandText(command: string, written: Set<string>): string {
  // What goes into a file isn't part of the command. A long one is saved cut short, so its end may be missing.
  const script = command.replace(/<<-?\s*(["']?)(\w+)\1([^\n]*)\n[\s\S]*?(?:\n\s*\2(?=\s|$)|$)/g, "$3")
  // `2>` and `=>` don't write a file, and nor does comparing with `a.length`.
  const target = /(?:^|[^>&\d=-])>{1,2}\s*(["']?)([^\s"'&;|<>()]+\.[a-z]{1,5})\1(?=[\s;&|]|$)/i.exec(script)?.[2]
  if (target) return editText(target, written)
  return COMMANDS.find(([pattern]) => pattern.test(script))?.[1] ?? "Running a command"
}

/** Puts one tool into words, or returns null when nothing useful can be said about it. */
function stepText(event: ProviderActivityEvent, written: Set<string>): string | null {
  const { title, detail } = event
  if (/command|bash|shell|terminal/i.test(title)) return detail ? commandText(detail, written) : "Running a command"
  if (/web/i.test(title)) return /search/i.test(title) ? "Searching the web" : "Reading a web page"
  // To-do lists are reported as edits too, with no file.
  if (/edit|write|patch/i.test(title)) return detail ? editText(detail.split(", ")[0], written) : null
  if (/read|view/i.test(title)) return detail ? readText(detail) : "Looking through the files"
  if (/search|glob|grep|find/i.test(title)) return "Looking through the files"
  return null
}

/**
 * Returns the newest steps of the work on a lab, oldest first.
 * Tools in a row that come to the same thing are one step.
 */
export function labTrail(events: readonly ProviderActivityEvent[]): LabStep[] {
  const written = new Set<string>()
  const steps: LabStep[] = []
  for (const event of events) {
    const text = stepText(event, written)
    if (!text) continue
    const done = event.status === "completed"
    const last = steps.at(-1)
    if (last?.text === text) last.done = done
    else steps.push({ id: event.id, text, done })
  }
  return steps.slice(-LAB_TRAIL_STEPS)
}
