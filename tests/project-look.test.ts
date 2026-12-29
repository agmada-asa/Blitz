/**
 * Verifies how projects get their colour and icon: the name rules, colours
 * spread across projects, the learner's choice winning over Blitz's, and older
 * projects being given a look once. Uses synthetic project names and rows only.
 */
import assert from "node:assert/strict"
import test from "node:test"

import {
  PROJECT_COLOURS,
  PROJECT_ICON_GROUPS,
  iconForText,
  isProjectIcon,
  leastUsedColour,
  projectLetters,
} from "../lib/project-look.ts"

/** One stored project row. */
type Row = { _id: string; [key: string]: unknown }
/** A Convex mutation handler under test. */
type Handler = (ctx: { db: ProjectsDb }, args: Record<string, unknown>) => Promise<unknown>

/** In-memory `projects` table with the reads and writes the project mutations use. */
class ProjectsDb {
  rows: Row[] = []

  /** Stores a row and returns its id. */
  seed(fields: Record<string, unknown>): string {
    const _id = `projects:${this.rows.length}`
    this.rows.push({ _id, createdAt: this.rows.length, ...fields })
    return _id
  }

  /** Finds a row by id. */
  async get(id: string) {
    return this.rows.find((row) => row._id === id) ?? null
  }

  /** Inserts a row, as `createProject` does. */
  async insert(_table: string, fields: Record<string, unknown>) {
    return this.seed(fields)
  }

  /** Patches a row; an undefined field is removed, as in Convex. */
  async patch(id: string, fields: Record<string, unknown>) {
    const row = this.rows.find((candidate) => candidate._id === id)!
    for (const [key, value] of Object.entries(fields))
      if (value === undefined) delete row[key]
      else row[key] = value
  }

  /** Reads every project, in creation order with or without the `by_createdAt` index. */
  query(table: string) {
    assert.equal(table, "projects")
    const all = { collect: async () => [...this.rows] }
    return { ...all, withIndex: (name: string) => (assert.equal(name, "by_createdAt"), all) }
  }
}

/** Loads the project mutations, resolving Convex's extensionless imports. */
async function load() {
  type Resolve = (specifier: string, context: object) => { url: string }
  const { registerHooks } = (await import("node:module")) as unknown as {
    registerHooks: (hooks: {
      resolve: (specifier: string, context: object, next: Resolve) => { url: string }
    }) => { deregister: () => void }
  }
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      try {
        return next(specifier, context)
      } catch (error) {
        if (!specifier.startsWith(".")) throw error
        for (const suffix of [".ts", ".js"])
          try {
            return next(specifier + suffix, context)
          } catch {
            // Try the next extension.
          }
        throw error
      }
    },
  })
  try {
    const projects = (await import("../convex/projects.ts")) as unknown as Record<
      "createProject" | "renameProject" | "setProjectLook" | "assignProjectLooks",
      { _handler: Handler }
    >
    return {
      create: projects.createProject._handler,
      rename: projects.renameProject._handler,
      setLook: projects.setProjectLook._handler,
      assign: projects.assignProjectLooks._handler,
    }
  } finally {
    hooks.deregister()
  }
}

const loaded = load()

test("names choose the icon for their subject, narrow subjects first", () => {
  const cases: [string, string | undefined][] = [
    ["Software Engineering", "code"],
    ["SWE", "code"],
    ["SWE Readings", "book"],
    ["DSA", "tree"],
    ["COMP22111: Processor Microarchitecture", "chip"],
    ["Intro to AI", "network"],
    ["COMP26020 - Part 1 - C", "terminal"],
    ["COMP26020 - Part 2 - C++", "cube"],
    ["COMP26020 - Part 3 - Haskell", "function"],
    ["COMP23111: Database Systems", "database"],
    ["Organic Chemistry", "flask"],
    ["Contract Law", "scales"],
    ["Medieval History", "castle"],
    ["Linear Algebra", "calculator"],
    ["COMP24112", undefined],
    ["Year 2 stuff", undefined],
    // Words inside other words don't count.
    ["Maintenance", undefined],
    ["Memory\nInteracting with devices", undefined],
    ["Teeth implants", undefined],
    ["Disastrous decisions", undefined],
    ["PowerPoint skills", undefined],
    ["COMP15212\nVirtual memory and address spaces", undefined],
    ["Astrophysics", "telescope"],
    ["Power electronics", "flash"],
    ["Plant biology", "dna"],
    // Subjects built with a prefix still match.
    ["Macroeconomics", "bank"],
    ["Biochemistry", "flask"],
    ["Microprocessors", "chip"],
    ["Neuropsychology", "brain"],
    ["Geophysics", "atom"],
    ["Biostatistics", "chart"],
    ["Microelectronics", "flash"],
    ["Geopolitics", "globe"],
    ["Multimedia", "megaphone"],
    ["Spacecraft design", "telescope"],
    // A prefix and a word that only happen to meet don't count.
    ["Biological Sciences", "dna"],
    ["Biological Chemistry", "flask"],
    ["Sociological Theory", "people"],
    ["Geological Engineering", "wrench"],
    ["Formal Logic", "puzzle"],
  ]
  for (const [name, icon] of cases) assert.equal(iconForText(name), icon, name)
})

test("every icon key is unique and every subject has eight", () => {
  const keys = PROJECT_ICON_GROUPS.flatMap((group) => group.icons.map((icon) => icon.key))
  assert.equal(new Set(keys).size, keys.length)
  for (const group of PROJECT_ICON_GROUPS) assert.equal(group.icons.length, 8, group.name)
  assert.ok(keys.every(isProjectIcon))
  assert.equal(isProjectIcon("nope"), false)
})

test("colours go to the least used, so none repeats until all eight are taken", () => {
  const taken: string[] = []
  for (let index = 0; index < PROJECT_COLOURS.length; index++) taken.push(leastUsedColour(taken))
  assert.deepEqual(taken, [...PROJECT_COLOURS])
  assert.equal(leastUsedColour([...taken, "blue"]), "orange")
  assert.equal(leastUsedColour(["unknown", undefined]), "blue")
})

test("letters are a short code at the end, the capitals of the last part, or the first letter", () => {
  assert.equal(projectLetters("SWE Readings"), "SR")
  assert.equal(projectLetters("COMP26020 - Part 3 - CS"), "CS")
  assert.equal(projectLetters("COMP24112"), "C")
  assert.equal(projectLetters("year 2 stuff"), "Y")
  assert.equal(projectLetters("AI"), "AI")
  assert.equal(projectLetters("  "), "")
})

test("a new project gets the least used colour and its name's icon", async () => {
  const { create } = await loaded
  const db = new ProjectsDb()
  db.seed({ title: "Old", colour: "blue" })
  const id = (await create({ db }, { title: "  Organic Chemistry " })) as string
  const made = await db.get(id)
  assert.equal(made?.title, "Organic Chemistry")
  assert.equal(made?.colour, "orange")
  assert.equal(made?.icon, "flask")
  const plain = await db.get((await create({ db }, { title: "COMP24112" })) as string)
  assert.equal(plain?.icon, undefined)
  assert.equal(plain?.colour, "green")
})

test("renaming re-matches an icon Blitz chose, but never one the learner chose", async () => {
  const { rename, setLook } = await loaded
  const db = new ProjectsDb()
  const auto = db.seed({ title: "COMP1", colour: "blue" })
  await rename({ db }, { projectId: auto, title: "Physics 1" })
  assert.equal((await db.get(auto))?.icon, "atom")
  // A new name that matches nothing keeps the icon it had.
  await rename({ db }, { projectId: auto, title: "PHYS101" })
  assert.equal((await db.get(auto))?.icon, "atom")

  const chosen = db.seed({ title: "Chemistry", colour: "teal", icon: "flask" })
  await setLook({ db }, { projectId: chosen, icon: "music" })
  await rename({ db }, { projectId: chosen, title: "Organic Chemistry" })
  assert.equal((await db.get(chosen))?.icon, "music")
})

test("the learner's look is checked and saved, and letters are a choice too", async () => {
  const { setLook } = await loaded
  const db = new ProjectsDb()
  const id = db.seed({ title: "Chemistry", colour: "blue", icon: "flask" })
  await setLook({ db }, { projectId: id, colour: "pink" })
  assert.deepEqual(
    { colour: (await db.get(id))?.colour, icon: (await db.get(id))?.icon, chosen: (await db.get(id))?.iconChosen },
    { colour: "pink", icon: "flask", chosen: undefined }
  )
  await setLook({ db }, { projectId: id, icon: "" })
  assert.equal((await db.get(id))?.icon, undefined)
  assert.equal((await db.get(id))?.iconChosen, true)
  await assert.rejects(setLook({ db }, { projectId: id, colour: "red" }))
  await assert.rejects(setLook({ db }, { projectId: id, icon: "nope" }))
  await assert.rejects(setLook({ db }, { projectId: "projects:99", colour: "blue" }))
})

test("older projects are given looks once, oldest first, keeping any they have", async () => {
  const { assign } = await loaded
  const db = new ProjectsDb()
  const kept = db.seed({ title: "Kept", colour: "blue" })
  const dsa = db.seed({ title: "DSA" })
  const code = db.seed({ title: "COMP24112" })
  const lettered = db.seed({ title: "Chemistry", iconChosen: true })
  assert.equal(await assign({ db }, {}), 3)
  assert.equal((await db.get(kept))?.colour, "blue")
  assert.deepEqual([(await db.get(dsa))?.colour, (await db.get(dsa))?.icon], ["orange", "tree"])
  assert.deepEqual([(await db.get(code))?.colour, (await db.get(code))?.icon], ["green", undefined])
  // Letters the learner chose stay letters.
  assert.equal((await db.get(lettered))?.icon, undefined)
  assert.equal(await assign({ db }, {}), 0)
})
