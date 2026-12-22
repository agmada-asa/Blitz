/**
 * Reads and compiles the example labs in `lib/labs/examples`.
 *
 * They are ordinary labs kept as source, so they are compiled on first use and
 * remembered. Their code is type-checked against the kit with the rest of the
 * repository, not each time.
 */
import { readFile } from "node:fs/promises"
import { join } from "node:path"

import { LAB_EXAMPLES, type LabExample } from "../../labs/examples.ts"
import { transpileLab } from "./compile.ts"

/** An example with its code and the script made from it. */
export type LoadedExample = LabExample & { code: string; compiled: string }

/** Examples compiled since the server started. */
const loaded = new Map<string, Promise<LoadedExample>>()

/** Reads one example and compiles it. */
async function load(example: LabExample): Promise<LoadedExample> {
  const code = await readFile(join(process.cwd(), "lib", "labs", "examples", `${example.slug}.tsx`), "utf8")
  return { ...example, code, compiled: transpileLab(code) }
}

/**
 * Returns one example, ready to run.
 * @param slug From an address, so only names in the list are read.
 */
export async function loadLabExample(slug: string): Promise<LoadedExample | null> {
  const example = LAB_EXAMPLES.find((candidate) => candidate.slug === slug)
  if (!example) return null
  let entry = loaded.get(slug)
  if (!entry) {
    entry = load(example)
    loaded.set(slug, entry)
    entry.catch(() => loaded.delete(slug))
  }
  return entry
}
