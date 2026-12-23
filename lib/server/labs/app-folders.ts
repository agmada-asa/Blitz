/**
 * A project's `Labs/` folder: what Blitz puts there for agents, and which labs it holds.
 *
 * The folder is the record of what exists. `syncLabApps` copies it to Convex,
 * where the screens read it, so a lab made in a chat, from the Labs page or by
 * hand shows up the same way, and one deleted in the Finder goes.
 */
import { createHash } from "node:crypto"
import { copyFile, lstat, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { ConvexHttpClient } from "convex/browser"

import { api } from "../../../convex/_generated/api.js"
import type { Id } from "../../../convex/_generated/dataModel.js"
import {
  describeLabManifest,
  isLabFolderName,
  LAB_MANIFEST,
  LABS_DIRECTORY,
  parseLabManifest,
  RESERVED_LAB_FOLDERS,
  type LabManifest,
} from "../../labs/app.ts"
import { labCoverType } from "../../labs/cover.ts"
import { ensureProjectDirectory } from "../project-files.ts"
import { resolveLabCover } from "./app-cover.ts"
import { labGuide } from "./app-guide.ts"
import { usesLabNode } from "./app-node.ts"
import { stopLabApp, withLabStopped } from "./app-server.ts"
import { isUntrustedLab } from "./app-shared.ts"

/** How long the course material written for agents counts as fresh. */
const MATERIAL_AGE_MS = 5 * 60 * 1000

/** A file `writeMaterial` wrote, by its name. */
const MATERIAL_FILE = /^(\d{2,}-[a-z0-9-]+\.md|README\.md)$/

/** Folders of a lab that hold other people's code or leftovers, wherever they are. */
export const NOT_CODE = new Set(["node_modules", "coverage", "venv", "__pycache__"])

/** Files that a running lab writes, wherever it keeps them: databases and logs. */
export const WRITTEN_BY_LAB = /\.(sqlite3?|db|db3)(-(wal|shm|journal))?$|\.log$/i

/** Most files read to tell whether a lab has changed. More than that go by their size and time. */
const MAX_FINGERPRINT_READS = 4_000

/** Most files looked at at all, for a lab with something enormous in its folder. */
const MAX_FINGERPRINT_FILES = 60_000

/** Largest file read to tell whether it has changed. A bigger one goes by its size and time. */
const MAX_FINGERPRINT_BYTES = 512 * 1024

/** A lab found in a project's folder. */
export type LabFolder = { folder: string; manifest: LabManifest }

/** Quotes one word for a POSIX shell. */
const quoted = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`

/** The command an agent runs for one of Blitz's own scripts. */
function scriptCommand(name: "check-lab.ts" | "setup-lab-node.ts"): string {
  const script = join(process.cwd(), "scripts", name)
  // Command Prompt knows only double quotes, and PowerShell doesn't run a program named in quotes.
  if (process.platform === "win32") return `node --experimental-strip-types "${script}"`
  // Named in full, since an agent's shell can find an older Node.js first. In the Mac app this one is Electron.
  const asNode = process.versions.electron ? "ELECTRON_RUN_AS_NODE=1 " : ""
  return `${asNode}${quoted(process.execPath)} --experimental-strip-types ${quoted(script)}`
}

/** Turns a unit's title into a file name. */
function materialName(position: number, title: string): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60)
  return `${String(position).padStart(2, "0")}-${slug || "unit"}.md`
}

/** Writes the text of the project's material, a file per unit, unless that was just done. */
async function writeMaterial(client: ConvexHttpClient, projectId: Id<"projects">, folder: string): Promise<void> {
  const list = join(folder, "README.md")
  const written = await stat(list).catch(() => null)
  if (written && written.mtimeMs > Date.now() - MATERIAL_AGE_MS) return
  const course = await client.query(api.labApps.course, { projectId })
  if (!course) return
  await mkdir(folder, { recursive: true })
  // Only what was written here before goes, in case someone has put something of their own beside it.
  for (const name of await readdir(folder)) if (MATERIAL_FILE.test(name)) await rm(join(folder, name), { force: true })
  const lines = [`# ${course.title}`, "", "The text of the course's material. `Sources/` in the project's folder has the original files.", ""]
  for (const [index, unit] of course.units.entries()) {
    const sources = await client.query(api.labApps.unitMaterial, { unitId: unit.id })
    const name = materialName(index + 1, unit.title)
    if (!sources.length) {
      lines.push(`- ${unit.title}: no material yet`)
      continue
    }
    const text = sources.map((source) => `## ${source.filename}\n\n${source.text}`).join("\n\n")
    await writeFile(join(folder, name), `# ${unit.title}\n\n${text}\n`)
    lines.push(`- [${unit.title}](${name}): ${sources.map((source) => source.filename).join(", ")}`)
  }
  await writeFile(list, `${lines.join("\n")}\n`)
}

/**
 * Gets a project's `Labs/` folder ready for an agent: the guide, Blitz's
 * colours and font, and the course's material.
 * @returns The folder's path.
 */
export async function prepareLabsFolder(client: ConvexHttpClient, projectId: Id<"projects">): Promise<string> {
  const labs = join(await ensureProjectDirectory(projectId), LABS_DIRECTORY)
  const look = join(labs, "look")
  await mkdir(look, { recursive: true })
  const setUp = usesLabNode() ? scriptCommand("setup-lab-node.ts") : undefined
  await writeFile(join(labs, "AGENTS.md"), labGuide(scriptCommand("check-lab.ts"), setUp))
  // Claude Code reads CLAUDE.md when it is opened here by hand.
  await writeFile(join(labs, "CLAUDE.md"), "@AGENTS.md\n")
  const font = "node_modules/@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2"
  // An agent can match the app without these, so a copy that fails doesn't stop it.
  await Promise.all([
    copyFile(join(process.cwd(), "app", "theme.css"), join(look, "theme.css")),
    copyFile(join(process.cwd(), font), join(look, "instrument-sans.woff2")),
  ]).catch((error: unknown) => console.warn("Blitz's look could not be copied for labs", error))
  await writeMaterial(client, projectId, join(labs, "material"))
  return labs
}

/** Returns the path of a lab's folder. */
export async function labFolderPath(projectId: string, folder: string): Promise<string> {
  if (!isLabFolderName(folder)) throw new Error("That isn't a lab's folder")
  const path = join(await ensureProjectDirectory(projectId), LABS_DIRECTORY, folder)
  const entry = await lstat(path).catch(() => null)
  if (entry && !entry.isDirectory()) throw new Error("That isn't a lab's folder")
  return path
}

/** Reads what a lab says about itself, or null when it has no readable `lab.json`. */
export async function readLabManifest(path: string): Promise<LabManifest | null> {
  const text = await readFile(join(path, LAB_MANIFEST), "utf8").catch(() => null)
  return text === null ? null : parseLabManifest(text)
}

/**
 * Gives a lab a new title and summary in its `lab.json`. Neither counts as its code, so a lab that is open isn't restarted.
 * @returns The title and summary as saved, or null when the lab has no readable `lab.json`.
 */
export async function writeLabDetails(
  path: string,
  details: { title: string; summary: string }
): Promise<{ title: string; summary: string } | null> {
  const file = join(path, LAB_MANIFEST)
  const text = await readFile(file, "utf8").catch(() => null)
  const described = text === null ? null : describeLabManifest(text, details)
  if (!described) return null
  // Swapped in whole, so a page reading the folder meanwhile never finds half a file.
  const whole = join(path, `.${LAB_MANIFEST}.new`)
  await writeFile(whole, described.text)
  await rename(whole, file)
  return { title: described.title, summary: described.summary }
}

/** Lists every folder name in a project's `Labs/`, or null when it can't be read. */
export async function labFolderNames(projectId: string): Promise<string[] | null> {
  const labs = join(await ensureProjectDirectory(projectId), LABS_DIRECTORY)
  const entries = await readdir(labs, { withFileTypes: true }).catch(() => null)
  return entries && entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
}

/** Finds the labs in a project's folder, or null when it has no `Labs/` folder. */
export async function findLabFolders(projectId: string): Promise<LabFolder[] | null> {
  const names = await labFolderNames(projectId)
  if (!names) return null
  const found = await Promise.all(
    names
      .filter((name) => !RESERVED_LAB_FOLDERS.includes(name.toLowerCase()) && isLabFolderName(name))
      .map(async (folder) => {
        const manifest = await readLabManifest(await labFolderPath(projectId, folder))
        return manifest ? [{ folder, manifest }] : []
      })
  )
  return found.flat()
}

/**
 * Sums up a lab's code, built files included, so a change to it can be noticed.
 * What the learner did in it is left out, and so are its title, summary and any
 * picture at the top of its folder, which is where covers go: a new one of
 * those is no reason to start the lab again.
 *
 * It goes a level at a time, so the lab's own files come before the depths of
 * a program an agent downloaded beside them.
 */
export async function fingerprint(root: string, manifest: LabManifest): Promise<string> {
  const hash = createHash("sha256").update(`${manifest.start}\n`)
  /** Whether something at the top of the folder isn't code. */
  const beside = (name: string) => name === "data" || name === LAB_MANIFEST || Boolean(labCoverType(name))
  let files = 0
  /** Folders still to look in, as paths inside the lab's that end in a slash. */
  const folders = [""]
  for (const prefix of folders) {
    const entries = await readdir(join(root, prefix), { withFileTypes: true }).catch(() => [])
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (entry.name.startsWith(".") || NOT_CODE.has(entry.name) || WRITTEN_BY_LAB.test(entry.name)) continue
      if (!prefix && beside(entry.name)) continue
      if (entry.isDirectory()) folders.push(`${prefix}${entry.name}/`)
      if (!entry.isFile()) continue
      if (++files > MAX_FINGERPRINT_FILES) return hash.digest("hex")
      const path = join(root, prefix, entry.name)
      const info = await stat(path).catch(() => null)
      if (!info) continue
      hash.update(`${prefix}${entry.name}:${info.size}:`)
      // Read rather than dated, since building the same code again changes only its dates.
      const read = files <= MAX_FINGERPRINT_READS && info.size <= MAX_FINGERPRINT_BYTES
      const text = read ? await readFile(path).catch(() => null) : null
      hash.update(text ?? String(Math.round(info.mtimeMs))).update("\n")
    }
  }
  return hash.digest("hex")
}

/**
 * Brings the Labs page up to date with a project's folder.
 *
 * A lab goes only when its folder has: an agent part way through writing
 * `lab.json` leaves one that can't be read for a moment. Even then it stays
 * while an agent works on it, since that agent may be making the folder again.
 * @param options.agent Chat an agent is working in and when its turn began. It is credited with any lab that appears meanwhile.
 * @param options.finished The agent's turn is over, so labs whose code it changed start again from the new code.
 */
export async function syncLabApps(
  client: Pick<ConvexHttpClient, "query" | "mutation">,
  projectId: Id<"projects">,
  options: { agent?: { chatId: Id<"workspaceChats">; since: number }; finished?: boolean } = {}
): Promise<void> {
  // Asked for before the folder is read. A lab deleted after this is then one that was known, which `save` won't add again.
  const known = await client.query(api.labApps.known, { projectId })
  const labs = await findLabFolders(projectId)
  if (!labs) return
  for (const { folder, manifest } of labs) {
    const path = await labFolderPath(projectId, folder)
    const before = known.find((lab) => lab.folder === folder)
    // Another agent may be part way through changing this one. Its own turn's end will compare it.
    const unfinished = Boolean(before?.workingIn && before.workingIn !== options.agent?.chatId)
    // Also taken the first time, so that later work can be told from none.
    const code = (options.finished && !unfinished) || !before?.code ? await fingerprint(path, manifest) : undefined
    // Stopped before its page hears of the change, or that page would join the old one again.
    if (before?.code && code && before.code !== code) await stopLabApp(before.labId)
    const cover = await resolveLabCover(path, manifest.cover)
    // Read again, since the learner may have renamed it while the labs before it were looked at.
    const { title, summary } = (await readLabManifest(path)) ?? manifest
    const untrusted = await isUntrustedLab(path)
    await client.mutation(api.labApps.save, {
      projectId,
      ...(before ? { labId: before.labId } : {}),
      folder,
      title,
      summary,
      ...(cover ? { cover } : {}),
      ...(code ? { code } : {}),
      ...(options.agent ? { agent: options.agent } : {}),
      ...(untrusted ? { untrusted } : {}),
    })
  }
  const labsFolder = join(await ensureProjectDirectory(projectId), LABS_DIRECTORY)
  for (const lab of known) {
    if (!lab.ready || labs.some(({ folder }) => folder === lab.folder)) continue
    // The chat this turn is in still says it is running, although its work is over.
    if (lab.workingIn && !(options.finished && lab.workingIn === options.agent?.chatId)) continue
    const gone = await lstat(join(labsFolder, lab.folder)).then(
      () => false,
      (error: NodeJS.ErrnoException) => error.code === "ENOENT"
    )
    if (!gone) continue
    await withLabStopped(lab.labId, async () => undefined)
    await client.mutation(api.labApps.forget, { labId: lab.labId })
  }
}
