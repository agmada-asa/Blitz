/**
 * Where `.blitz` files wait on disk: finished ones in `Exports/<token>/` and
 * opened ones in `Imports/<token>/`, both in the data folder. They are swept
 * while Blitz runs, so a file nobody came back for is gone within a day or so.
 */
import { readdir, rm, stat } from "node:fs/promises"
import { join } from "node:path"

import { getDataRoot } from "../project-files.ts"

/** How long a file is kept. */
const KEEP_MS = 24 * 60 * 60 * 1000

/** How often the folders are swept. */
const SWEEP_MS = 60 * 60 * 1000

/** The folder finished files wait in. */
export const exportsFolder = () => join(getDataRoot(), "Exports")

/** The folder opened files wait in until the learner decides. */
export const importsFolder = () => join(getDataRoot(), "Imports")

/** Whether a value has the form of a token, which names a folder. */
export function isShareToken(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{32}$/.test(value)
}

/** Deletes files nobody came back for. */
export async function cleanShareFolder(folder: string): Promise<void> {
  const now = Date.now()
  for (const name of await readdir(folder).catch(() => [])) {
    if (!isShareToken(name)) continue
    const path = join(folder, name)
    const info = await stat(path).catch(() => null)
    // The folder's date changes when something in it is added or removed, so one being added now is never old.
    if (info && info.mtimeMs < now - KEEP_MS) await rm(path, { recursive: true, force: true })
  }
}

/** Sweeps both folders now and every hour from now on. */
export function sweepShareFolders(): void {
  const sweep = () =>
    void Promise.all([exportsFolder(), importsFolder()].map(cleanShareFolder)).catch((error: unknown) =>
      console.warn("Old shared files could not be deleted", error)
    )
  sweep()
  setInterval(sweep, SWEEP_MS).unref()
}
