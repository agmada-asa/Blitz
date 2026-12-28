/**
 * Works out where a request to change files would write.
 *
 * Accept edits covers the folder a chat works in and nothing else, but not
 * every runtime can hold an agent to that: Claude Code can, Codex does it with
 * its sandbox, and OpenCode and Antigravity ask Blitz about each edit. So
 * before Blitz accepts an edit on the learner's behalf, it checks here that
 * every path is inside the folder, and outside the parts agents leave alone.
 */

import type { ApprovalRequest } from "agent-engines"
import { promises as fs } from "node:fs"
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path"

import { LABS_DIRECTORY } from "../labs/app.ts"
import { PROJECT_SOURCES_DIRECTORY } from "./project-agent.ts"

/** Tool input fields that name the file being changed, across the runtimes. */
const PATH_FIELDS = ["file_path", "notebook_path", "filePath", "path", "destination"] as const

/**
 * Folders at the top of a project whose changes are always the learner's to
 * allow: their originals, and labs, whose code Blitz runs on their computer.
 * Lower case, since the Mac's disk ignores case.
 */
const ASKED_FOLDERS: ReadonlySet<string> = new Set(
  [PROJECT_SOURCES_DIRECTORY, LABS_DIRECTORY].map((name) => name.toLowerCase())
)

/** Links followed for one path before giving up on it, as the system does. */
const MAX_LINKS = 32

/** Returns a plain object from untrusted request data. */
function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

/** Collects the string `path` of each entry in an untrusted list. */
function entryPaths(value: unknown): string[] {
  return Array.isArray(value)
    ? value.flatMap((entry) => {
        const path = record(entry)?.path
        return typeof path === "string" ? [path] : []
      })
    : []
}

/**
 * Lists the paths a file change names: Codex's proposed changes, the input of
 * a Claude Code tool, or an ACP call's locations, diffs and input.
 */
export function editedPaths(request: ApprovalRequest): string[] {
  const input = record(request.input)
  const call = record(record(request.raw)?.toolCall)
  return [
    ...(request.changes ?? []).flatMap(({ path, movedTo }) =>
      movedTo ? [path, movedTo] : [path]
    ),
    ...PATH_FIELDS.flatMap((field) =>
      typeof input?.[field] === "string" ? [input[field]] : []
    ),
    ...entryPaths(call?.locations),
    ...entryPaths(call?.content),
  ]
}

/** Returns whether an error says that nothing is at a path. */
function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT"
}

/**
 * Resolves every link in a path, so none can lead out of the folder. Writing
 * through a link to a file that isn't there yet makes that file, so such a
 * link is followed too.
 *
 * @throws When a path can't be read, or its links never end.
 */
async function realPath(path: string, links = MAX_LINKS): Promise<string> {
  try {
    return await fs.realpath(path)
  } catch (error) {
    const parent = dirname(path)
    if (!isMissing(error) || parent === path) throw error
    const directory = await realPath(parent, links)
    const entry = join(directory, basename(path))
    const target = await fs.readlink(entry).catch((cause: unknown) => {
      // Nothing is there yet, or something that isn't a link has just been made.
      if (isMissing(cause)) return undefined
      throw cause
    })
    if (target === undefined) return entry
    if (links === 0) throw error
    return realPath(resolve(directory, target), links - 1)
  }
}

/**
 * Returns whether a path means the same to every runtime: not `~`, a URL, one
 * with spaces around it, which some trim, or one that goes back up, which can
 * come out somewhere else through a link.
 */
function isPlainPath(path: string): boolean {
  return (
    path === path.trim() &&
    !path.startsWith("~") &&
    !/^[a-z][a-z0-9+.-]*:/i.test(path) &&
    !path.split(/[\\/]/).includes("..")
  )
}

/**
 * Returns whether a file change stays where Accept edits lets the agent write:
 * inside the folder, but not in the learner's originals, in a lab, or in a
 * hidden file or folder. Hidden ones hold settings and scripts that other
 * programs run, such as `.git/hooks`, and Blitz's own records. A change that
 * names no path isn't covered, since there is nothing to check.
 *
 * @param directory - Absolute folder the chat's agent works in.
 */
export async function editsStayInFolder(
  request: ApprovalRequest,
  directory: string
): Promise<boolean> {
  const paths = editedPaths(request)
  if (!paths.length || !paths.every(isPlainPath)) return false
  try {
    const root = await realPath(resolve(directory))
    for (const path of paths) {
      const inside = relative(root, await realPath(resolve(directory, path)))
      const parts = inside.split(sep)
      // A path outside starts with `..`, which counts as hidden too.
      if (!inside || isAbsolute(inside) || parts.some((part) => part.startsWith(".")))
        return false
      if (ASKED_FOLDERS.has(parts[0].toLowerCase())) return false
    }
    return true
  } catch {
    // A path that can't be followed is the learner's to look at.
    return false
  }
}
