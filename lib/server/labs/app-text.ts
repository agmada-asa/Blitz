/**
 * Reads a lab as text, for a chat message that mentions it: its code, and what
 * the learner has done in it.
 *
 * Only plain files inside the lab's own folder are read. Links, hidden files
 * such as `.env`, anything named like a key, and downloaded packages are left
 * out, since what is read here goes to an AI provider.
 */

import { lstat, readdir, readFile, stat } from "node:fs/promises"
import { extname, join } from "node:path"

import { cutText } from "../../cut-text.ts"
import { LAB_MANIFEST } from "../../labs/app.ts"
import { NOT_CODE, WRITTEN_BY_LAB } from "./app-folders.ts"

/** Folder at the top of a lab where it keeps the learner's work. */
const LAB_DATA = "data"

/** Files that are text worth reading, by their ending. */
const TEXT_FILE =
  /\.(m?[jt]sx?|cjs|json|html?|css|md|txt|csv|sql|py|rb|go|rs|java|kt|swift|c|h|cc|cpp|hpp|cs|php|sh|ya?ml|toml|xml|svelte|vue|astro)$/i

/** Generated or private files that would crowd out the lab's own code, or shouldn't leave the computer. */
const LEFT_OUT = /(^(package-lock|npm-shrinkwrap)\.json$|-lock\.(json|ya?ml)$|\.min\.|\.map$|secret|credential|\.pem$|\.key$)/i

/** Files that hold data or notes rather than code, where a name like "token" means a real one. */
const HOLDS_DATA = /\.(json|csv|txt|md|ya?ml|toml|xml|sqlite3?|db3?)$/i

/**
 * Words in a path that say its data is private, between anything that isn't a
 * letter. Any word can run into "token" or "password", as in `accesstoken`, but
 * only some into "key", since "monkey" and "turkey" end in it too.
 */
const PRIVATE_WORD =
  /(^|[^a-z])([a-z]*(tokens?|passwords?|passwd|passphrases?)|(api|access|auth|private|client|secret|session|ssh|rsa|aws|openai|github|my)?keys?|pass|pw|auth|oauth|creds?|cookies?|service[^a-z]?accounts?|adminsdk)([^a-z]|$)/i

/**
 * Whether a file's path says that it holds something private. Code is only
 * judged by `LEFT_OUT`, since `tokens.js` is as likely to be about words.
 */
function looksPrivate(path: string): boolean {
  // "authToken.json" is two words.
  return HOLDS_DATA.test(path) && PRIVATE_WORD.test(path.replace(/([a-z])([A-Z])/g, "$1-$2"))
}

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
    prepare: (sql: string) => {
      all: () => Record<string, unknown>[]
      /** Reads whole numbers as `BigInt`; without it, one too big for a JavaScript number throws. */
      setReadBigInts: (enabled: boolean) => void
    }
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
      if (entry.isFile() && !looksPrivate(`${prefix}${entry.name}`)) files.push(`${prefix}${entry.name}`)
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
  return text?.includes("\0") ? null : (text === null ? null : cutText(text, MAX_FILE_CHARACTERS).trim())
}

/** Writes one value of a row for JSON, cutting a long one. */
function rowValue(_: string, value: unknown): unknown {
  if (typeof value === "bigint") return Number.isSafeInteger(Number(value)) ? Number(value) : String(value)
  if (value instanceof Uint8Array) return "[binary]"
  return typeof value === "string" && value.length > MAX_VALUE_CHARACTERS
    ? `${cutText(value, MAX_VALUE_CHARACTERS)}…`
    : value
}

/** Writes one table out as JSON lines, its latest rows. Empty when it can't be read. */
function tableText(database: InstanceType<Sqlite["DatabaseSync"]>, name: string): string {
  try {
    const table = `"${name.replaceAll('"', '""')}"`
    const total = Number(database.prepare(`SELECT count(*) AS total FROM ${table}`).all()[0].total)
    const latest = database.prepare(`SELECT * FROM ${table} LIMIT ${MAX_ROWS} OFFSET max(0, ${total} - ${MAX_ROWS})`)
    latest.setReadBigInts(true)
    const rows = latest.all().map((row) => JSON.stringify(row, rowValue))
    return [`Table ${name}, ${total} rows${rows.length < total ? ", latest" : ""}:`, ...rows].join("\n")
  } catch {
    // A virtual table needs an extension this doesn't have. The other tables still count.
    return ""
  }
}

/** Writes a database's tables out, the latest rows of each. Null when it can't be read. */
async function databaseText(path: string): Promise<string | null> {
  try {
    const { DatabaseSync } = (await import("node:sqlite" as string)) as Sqlite
    const database = new DatabaseSync(path, { readOnly: true })
    try {
      const tables = database
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .all()
        // A few more than are kept, since some may not be readable.
        .slice(0, MAX_TABLES * 4)
        .map(({ name }) => tableText(database, String(name)))
        .filter(Boolean)
      return tables.slice(0, MAX_TABLES).join("\n\n")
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
  // Listing a folder that is itself a link would leave the lab.
  const data = await lstat(join(root, LAB_DATA)).catch(() => null)
  const work = data?.isDirectory() ? await labFiles(root, `${LAB_DATA}/`) : []
  return {
    code: (await readAll(root, code.sort((a, b) => order(a) - order(b)))).join("\n\n"),
    work: (await readAll(root, work)).join("\n\n"),
  }
}
