/**
 * Finds the picture an app lab is shown with.
 *
 * A lab's `lab.json` says what it wants. When that is a file that is missing
 * or can't be shown, or it wants nothing, the checker's own picture of the lab
 * is used. With no picture either, the page picks an icon (`defaultLabCover`).
 */
import { readFile, realpath, stat } from "node:fs/promises"
import { join, sep } from "node:path"

import {
  LAB_PREVIEW_FILE,
  labCoverType,
  MAX_LAB_COVER_BYTES,
  type LabCover,
  type LabCoverChoice,
} from "../../labs/cover.ts"

/** A cover's file, checked to be one that can be shown. */
type CoverFile = { kind: "art" | "preview"; path: string; type: string; version: string }

/** Checks one file of a lab. Null when it is missing, too large, or a link to somewhere outside the lab. */
async function coverFile(root: string, kind: CoverFile["kind"], file: string): Promise<CoverFile | null> {
  const type = labCoverType(file)
  if (!type) return null
  try {
    const [folder, path] = await Promise.all([realpath(root), realpath(join(root, file))])
    const info = await stat(path)
    if (!path.startsWith(folder + sep) || !info.isFile() || !info.size || info.size > MAX_LAB_COVER_BYTES) return null
    return { kind, path, type, version: `${info.size.toString(36)}-${Math.round(info.mtimeMs).toString(36)}` }
  } catch {
    return null
  }
}

/** Finds the file to show for a choice: its art, or else the preview. */
async function findCoverFile(root: string, choice: LabCoverChoice | null): Promise<CoverFile | null> {
  const art = choice?.kind === "art" ? await coverFile(root, "art", choice.file) : null
  return art ?? coverFile(root, "preview", LAB_PREVIEW_FILE)
}

/**
 * Settles what a lab is shown with.
 * @param root The lab's folder.
 * @returns The cover, or null when there is nothing to show and the page should pick an icon.
 */
export async function resolveLabCover(root: string, choice: LabCoverChoice | null): Promise<LabCover | null> {
  if (choice?.kind === "icon") return choice
  const file = await findCoverFile(root, choice)
  return file && { kind: file.kind, version: file.version }
}

/** Reads the picture a lab is shown with. Null when it is shown with an icon. */
export async function readLabCover(
  root: string,
  choice: LabCoverChoice | null
): Promise<{ bytes: Uint8Array<ArrayBuffer>; type: string; version: string } | null> {
  if (choice?.kind === "icon") return null
  const file = await findCoverFile(root, choice)
  return file && { bytes: new Uint8Array(await readFile(file.path)), type: file.type, version: file.version }
}
