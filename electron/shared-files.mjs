/**
 * Opens `.blitz` files from Finder in the app's window, and fetches ones it
 * made for the Mac's share menu. The app's own routes do the reading and
 * writing (`app/api/share`); this only passes files to and from them.
 *
 * This module has no Electron imports so it can be tested on its own.
 */

import { openAsBlob } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import { basename, join } from "node:path"

/** The ending of files Blitz shares. */
const EXTENSION = "blitz"

/** The type macOS knows them by. */
const FILE_TYPE = "dev.blitz.share"

/** Name of the files' Finder icon in the app's resources. `scripts/desktop-icons.mjs` draws it. */
export const SHARED_FILE_ICON = "BlitzFile"

/**
 * `Info.plist` entries that make `.blitz` files open in Blitz with a
 * double-click. Used by both scripts that build the Mac app.
 */
export const SHARED_FILE_INFO = {
  UTExportedTypeDeclarations: [
    {
      UTTypeIdentifier: FILE_TYPE,
      UTTypeDescription: "Blitz file",
      UTTypeIconFile: `${SHARED_FILE_ICON}.icns`,
      // Not a zip archive, or Archive Utility and mail apps would offer to unpack it.
      UTTypeConformsTo: ["public.data"],
      UTTypeTagSpecification: { "public.filename-extension": [EXTENSION] },
    },
  ],
  CFBundleDocumentTypes: [
    {
      CFBundleTypeName: "Blitz file",
      CFBundleTypeIconFile: `${SHARED_FILE_ICON}.icns`,
      CFBundleTypeRole: "Viewer",
      LSHandlerRank: "Owner",
      LSItemContentTypes: [FILE_TYPE],
    },
  ],
}

/**
 * Tells a file apart from a `blitz://` link, since both wait in one queue.
 * @param {string} opened What macOS handed to the app.
 */
export function isSharedFile(opened) {
  return opened.startsWith("/") && opened.toLowerCase().endsWith(`.${EXTENSION}`)
}

/**
 * Has Blitz read a file.
 * @param {string} path The file.
 * @param {string} origin The app's origin, such as `http://127.0.0.1:3007`.
 * @returns {Promise<string>} The page that asks where to add it, or that says why it can't be.
 * @throws When the file or Blitz can't be read from.
 */
export async function sharedFilePage(path, origin) {
  const response = await fetch(`${origin}/api/share/import`, { method: "POST", body: await openAsBlob(path) })
  const answer = await response.json().catch(() => ({}))
  const page = new URL("/", origin)
  if (answer.token) page.searchParams.set("import", answer.token)
  else if (answer.problem) {
    page.searchParams.set("import", answer.problem)
    page.searchParams.set("file", basename(path))
  } else throw new Error(answer.error ?? "Blitz couldn't read this file.")
  return page.href
}

/**
 * Saves a file Blitz made, so it can be handed to another app.
 * @param {unknown} token What `/api/share/export` called it.
 * @param {string} origin The app's origin.
 * @param {string} directory Where to put it. Each file gets a folder of its own there.
 * @returns {Promise<string>} Its path, with the name the learner saw.
 * @throws When there is no such file.
 */
export async function saveMadeFile(token, origin, directory) {
  if (typeof token !== "string" || !/^[a-f0-9]{32}$/.test(token)) throw new Error("Unknown file.")
  const response = await fetch(`${origin}/api/share/export/${token}`)
  if (!response.ok) throw new Error("This file isn't here any more. Share it again.")
  const name = /filename\*=UTF-8''([^;]+)/.exec(response.headers.get("content-disposition") ?? "")?.[1]
  const folder = join(directory, token)
  await mkdir(folder, { recursive: true })
  const path = join(folder, basename(name ? decodeURIComponent(name) : `Shared.${EXTENSION}`))
  await writeFile(path, response.body ?? "")
  return path
}
