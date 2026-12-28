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

import { PROJECT_SOURCES_DIRECTORY, PROJECT_STATE_DIRECTORY } from "./project-agent.ts"

/** Tool input fields that name the file being changed, across the runtimes. */
const PATH_FIELDS = ["file_path", "notebook_path", "filePath", "path", "destination"] as const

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

/** Resolves links in the part of a path that exists, so one can't lead out of the folder. */
async function realPath(path: string): Promise<string> {
  try {
    return await fs.realpath(path)
  } catch {
    const parent = dirname(path)
    return parent === path ? path : join(await realPath(parent), basename(path))
  }
}

/**
 * Returns whether a file change stays where Accept edits lets the agent write:
 * inside the folder, but not in the learner's originals (`Sources`) or
 * Blitz's own records (`.blitz`). A change that names no path isn't covered,
 * since there is nothing to check.
 *
 * @param directory - Absolute folder the chat's agent works in.
 */
export async function editsStayInFolder(
  request: ApprovalRequest,
  directory: string
): Promise<boolean> {
  const paths = editedPaths(request)
  if (!paths.length) return false
  const root = await realPath(resolve(directory))
  for (const path of paths) {
    const inside = relative(root, await realPath(resolve(directory, path)))
    if (!inside || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside))
      return false
    // The Mac's disk ignores case, so `sources` is the same folder.
    const top = inside.split(sep)[0].toLowerCase()
    if (top === PROJECT_SOURCES_DIRECTORY.toLowerCase() || top === PROJECT_STATE_DIRECTORY)
      return false
  }
  return true
}
