/**
 * Locates and reads `BLITZ.md`, the learner-facing guide to how Blitz works.
 *
 * The same file is shown at `/guide`, with its short first part in Settings'
 * Guide tab, pointed to from chat and Teach prompts
 * so an agent can read it when someone asks how Blitz works, and returned by
 * the MCP server's `how_blitz_works` tool. Like the other bundled scripts, it
 * is resolved from the server's working directory, which is the checkout or
 * the installed release.
 */

import { readFile } from "node:fs/promises"
import { join } from "node:path"

/** Absolute path to the guide in the running checkout or release. */
export const BLITZ_GUIDE_PATH = join(process.cwd(), "BLITZ.md")

/**
 * One prompt line telling an agent where the guide is. Agents without file
 * tools simply skip it; the line costs a few tokens per turn.
 */
export const BLITZ_GUIDE_PROMPT = `If the learner asks how Blitz itself works (its features, screens, settings or where something is), read the guide at ${BLITZ_GUIDE_PATH} and answer from it rather than guessing.`

/** The heading that ends the guide's short part. */
const DETAIL_HEADING = "\n## In detail\n"

/** Returns the guide without its title line, for a page that shows its own title. */
export function guideBody(guide: string): string {
  return guide.replace(/^# .*\n+/, "")
}

/** Returns only the guide's short first part, or all of it when nothing marks where that ends. */
export function guideSummary(guide: string): string {
  return guideBody(guide).split(DETAIL_HEADING)[0].trimEnd()
}

/**
 * Reads the guide's Markdown.
 * @returns The file's text, or null when it is missing from this install.
 */
export async function readBlitzGuide(): Promise<string | null> {
  try {
    return await readFile(BLITZ_GUIDE_PATH, "utf8")
  } catch {
    return null
  }
}
