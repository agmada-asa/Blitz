/**
 * The picture that stands for a lab on the Labs page.
 *
 * The agent that makes a lab chooses its cover in `lab.json`: art it drew, an
 * icon on a colour, or a picture of the lab itself. This file has what the
 * agent's guide, the checker, the server and the page must agree on: the
 * choices, the colours and icons, and the cover given to a lab that has none.
 * `lib/server/labs/app-cover.ts` finds the files.
 */

/** File an agent draws its cover in, unless it names another. */
export const LAB_COVER_FILE = "cover.svg"

/** Folder in a lab where the checker keeps its pictures. */
export const LAB_PICTURES = ".check"

/** The checker's picture of the lab on a computer, used as its preview. */
export const LAB_PREVIEW_FILE = `${LAB_PICTURES}/computer.png`

/** Largest cover file shown. */
export const MAX_LAB_COVER_BYTES = 3 * 1024 * 1024

/**
 * Colours for covers, so the page looks like one set. `deep` goes behind and
 * `light` on top: any `light` reads clearly on any `deep`.
 */
export const LAB_COLORS = {
  blue: { deep: "#2457b8", light: "#b5d3ff" },
  violet: { deep: "#5b3fc4", light: "#d6caff" },
  pink: { deep: "#9c3160", light: "#ffc2d8" },
  orange: { deep: "#a8421f", light: "#ffcbb0" },
  yellow: { deep: "#855a0c", light: "#ffdf8f" },
  green: { deep: "#0f6b55", light: "#a8ecd2" },
  teal: { deep: "#0e6478", light: "#a8e7f3" },
  grey: { deep: "#465366", light: "#dbe3ee" },
} as const

/** Name of a cover colour. */
export type LabColor = keyof typeof LAB_COLORS

/** Every cover colour, in the order shown to agents. */
export const LAB_COLOR_NAMES = Object.keys(LAB_COLORS) as LabColor[]

/**
 * Icons for covers, each with words in a lab's title that suggest it when the
 * agent chose nothing. Earlier ones win. `components/labs/lab-cover.tsx` draws them.
 */
export const LAB_ICONS = {
  database: ["sql", "database", "databases", "query", "queries", "joins", "table", "tables"],
  network: ["network", "networks", "packet", "packets", "routing", "tcp"],
  terminal: ["shell", "terminal", "command", "linux", "unix"],
  code: ["code", "coding", "programming", "python", "javascript", "java", "algorithm", "algorithms"],
  chip: ["processor", "cpu", "assembly", "circuit", "circuits", "logic", "memory"],
  robot: ["robot", "robots", "learning", "neural", "ai"],
  tree: ["tree", "trees", "graph", "graphs"],
  shield: ["security", "attack", "attacks"],
  key: ["encryption", "cipher", "ciphers", "cryptography"],
  dna: ["gene", "genes", "genetics", "dna", "mutate", "mutation", "protein"],
  atom: ["atom", "atoms", "quantum", "nuclear", "particle", "particles"],
  flask: ["acid", "titration", "chemistry", "reaction", "reactions", "chemical", "molecule"],
  microscope: ["cell", "cells", "biology", "bacteria", "virus"],
  heart: ["heart", "blood", "circulation"],
  brain: ["brain", "memory", "psychology", "stroop", "attention", "mind"],
  medicine: ["drug", "drugs", "medicine", "dose", "clinical", "patient"],
  leaf: ["plant", "plants", "ecology", "ecosystem", "photosynthesis"],
  weather: ["weather", "climate", "atmosphere"],
  planet: ["planet", "planets", "orbit", "orbits", "space", "gravity", "astronomy"],
  magnet: ["magnet", "magnetic", "field", "fields", "electromagnetism"],
  wave: ["wave", "waves", "sound", "signal", "signals", "frequency"],
  rocket: ["rocket", "motion", "force", "forces", "velocity"],
  calculator: ["algebra", "arithmetic", "calculation", "calculations", "accounting"],
  function: ["function", "functions", "calculus", "derivative", "derivatives", "integral", "integrals"],
  shapes: ["geometry", "triangle", "vectors", "matrix", "matrices", "shapes"],
  dice: ["probability", "chance", "random", "statistics"],
  chart: ["chart", "charts", "data", "trend", "forecast"],
  money: ["money", "tax", "economics", "supply", "demand", "price", "prices", "market", "finance"],
  shop: ["shop", "store", "coffee", "business", "customers", "stock"],
  factory: ["factory", "production", "engineering"],
  law: ["law", "contract", "contracts", "case", "legal", "court"],
  bank: ["government", "politics", "parliament", "constitution", "bank"],
  castle: ["history", "medieval", "war", "crisis", "empire"],
  map: ["map", "maps", "geography", "city", "cities"],
  globe: ["world", "international", "global"],
  language: ["language", "grammar", "vocabulary", "translate", "french", "spanish", "german", "latin"],
  book: ["novel", "chapter", "reading", "literature", "text"],
  quill: ["sonnet", "poem", "poetry", "essay", "writing", "shakespeare"],
  music: ["music", "ear", "chord", "chords", "interval", "intervals", "rhythm"],
  paint: ["art", "colour", "colours", "design", "painting"],
  clock: ["timeline", "time", "schedule", "scheduling"],
  target: ["exam", "test", "practice", "drill"],
  game: ["game", "platformer", "arcade", "play"],
  puzzle: ["puzzle", "puzzles", "match", "sort"],
} as const satisfies Record<string, readonly string[]>

/** Name of a cover icon. */
export type LabIcon = keyof typeof LAB_ICONS

/** Every cover icon, in the order shown to agents. */
export const LAB_ICON_NAMES = Object.keys(LAB_ICONS) as LabIcon[]

/** What a `lab.json` asks for as its cover. */
export type LabCoverChoice =
  | { kind: "art"; file: string }
  | { kind: "icon"; icon: LabIcon; color: LabColor; background: LabColor }
  | { kind: "preview" }

/**
 * A cover ready to show. `version` changes with its file, so a new picture
 * isn't hidden by one the browser kept.
 */
export type LabCover =
  | { kind: "art" | "preview"; version: string }
  | { kind: "icon"; icon: LabIcon; color: LabColor; background: LabColor }

/** Whether a value is a cover colour. */
export function isLabColor(value: unknown): value is LabColor {
  return typeof value === "string" && Object.hasOwn(LAB_COLORS, value)
}

/** Whether a value is a cover icon. */
export function isLabIcon(value: unknown): value is LabIcon {
  return typeof value === "string" && Object.hasOwn(LAB_ICONS, value)
}

/** Kinds of picture a cover can be, by the end of the file's name. */
const COVER_TYPES: Record<string, string> = {
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
}

/** Returns the media type of a cover file, or undefined when it can't be one. */
export function labCoverType(file: string): string | undefined {
  return COVER_TYPES[file.split(".").pop()?.toLowerCase() ?? ""]
}

/**
 * Reads the `cover` of a `lab.json`.
 * @returns What was chosen, null when nothing was, or what is wrong with it in words for the agent.
 */
export function parseLabCover(value: unknown): LabCoverChoice | null | { problem: string } {
  if (value === undefined || value === null) return null
  if (value === "preview") return { kind: "preview" }
  if (typeof value === "string") {
    // Only a file beside lab.json, so a cover can never point outside the lab.
    if (!/^[A-Za-z0-9][A-Za-z0-9 _.-]{0,79}$/.test(value) || !labCoverType(value))
      return { problem: `"cover" has to be an SVG, PNG, JPEG or WebP file beside lab.json, such as "${LAB_COVER_FILE}"` }
    return { kind: "art", file: value }
  }
  if (typeof value !== "object" || Array.isArray(value)) return { problem: '"cover" isn\'t a file name, an icon or "preview"' }
  const { icon, color, background } = value as Record<string, unknown>
  if (!isLabIcon(icon)) return { problem: `there is no icon called "${String(icon)}". Choose from: ${LAB_ICON_NAMES.join(", ")}` }
  for (const name of [color, background])
    if (name !== undefined && !isLabColor(name))
      return { problem: `there is no colour called "${String(name)}". Choose from: ${LAB_COLOR_NAMES.join(", ")}` }
  const behind = isLabColor(background) ? background : isLabColor(color) ? color : colorFor(icon)
  return { kind: "icon", icon, color: isLabColor(color) ? color : behind, background: behind }
}

/** Picks a colour for some words, the same one every time. */
function colorFor(text: string): LabColor {
  let sum = 7
  for (const character of text) sum = (sum * 31 + character.codePointAt(0)!) >>> 0
  return LAB_COLOR_NAMES[sum % LAB_COLOR_NAMES.length]
}

/** Gives a lab with no cover an icon that suits its title and a colour that stays the same. */
export function defaultLabCover(title: string): Extract<LabCover, { kind: "icon" }> {
  const words = new Set(title.toLowerCase().split(/[^a-z]+/))
  const icon = LAB_ICON_NAMES.find((name) => LAB_ICONS[name].some((word) => words.has(word))) ?? "puzzle"
  const color = colorFor(title)
  return { kind: "icon", icon, color, background: color }
}
