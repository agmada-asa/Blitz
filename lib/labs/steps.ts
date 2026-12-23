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

/**
 * Matches a command that is run, rather than named in a file name, a search or something printed. It can follow
 * another command, a word such as `time`, a variable set for it, or what starts a package's own tool, such as `npx`.
 */
function run(command: string): RegExp {
  const before = String.raw`(?:(?:time|env|exec|nohup|command|if|then|do|!|timeout\s+\S+|\w+=\S*)\s+)*`
  const runner = String.raw`(?:(?:npx|bunx|pnpm|yarn)\s+(?:(?:exec|dlx|--?\w+)\s+)*|python3?\s+-m\s+)?(?:["']?[^\s"']*/)?`
  return new RegExp(String.raw`(?:^|[;&|(\n])\s*${before}${runner}(?:${command})(?![\w.-])`)
}

/** Commands that do something with the lab, most telling first, because agents join several into one. */
const RUNNING: readonly [RegExp, string][] = [
  // The lab guide's own commands, which name the Mac app instead of Node.js there.
  [/\s--experimental-strip-types\s[^;&|\n]*\bcheck-lab\.ts\b/, "Trying it in a browser"],
  [/\s--experimental-strip-types\s[^;&|\n]*\bsetup-lab-node\.ts\b/, "Getting Node.js ready"],
  [run(String.raw`node["']?\s(?:[^;&|\n]*\s)?--test|(?:npm|pnpm|yarn)\s+(?:run\s+)?test|vitest|jest|pytest`), "Running the tests"],
  [run(String.raw`(?:npm|pnpm|yarn)\s+run\s+build|(?:vite|next)\s+build`), "Building the app"],
  [
    run(String.raw`(?:npm|pnpm)\s+(?:i|ci|install|add|create|init)|yarn\s+(?:add|install)|pip3?\s+install`),
    "Installing what it needs",
  ],
]

/** What else a command can be for. Saving a file comes before these, since `cat` and the rest are used for that too. */
const LOOKING: readonly [RegExp, string][] = [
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

/** Says what writing or changing a file is. */
function editText(path: string): string {
  const role = fileRole(path)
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

/** Takes a command out of the shell it's handed to, as in `/bin/zsh -lc 'npm test'`, which is how Codex reports one. */
function unwrapped(command: string): string {
  const inner = /^\s*(?:\S*\/)?(?:ba|z|da)?sh\s+-\w*c\s+([\s\S]+)$/.exec(command)?.[1]
  if (!inner) return command
  // A long one is saved cut short, so the closing quote may be missing.
  if (inner.startsWith("'")) return inner.slice(1).replace(/'"'"'|'\\''/g, "\0").replace(/'\s*$/, "").replaceAll("\0", "'")
  if (inner.startsWith('"')) return inner.slice(1).replace(/(^|[^\\])"\s*$/, "$1").replace(/\\(["\\$`])/g, "$1")
  return inner
}

/** Returns the file a script saves something in, if it does. Logs and temporary files aren't part of the lab. */
function savedFile(script: string): string | undefined {
  // Quoted text can hold a `>` of its own, in HTML, SQL or code, so only a quoted file name after one is kept.
  const bare = script.replace(/(>\s*)?(["'])(?:\\[\s\S]|(?!\2)[^\\])*(?:\2|\\?$)/g, (quoted, arrow?: string) => (arrow ? quoted : '""'))
  // `2>` and `=>` don't write a file, and nor does comparing with `a.length`.
  const targets = bare.matchAll(/(?:^|[^>&\d=-])>{1,2}\s*(?:"([^"]+)"|'([^']+)'|([^\s"'&;|<>()]+))(?=[\s;&|]|$)/g)
  return [...targets]
    .map((match) => match[1] ?? match[2] ?? match[3])
    .find((path) => /\.[a-z]{1,5}$/i.test(path) && !/\.(?:log|txt|out|pid)$|^\/(?:private\/)?tmp\//i.test(path))
}

/** Says what a shell command is for, or which file it writes. */
function commandText(command: string): string {
  // What goes into a file isn't part of the command. A long one is saved cut short, so its end may be missing.
  const script = unwrapped(command).replace(/<<-?\s*(["']?)(\w+)\1([^\n]*)\n[\s\S]*?(?:\n\s*\2(?=\s|$)|$)/g, "$3")
  const running = RUNNING.find(([pattern]) => pattern.test(script))?.[1]
  if (running) return running
  const file = savedFile(script)
  if (file) return editText(file)
  return LOOKING.find(([pattern]) => pattern.test(script))?.[1] ?? "Running a command"
}

/** Puts one tool into words, or returns null when nothing useful can be said about it. */
function stepText(event: ProviderActivityEvent): string | null {
  const { title, detail } = event
  if (/command|bash|shell|terminal/i.test(title)) return detail ? commandText(detail) : "Running a command"
  if (/web/i.test(title)) return /search/i.test(title) ? "Searching the web" : "Reading a web page"
  // To-do lists are reported as edits too, with no file.
  if (/edit|write|patch/i.test(title)) return detail ? editText(detail.split(", ")[0]) : null
  if (/read|view/i.test(title)) return detail ? readText(detail) : "Looking through the files"
  if (/search|glob|grep|find/i.test(title)) return "Looking through the files"
  return null
}

/**
 * Returns the newest steps of the work on a lab, oldest first.
 * Tools in a row that come to the same thing are one step.
 */
export function labTrail(events: readonly ProviderActivityEvent[]): LabStep[] {
  const steps: LabStep[] = []
  for (const event of events) {
    const text = stepText(event)
    if (!text) continue
    const done = event.status === "completed"
    const last = steps.at(-1)
    if (last?.text === text) last.done = done
    else steps.push({ id: event.id, text, done })
  }
  return steps.slice(-LAB_TRAIL_STEPS)
}
