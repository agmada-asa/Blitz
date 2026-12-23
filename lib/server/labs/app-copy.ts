/**
 * Makes a copy of a lab to try out, so that a check never runs beside the lab
 * the learner has open or answers tasks in their saved work.
 *
 * Used by `scripts/check-lab.ts`, so it has no Blitz imports of its own.
 */
import { constants } from "node:fs"
import { cp, lstat, mkdtemp, realpath, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join, relative, sep } from "node:path"

/** Files that say a program is running on the learner's data, such as a database's. It isn't running on the copy. */
const IN_USE = /\.(pid|lock)$/i

/** A copy of a lab, and a way to delete it. */
export type LabCopy = { folder: string; remove: () => Promise<void> }

/**
 * Copies a lab's folder to a temporary one, with the learner's work in `data/`.
 * Its installed packages are linked rather than copied, and the pictures from
 * earlier checks are left out. Where the disk can share unchanged files between
 * copies, as a Mac's does, this takes almost no space or time.
 */
export async function copyLab(folder: string): Promise<LabCopy> {
  const around = await realpath(await mkdtemp(join(tmpdir(), "blitz-check-")))
  const copy = join(around, basename(folder))
  const remove = () => rm(around, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  try {
    await cp(folder, copy, {
      recursive: true,
      verbatimSymlinks: true,
      mode: constants.COPYFILE_FICLONE,
      filter: async (path) => {
        const inside = relative(folder, path)
        if (inside === "node_modules" || inside === ".check") return false
        if (inside.startsWith(`data${sep}`) && IN_USE.test(path)) return false
        // A database's socket can't be copied, and a file can go while its folder is being read.
        const entry = await lstat(path).catch(() => null)
        return Boolean(entry && (entry.isFile() || entry.isDirectory() || entry.isSymbolicLink()))
      },
    })
    const packages = join(folder, "node_modules")
    if (await lstat(packages).catch(() => null)) await symlink(packages, join(copy, "node_modules"), "junction")
  } catch (error) {
    await remove()
    throw error
  }
  return { folder: copy, remove }
}
