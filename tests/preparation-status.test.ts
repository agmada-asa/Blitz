/**
 * Verifies that source status comes with each source row, so the Sources page
 * shows status for every file. Status was once a separate query capped at
 * 500 sources (and ingestion jobs at the newest 500), so larger modules lost
 * status on older rows or failed outright.
 */

import assert from "node:assert/strict"
import test from "node:test"

type Row = { _id: string; _creationTime: number; [field: string]: unknown }
type Ctx = { db: MemoryDb }
type Handler<Args, Result> = { _handler: (ctx: Ctx, args: Args) => Promise<Result> }
type SourceState = { readiness: string; error?: string; progress?: number }
type ManagerRow = { _id: string; filename: string; state: SourceState; extractedText?: unknown }
type StateRow = SourceState & { sourceId: string; reference: boolean; inUnit?: boolean }

/**
 * The smallest Convex-like reader the status queries use: `get`, and an
 * equality-filtered index query with `collect`, `first` and `order`.
 */
class MemoryDb {
  readonly tables = new Map<string, Row[]>()
  private clock = 0

  /** Adds a row to a table and returns its ID. */
  add(table: string, fields: Record<string, unknown>): string {
    const id = `${table}:${this.clock}`
    const rows = this.tables.get(table) ?? []
    rows.push({ ...fields, _id: id, _creationTime: this.clock++ })
    this.tables.set(table, rows)
    return id
  }

  /** Adds a row as a mutation does. */
  async insert(table: string, fields: Record<string, unknown>): Promise<string> {
    return this.add(table, fields)
  }

  /** Reads one row by ID from any table. */
  async get(id: string): Promise<Row | null> {
    const table = id.split(":")[0]
    return this.tables.get(table)?.find((row) => row._id === id) ?? null
  }

  /** Records a successful cleanup by removing only the named fixture. */
  async delete(id: string) {
    const table = id.split(":")[0]
    this.tables.set(table, this.tables.get(table)!.filter((row) => row._id !== id))
  }

  /** Changes fields of one row; a field set to undefined is removed, as Convex does. */
  async patch(id: string, fields: Record<string, unknown>) {
    const row = await this.get(id)
    assert.ok(row, `no row ${id}`)
    Object.assign(row, fields)
  }

  /** Tables queried so far, in order, so tests can check what was read. */
  readonly queried: string[] = []

  /** Starts an index query over one table. */
  query(table: string) {
    this.queried.push(table)
    return {
      withIndex: (
        _index: string,
        range: (q: { eq: (field: string, value: unknown) => unknown }) => unknown
      ) => {
        const conditions: Array<[string, unknown]> = []
        const builder = {
          eq: (field: string, value: unknown) => {
            conditions.push([field, value])
            return builder
          },
        }
        range(builder)
        let rows = (this.tables.get(table) ?? []).filter((row) =>
          conditions.every(([field, value]) => row[field] === value)
        )
        const result = {
          order: (direction: "asc" | "desc") => {
            if (direction === "desc") rows = [...rows].reverse()
            return result
          },
          collect: async () => rows,
          first: async () => rows[0] ?? null,
        }
        return result
      },
    }
  }
}

/** Loads Convex modules, resolving their extensionless relative imports. */
async function loadModules() {
  type ResolveContext = { conditions: string[]; parentURL?: string }
  type ResolveResult = { url: string; format?: string }
  type NextResolve = (specifier: string, context: ResolveContext) => ResolveResult
  type ModuleHooks = {
    registerHooks: (hooks: {
      resolve: (specifier: string, context: ResolveContext, nextResolve: NextResolve) => ResolveResult
    }) => { deregister: () => void }
  }
  const { registerHooks } = (await import("node:module")) as unknown as ModuleHooks
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      try {
        return nextResolve(specifier, context)
      } catch (error) {
        if (
          specifier.startsWith(".") &&
          error &&
          typeof error === "object" &&
          "code" in error &&
          error.code === "ERR_MODULE_NOT_FOUND"
        )
          for (const suffix of [".js", ".ts"])
            try {
              return nextResolve(specifier + suffix, context)
            } catch {
              // Try the next local extension.
            }
        throw error
      }
    },
  })
  try {
    const sources = (await import("../convex/sources.ts")) as unknown as {
      listForManager: Handler<{ projectId: string }, ManagerRow[]>
      createOriginalSource: Handler<
        Record<string, unknown>,
        {
          sourceId: string
          duplicate: boolean
          created: boolean
          reference?: boolean
          ingestionJobId?: string
          ingestionStatus?: string
        }
      >
    }
    const preparation = (await import("../convex/preparation.ts")) as unknown as {
      sourceStates: Handler<{ projectId: string; sourceIds: string[]; unitId?: string }, StateRow[]>
      MAX_STATUS_SOURCES: number
    }
    const units = (await import("../convex/units.ts")) as unknown as {
      removeIfEmpty: Handler<{ unitId: string }, boolean>
    }
    return { sources, preparation, units }
  } finally {
    hooks.deregister()
  }
}

/** Adds one uploaded original with its ingestion job. */
function addUpload(
  db: MemoryDb,
  projectId: string,
  index: number,
  job: { status: string; error?: string } | null,
  source: Record<string, unknown> = {}
): string {
  const sourceId = db.add("sources", {
    projectId,
    filename: `Week ${index}.pdf`,
    kind: "pdf",
    extractedText: "x".repeat(50),
    relativeKey: `Sources/${index}-week.pdf`,
    status: job?.status === "completed" ? "ready" : job?.status === "failed" ? "failed" : "processing",
    createdAt: index,
    ...source,
  })
  if (job) db.add("ingestionJobs", { projectId, sourceId, createdAt: index, ...job })
  return sourceId
}

test("every row of a 501-file module carries its status, oldest and newest", async () => {
  const { sources } = await loadModules()
  const db = new MemoryDb()
  const projectId = db.add("projects", { title: "Fixture module" })
  const total = 501
  for (let index = 0; index < total; index++)
    addUpload(
      db,
      projectId,
      index,
      // The oldest failed, the newest is still being read, one has no job.
      index === 0
        ? { status: "failed", error: "Reader crashed" }
        : index === total - 1
          ? { status: "running" }
          : index === 250
            ? null
            : { status: "completed" },
      index === 250 ? { status: "ready" } : {}
    )

  const rows = await sources.listForManager._handler({ db }, { projectId })

  assert.equal(rows.length, total)
  assert.ok(rows.every((row) => row.state && !("extractedText" in row)))
  assert.deepEqual(rows[0].state, { readiness: "failed", error: "Reader crashed" })
  assert.deepEqual(rows[total - 1].state, { readiness: "pending" })
  assert.deepEqual(rows[250].state, { readiness: "ready" })
  assert.deepEqual(rows[1].state, { readiness: "ready" })
})

test("sources written from text keep their preparation status", async () => {
  const { sources } = await loadModules()
  const db = new MemoryDb()
  const projectId = db.add("projects", { title: "Fixture module" })
  const text = (index: number, fields: Record<string, unknown>) =>
    db.add("sources", {
      projectId,
      filename: `Import ${index}.md`,
      kind: "markdown",
      extractedText: "notes",
      createdAt: index,
      ...fields,
    })
  const research = text(1, { status: "ready" })
  db.add("preparationJobs", { projectId, sourceId: research, status: "completed", nextChunkOrdinal: 0 })
  const stopped = text(2, { status: "processing" })
  db.add("preparationJobs", {
    projectId,
    sourceId: stopped,
    status: "leased",
    leaseExpiresAt: 1,
    nextChunkOrdinal: 2,
    totalChunks: 4,
  })
  const halfway = text(3, { status: "processing" })
  db.add("preparationJobs", {
    projectId,
    sourceId: halfway,
    status: "leased",
    leaseExpiresAt: Date.now() + 60_000,
    nextChunkOrdinal: 1,
    totalChunks: 4,
  })
  text(4, { status: "ready", unsupported: true })
  // An older source whose text is saved is teachable whatever its old job says.
  const older = text(5, { status: "ready" })
  db.add("preparationJobs", { projectId, sourceId: older, status: "failed", lastError: "Old generator" })

  const rows = await sources.listForManager._handler({ db }, { projectId })

  assert.deepEqual(
    rows.map((row) => row.state),
    [
      { readiness: "ready" },
      { readiness: "failed", error: "Preparation stopped before it finished. Try again to resume." },
      { readiness: "pending", progress: 25 },
      { readiness: "unsupported" },
      { readiness: "ready" },
    ]
  )
  // Ready sources skip their preparation job, which holds a copy of the text.
  assert.equal(db.queried.filter((table) => table === "preparationJobs").length, 2)
})

test("named source status stays in its project and is bounded", async () => {
  const { preparation } = await loadModules()
  const db = new MemoryDb()
  const projectId = db.add("projects", { title: "Fixture module" })
  const otherProject = db.add("projects", { title: "Other module" })
  const mine = addUpload(db, projectId, 1, { status: "completed" }, { role: "reference" })
  const theirs = addUpload(db, otherProject, 2, { status: "completed" })

  const states = await preparation.sourceStates._handler(
    { db },
    { projectId, sourceIds: [mine, theirs] }
  )
  assert.deepEqual(states, [{ sourceId: mine, reference: true, readiness: "ready" }])

  // Repeats of one source count once against the limit.
  const repeats = Array.from({ length: preparation.MAX_STATUS_SOURCES + 1 }, () => mine)
  assert.equal((await preparation.sourceStates._handler({ db }, { projectId, sourceIds: repeats })).length, 1)

  const tooMany = Array.from(
    { length: preparation.MAX_STATUS_SOURCES + 1 },
    (_, index) => `sources:missing-${index}`
  )
  await assert.rejects(
    preparation.sourceStates._handler({ db }, { projectId, sourceIds: tooMany }),
    /at most/
  )
})

test("named source status says whether a source is still in the unit", async () => {
  const { preparation } = await loadModules()
  const db = new MemoryDb()
  const projectId = db.add("projects", { title: "Fixture module" })
  const home = addUpload(db, projectId, 1, { status: "completed" }, { unitId: "units:1" })
  const shared = addUpload(db, projectId, 2, { status: "completed" }, { unitId: "units:2" })
  db.add("sourceUnitLinks", { projectId, sourceId: shared, unitId: "units:1" })
  const moved = addUpload(db, projectId, 3, { status: "completed" }, { unitId: "units:2" })

  const states = await preparation.sourceStates._handler(
    { db },
    { projectId, sourceIds: [home, shared, moved], unitId: "units:1" }
  )

  assert.deepEqual(
    states.map((state) => [state.sourceId, state.inUnit]),
    [
      [home, true],
      [shared, true],
      [moved, false],
    ]
  )
})

test("upload cleanup only removes an untouched, empty, recent unit", async () => {
  const { units } = await loadModules()
  const db = new MemoryDb()
  const projectId = db.add("projects", {})
  const now = Date.now()
  const fresh = { projectId, createdAt: now, updatedAt: now }
  const remove = (unitId: string) => units.removeIfEmpty._handler({ db }, { unitId })
  for (const table of ["sources", "sourceUnitLinks", "learningItems", "questionGenerations",
    "workspaceChats", "learningActivity", "concepts", "researchProposals"]) {
    const unitId = db.add("units", fresh)
    db.add(table, { projectId, unitId })
    assert.equal(await remove(unitId), false, table)
    assert.ok(await db.get(unitId))
  }
  assert.equal(await remove(db.add("units", { ...fresh, updatedAt: now + 1 })), false)
  assert.equal(await remove(db.add("units", { ...fresh, startedAt: now })), false)
  assert.equal(await remove(db.add("units", { projectId, createdAt: 1, updatedAt: 1 })), false)
  const empty = db.add("units", fresh)
  assert.equal(await remove(empty), true)
  assert.equal(await db.get(empty), null)
  assert.equal(await remove(empty), false)
})

test("51 distinct sources all get their status in reads of the limit's size", async () => {
  const { preparation } = await loadModules()
  const db = new MemoryDb()
  const projectId = db.add("projects", { title: "Fixture module" })
  const ids = Array.from({ length: 51 }, (_, index) =>
    addUpload(db, projectId, index, { status: index % 2 ? "queued" : "completed" })
  )

  const states: StateRow[] = []
  for (let start = 0; start < ids.length; start += preparation.MAX_STATUS_SOURCES)
    states.push(
      ...(await preparation.sourceStates._handler(
        { db },
        { projectId, sourceIds: ids.slice(start, start + preparation.MAX_STATUS_SOURCES) }
      ))
    )

  assert.ok(Math.ceil(51 / preparation.MAX_STATUS_SOURCES) > 1)
  assert.deepEqual(
    states.map((state) => [state.sourceId, state.readiness]),
    ids.map((id, index) => [id, index % 2 ? "pending" : "ready"])
  )
  // Exactly the limit is allowed; one more distinct source is refused.
  const full = ids.slice(0, preparation.MAX_STATUS_SOURCES)
  assert.equal((await preparation.sourceStates._handler({ db }, { projectId, sourceIds: full })).length, full.length)
})

test("a file an older Blitz couldn't read is read when it's added again", async () => {
  const { sources } = await loadModules()
  const db = new MemoryDb()
  const projectId = db.add("projects", {})
  const file = { projectId, contentHash: "hash", filename: "lecture.vtt" }
  const sourceId = db.add("sources", { ...file, status: "ready", unsupported: true })
  const jobId = db.add("ingestionJobs", { projectId, sourceId, status: "completed" })
  const upload = { ...file, kind: "text", relativeKey: "Sources/lecture.vtt", sizeBytes: 10 }
  /** Adds the file again, as an upload does. */
  const again = (unsupported: boolean) =>
    sources.createOriginalSource._handler({ db }, { ...upload, unsupported })

  // Still a format Blitz doesn't know.
  assert.equal((await again(true)).duplicate, true)
  assert.equal((await db.get(jobId))?.status, "completed")

  const added = await again(false)
  assert.deepEqual([added.sourceId, added.duplicate, added.ingestionStatus], [sourceId, false, "queued"])
  assert.equal((await db.get(jobId))?.status, "queued")
  // Its passages are refused while it's still marked unreadable.
  assert.equal((await db.get(sourceId))?.unsupported, false)

  // Reading it again isn't adding it, so nothing may take it back as new.
  assert.equal(added.created, false)

  // Once it has been read, adding it again changes nothing.
  await db.patch(jobId, { status: "completed" })
  await db.patch(sourceId, { status: "ready", unsupported: false })
  assert.equal((await again(false)).duplicate, true)
  const other = await sources.createOriginalSource._handler({ db }, { ...upload, contentHash: "other" })
  assert.equal(other.created, true)
})

test("an unreadable file from a shared module is read when it's added again", async () => {
  const { sources } = await loadModules()
  const db = new MemoryDb()
  const projectId = db.add("projects", {})
  const file = { projectId, contentHash: "hash", filename: "lecture.vtt" }
  // Files that come with a shared module have no job.
  const sourceId = db.add("sources", { ...file, status: "ready", unsupported: true, role: "reference" })
  const added = await sources.createOriginalSource._handler(
    { db },
    { ...file, kind: "text", relativeKey: "Sources/lecture.vtt", sizeBytes: 10, unsupported: false }
  )
  assert.deepEqual(
    [added.sourceId, added.created, added.reference, added.ingestionStatus],
    [sourceId, false, true, "queued"]
  )
  assert.equal((await db.get(added.ingestionJobId!))?.sourceId, sourceId)
  assert.equal((await db.get(sourceId))?.status, "processing")
})
