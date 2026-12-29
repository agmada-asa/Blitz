/**
 * What a lab is: a real app in its own folder, built by a coding agent.
 *
 * Every folder in a project's `Labs/` folder that holds a readable `lab.json`
 * is a lab, whoever made it: a Blitz chat, the Labs page, or an agent opened in
 * the folder by hand. This file has the parts that need neither a server nor a
 * browser: reading `lab.json`, naming folders, and the message that asks for a
 * lab. `lib/server/labs/app-guide.ts` has the instructions the agent follows.
 */
import { cutText, cutTextToEnd } from "../cut-text.ts"
import { parseLabCover, type LabCoverChoice } from "./cover.ts"

/** Folder of labs inside a project's folder. */
export const LABS_DIRECTORY = "Labs"

/** File that describes a lab, at the top of its folder. */
export const LAB_MANIFEST = "lab.json"

/** Most characters in a request for a lab or a change to one. The chat takes 4,000, which leaves room for what is written around it. */
export const MAX_LAB_REQUEST_CHARACTERS = 3_500

/** Longest a chat turn that may build a lab can take. Installing, building and checking an app is slow. */
export const LAB_BUILD_TIMEOUT_MS = 60 * 60 * 1000

/** What `lab.json` says about a lab. */
export type LabManifest = {
  title: string
  summary: string
  /** Shell command that starts the lab, run in its folder. */
  start: string
  /** The picture it wants on the Labs page, or null when it didn't choose one that can be used. */
  cover: LabCoverChoice | null
}

/** Most characters of a title, summary and start command. */
export const MANIFEST_LIMITS = { title: 80, summary: 240, start: 500 } as const

/**
 * Returns a string field on one line, or nothing when it is missing or empty.
 * Half a character an agent or an older cut left in the file is replaced.
 */
function field(value: unknown, maximum: number): string | undefined {
  if (typeof value !== "string") return undefined
  // Convex compiles this file too, without `toWellFormed`. With `u`, this matches only half characters.
  const line = value.replace(/\s+/g, " ").trim().replace(/\p{Surrogate}/gu, "\uFFFD")
  return cutText(line, maximum) || undefined
}

/**
 * Reads the text of a `lab.json`.
 * @returns The manifest, or null when it isn't JSON or lacks a title. `start` defaults to `npm start`.
 */
export function parseLabManifest(text: string): LabManifest | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const fields = value as Record<string, unknown>
  const title = field(fields.title, MANIFEST_LIMITS.title)
  if (!title) return null
  const cover = parseLabCover(fields.cover)
  return {
    title,
    summary: field(fields.summary, MANIFEST_LIMITS.summary) ?? "",
    start: field(fields.start, MANIFEST_LIMITS.start) ?? "npm start",
    // A cover that can't be used is no reason to hide the lab.
    cover: cover && "problem" in cover ? null : cover,
  }
}

/**
 * Puts a new title and summary in the text of a `lab.json`, leaving the rest as it is.
 * @returns The new text with the title and summary as they will be read, or null when the file can't be read or the title is empty.
 */
export function describeLabManifest(
  text: string,
  details: { title: string; summary: string }
): { text: string; title: string; summary: string } | null {
  if (!parseLabManifest(text)) return null
  const title = field(details.title, MANIFEST_LIMITS.title)
  if (!title) return null
  const summary = field(details.summary, MANIFEST_LIMITS.summary) ?? ""
  const fields = JSON.parse(text) as Record<string, unknown>
  return { text: `${JSON.stringify({ ...fields, title, summary }, null, 2)}\n`, title, summary }
}

/** Whether a folder name is one Blitz will open: plain characters, and never a path or a hidden folder. */
export function isLabFolderName(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,79}$/.test(name) && !name.includes("..")
}

/** Folders in `Labs/` that Blitz writes for agents, which are never labs. */
export const RESERVED_LAB_FOLDERS: readonly string[] = ["material", "look"]

/** Names Windows keeps for devices, which can't be folders there. */
const DEVICE_NAME = /^(con|prn|aux|nul|com\d|lpt\d)$/

/** Words that say nothing about a lab, left out of its folder name. */
const FILLER = new Set(
  "a an the of for to and or with in on my me i that this some please make build create give want let lab labs app where which so can".split(" ")
)

/**
 * Names a lab's folder after its request, such as `practise-sql-joins`.
 * @param taken Names already in use, which get a number after them.
 */
export function labFolderName(request: string, taken: readonly string[]): string {
  const words = request
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((word) => word && !FILLER.has(word))
  const base = words.slice(0, 5).join("-").slice(0, 48).replace(/-+$/, "") || "lab"
  const used = new Set([...RESERVED_LAB_FOLDERS, ...taken.map((name) => name.toLowerCase())])
  if (!used.has(base) && !DEVICE_NAME.test(base)) return base
  let number = 2
  while (used.has(`${base}-${number}`)) number += 1
  return `${base}-${number}`
}

/** Writes the chat message that asks for a new lab in a given folder. */
export function labRequestMessage(request: string, folder: string, unitTitle?: string): string {
  return [
    `Make a lab: ${request.trim()}`,
    unitTitle ? `Base it on the unit "${unitTitle}".` : "",
    `Put it in ${LABS_DIRECTORY}/${folder}.`,
  ]
    .filter(Boolean)
    .join("\n\n")
}

/** Writes the chat message that asks for a change to a lab. */
export function labChangeMessage(request: string, title: string, folder: string): string {
  return `Change the lab "${title}" in ${LABS_DIRECTORY}/${folder}: ${request.trim()}\n\nKeep what I've done in it.`
}

/** Quotes the end of what a lab printed, or nothing when it printed nothing. */
function labOutput(log: string): string {
  const output = cutTextToEnd(log.trim(), 2_500)
  return output ? `This is the end of its output:\n\n\`\`\`text\n${output.replaceAll("```", "'''")}\n\`\`\`` : ""
}

/** Writes the chat message that asks for a lab that won't start to be fixed. */
export function labFixMessage(title: string, folder: string, log: string): string {
  return [
    `The lab "${title}" in ${LABS_DIRECTORY}/${folder} doesn't start. Find out why and fix it, and keep what I've done in it.`,
    labOutput(log),
  ]
    .filter(Boolean)
    .join("\n\n")
}

/** A lab Blitz tried that didn't open, with why and the end of its output. */
export type FailedLab = { folder: string; title: string; error: string; log: string }

/** What the Labs page says of a lab that Blitz tried and couldn't open. Opening it takes that away. */
export const LAB_NOT_OPENING = "This lab doesn't open yet."

/** Most times an agent is sent back to labs that don't open before the learner is told. */
export const MAX_LAB_RETRIES = 2

/** Tells an agent that labs it called finished don't open. It goes on with the same reply, and the learner doesn't see this. */
export function labRetryMessage(labs: readonly FailedLab[]): string {
  return [
    "This is from Blitz, not the student. Blitz opened what you made the way the student will, and it doesn't work yet.",
    ...labs.flatMap((lab) => [`"${lab.title}" in ${LABS_DIRECTORY}/${lab.folder}: ${lab.error}`, labOutput(lab.log)]),
    `Find out why and fix it, and keep what the student has done in it. Run the check in ${LABS_DIRECTORY}/AGENTS.md before you finish. What you write goes after your reply so far, so end with a sentence or two saying what was wrong and whether it opens now.`,
  ]
    .filter(Boolean)
    .join("\n\n")
}

/** Tells an agent that ended its turn without making the lab it was asked for to make it. The learner doesn't see this. */
export function labUnmadeMessage(folder: string): string {
  return `This is from Blitz, not the student. You finished without making the lab: ${LABS_DIRECTORY}/${folder} has no ${LAB_MANIFEST}. Make it now, following ${LABS_DIRECTORY}/AGENTS.md to the end, and don't stop to say what you are going to do. Only if you can't start without an answer from the student, ask that one question instead. What you write goes after your reply so far.`
}

/** Says at the end of a reply that labs still don't open, whatever the agent wrote. */
export function labStillFailingNote(labs: readonly FailedLab[]): string {
  const titles = labs.map((lab) => `"${lab.title}"`).join(" and ")
  return `Blitz tried ${titles} and ${labs.length === 1 ? "it doesn't" : "they don't"} open yet. Open ${labs.length === 1 ? "it" : "each one"} from the Labs page and press **Fix it** to try again.`
}
