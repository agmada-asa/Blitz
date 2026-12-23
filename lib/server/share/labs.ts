/**
 * Puts a lab's folder into a `.blitz` file and takes one out of it.
 *
 * Only the lab's own code goes: not the learner's work in `data/`, installed
 * packages, databases, logs, files named as keys or passwords, or anything with
 * a dot in front, which is where settings and pictures of the learner's work
 * are. The same names are left out on the way in, whatever the file says.
 */
import { lstat, mkdir, readdir, rename, rm } from "node:fs/promises"
import { join } from "node:path"

import { LABS_DIRECTORY, LAB_MANIFEST, labFolderName } from "../../labs/app.ts"
import { labFolderNames, NOT_CODE, readLabManifest, WRITTEN_BY_LAB } from "../labs/app-folders.ts"
import { markSharedLab } from "../labs/app-shared.ts"
import { ensureProjectDirectory } from "../project-files.ts"
import { ShareArchiveError, type ShareArchive, type ShareArchiveWriter } from "./archive.ts"

/** Most files one lab can have. */
const MAX_LAB_FILES = 10_000

/** Most bytes one lab can have. */
const MAX_LAB_BYTES = 500_000_000

/** How much smaller code gets once it is compressed. */
const CODE_RATIO = 0.35

/** Names people give to keys and passwords: certificates, SSH keys, and the credentials files cloud services hand out. */
const SECRET_FILE =
  /\.(pem|key|p12|pfx|jks|keystore|ppk)$|^id_(rsa|dsa|ecdsa|ed25519)|^(credentials?|secrets?|service[-_]?account.*|client[-_]secret.*|token)\.(json|ya?ml|toml|ini|txt)$/i

/** Whether a file or folder stays behind, by its name and whether it is at the top of the lab. */
function staysBehind(name: string, top: boolean): boolean {
  return (
    name.startsWith(".") ||
    NOT_CODE.has(name) ||
    WRITTEN_BY_LAB.test(name) ||
    SECRET_FILE.test(name) ||
    // `Data` is the same folder on a Mac.
    (top && name.toLowerCase() === "data")
  )
}

/** Lists the files of a lab that are shared, as paths inside its folder. */
async function sharedFiles(root: string): Promise<{ files: string[]; bytes: number }> {
  const files: string[] = []
  let bytes = 0
  const folders = [""]
  for (const prefix of folders) {
    for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
      if (staysBehind(entry.name, !prefix)) continue
      if (entry.isDirectory()) folders.push(`${prefix}${entry.name}/`)
      // Links are left out too, since they can lead anywhere.
      if (!entry.isFile()) continue
      files.push(`${prefix}${entry.name}`)
      bytes += (await lstat(join(root, prefix, entry.name))).size
      if (files.length > MAX_LAB_FILES || bytes > MAX_LAB_BYTES)
        throw new ShareArchiveError("This lab is too large to share.")
    }
  }
  return { files, bytes }
}

/** Estimates what a lab adds to a file. Null when it is too large to share. */
export async function sharedLabSize(root: string): Promise<number | null> {
  try {
    return Math.round((await sharedFiles(root)).bytes * CODE_RATIO)
  } catch (error) {
    if (error instanceof ShareArchiveError) return null
    throw error
  }
}

/** Writes a lab's code under `labs/<key>/`. */
export async function writeSharedLab(writer: ShareArchiveWriter, key: string, root: string): Promise<void> {
  for (const file of (await sharedFiles(root)).files) await writer.addFile(`labs/${key}/${file}`, join(root, file))
}

/**
 * Unpacks a lab into a project, marked as somebody else's. It appears in one
 * move, already marked, so nothing can find it half there or start it.
 * @returns The name of its folder.
 * @throws {ShareArchiveError} When what is in the file isn't a lab.
 */
export async function addSharedLab(
  archive: ShareArchive,
  key: string,
  title: string,
  projectId: string
): Promise<string> {
  const labs = join(await ensureProjectDirectory(projectId), LABS_DIRECTORY)
  await mkdir(labs, { recursive: true })
  const prefix = `labs/${key}/`
  const entries = archive
    .list(prefix)
    .map((entry) => ({ entry, path: entry.name.slice(prefix.length) }))
    .filter(({ path }) => !path.split("/").some((name, depth) => staysBehind(name, depth === 0)))
  if (entries.length > MAX_LAB_FILES || !entries.some(({ path }) => path === LAB_MANIFEST))
    throw new ShareArchiveError("The file is damaged.")
  const unpacked = join(labs, `.adding-${key}-${process.pid}-${Date.now().toString(36)}`)
  try {
    for (const { entry, path } of entries) await archive.extract(entry, join(unpacked, ...path.split("/")))
    if (!(await readLabManifest(unpacked))) throw new ShareArchiveError("The file is damaged.")
    await markSharedLab(unpacked)
    const folder = labFolderName(title, (await labFolderNames(projectId)) ?? [])
    await rename(unpacked, join(labs, folder))
    return folder
  } catch (error) {
    await rm(unpacked, { recursive: true, force: true })
    throw error
  }
}
