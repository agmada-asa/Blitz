/**
 * Reads a lab as text, for a chat message that mentions it: its code, and what
 * the learner has done in it.
 *
 * Only plain files inside the lab's own folder are read. Links, hidden files
 * such as `.env`, anything named like a key, and downloaded packages are left
 * out, since what is read here goes to an AI provider.
 */

import { readdir, readFile, stat } from "node:fs/promises"
import { extname, join } from "node:path"

import { LAB_MANIFEST } from "../../labs/app.ts"
import { NOT_CODE, WRITTEN_BY_LAB } from "./app-folders.ts"

/** Folder at the top of a lab where it keeps the learner's work. */
const LAB_DATA = "data"

/** Files that are text worth reading, by their ending. */
const TEXT_FILE =
  /\.(m?[jt]sx?|cjs|json|html?|css|md|txt|csv|sql|py|rb|go|rs|java|kt|swift|c|h|cc|cpp|hpp|cs|php|sh|ya?ml|toml|xml|svelte|vue|astro)$/i

/** Generated or private files that would crowd out the lab's own code, or shouldn't leave the computer. */
const LEFT_OUT = /(^(package-lock|npm-shrinkwrap)\.json$|-lock\.(json|ya?ml)$|\.min\.|\.map$|secret|credential|\.pem$|\.key$)/i

/** Folders of built code, which repeat the source. */
const BUILT = new Set(["dist", "build", "out", "target", "vendor"])

/** Most files read, and most characters kept of each. */
const MAX_FILES = 80
const MAX_FILE_CHARACTERS = 60_000

/** Largest file opened at all. */
const MAX_FILE_BYTES = 2_000_000

/** Most tables read from one database, and most of each table's latest rows. */
const MAX_TABLES = 12
const MAX_ROWS = 20

/** Longest value kept from a database. */
const MAX_VALUE_CHARACTERS = 300

/** The parts of Node's own SQLite this uses; its types aren't in this version of `@types/node`. */
type Sqlite = {
  DatabaseSync: new (path: string, options: { readOnly: boolean }) => {
    prepare: (sql: string) => { all: () => Record<string, unknown>[] }
    close: () => void
  }
}

/** Lists a folder's files a level at a time, as paths inside the lab's, so its own come before the depths. */
async function labFiles(root: string, start: string): Promise<string[]> {
  const files: string[] = []
  const folders = [start]
  for (const prefix of folders) {
    const entries = await readdir(join(root, prefix), { withFileTypes: true }).catch(() => [])
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (entry.name.startsWith(".") || NOT_CODE.has(entry.name) || LEFT_OUT.test(entry.name)) continue
      // A link is neither a file nor a folder here, so nothing outside the lab is read.
      if (entry.isDirectory() && !BUILT.has(entry.name) && (prefix || entry.name !== LAB_DATA))
        folders.push(`${prefix}${entry.name}/`)
      if (entry.isFile()) files.push(`${prefix}${entry.name}`)
    }
    if (files.length > MAX_FILES * 4) break
  }
  return files
}

/** Reads one text file, cut to `MAX_FILE_CHARACTERS`, or null when it is too big or can't be read. */
async function textFile(path: string): Promise<string | null> {
  const info = await stat(path).catch(() => null)
  if (!info?.size || info.size > MAX_FILE_BYTES) return null
  const text = await readFile(path, "utf8").catch(() => null)
  return text?.includes("\0") ? null : (text?.slice(0, MAX_FILE_CHARACTERS).trim() ?? null)
}

/** Writes a database's tables out as JSON lines, the latest rows of each. Null when it can't be read. */
async function databaseText(path: string): Promise<string | null> {
  try {
    const { DatabaseSync } = (await import("node:sqlite" as string)) as Sqlite
    const database = new DatabaseSync(path, { readOnly: true })
    try {
      const tables = database
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .all()
        .slice(0, MAX_TABLES)
        .map(({ name }) => String(name))
      return tables
        .map((name) => {
          const table = `"${name.replaceAll('"', '""')}"`
          const [{ total }] = database.prepare(`SELECT count(*) AS total FROM ${table}`).all()
          const rows = database.prepare(`SELECT * FROM ${table} LIMIT ${MAX_ROWS} OFFSET max(0, ${Number(total)} - ${MAX_ROWS})`).all()
          const lines = rows.map((row) =>
            JSON.stringify(row, (_, value: unknown) =>
              value instanceof Uint8Array
                ? "[binary]"
                : typeof value === "string" && value.length > MAX_VALUE_CHARACTERS
                  ? `${value.slice(0, MAX_VALUE_CHARACTERS)}…`
                  : value
            )
          )
          return [`Table ${name}, ${Number(total)} rows${rows.length < Number(total) ? ", latest" : ""}:`, ...lines].join("\n")
        })
        .join("\n\n")
    } finally {
      database.close()
    }
  } catch {
    // Older Node.js has no SQLite, and a database can be locked or another kind of file.
    return null
  }
}

/** Reads the files at some paths, each under its name. */
async function readAll(root: string, paths: readonly string[]): Promise<string[]> {
  const parts: string[] = []
  for (const path of paths) {
    if (parts.length >= MAX_FILES) break
    const full = join(root, path)
    const text = TEXT_FILE.test(path)
      ? await textFile(full)
      : /^\.(sqlite3?|db|db3)$/i.test(extname(path))
        ? await databaseText(full)
        : null
    if (text) parts.push(`--- ${path} ---\n${text}`)
  }
  return parts
}

/**
 * Reads a lab's folder.
 *
 * @param root - The lab's folder; see `labFolderPath`.
 * @returns Its code, and the learner's saved work; either is empty when there is none that can be read.
 */
export async function readLabText(root: string): Promise<{ code: string; work: string }> {
  const code = (await labFiles(root, "")).filter(
    (path) => path !== LAB_MANIFEST && !WRITTEN_BY_LAB.test(path)
  )
  // Its own words first, then code, then data files it came with.
  const order = (path: string) => (/\.md$/i.test(path) ? 0 : /\.(json|csv|txt|ya?ml|toml|css)$/i.test(path) ? 2 : 1)
  const work = await labFiles(root, `${LAB_DATA}/`)
  return {
    code: (await readAll(root, code.sort((a, b) => order(a) - order(b)))).join("\n\n"),
    work: (await readAll(root, work)).join("\n\n"),
  }
}
