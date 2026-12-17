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
type StateRow = SourceState & { sourceId: string; reference: boolean }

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

  /** Reads one row by ID from any table. */
  async get(id: string): Promise<Row | null> {
    const table = id.split(":")[0]
    return this.tables.get(table)?.find((row) => row._id === id) ?? null
  }

  /** Starts an index query over one table. */
  query(table: string) {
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
    }
    const preparation = (await import("../convex/preparation.ts")) as unknown as {
      sourceStates: Handler<{ projectId: string; sourceIds: string[] }, StateRow[]>
      MAX_STATUS_SOURCES: number
    }
    return { sources, preparation }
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

  const rows = await sources.listForManager._handler({ db }, { projectId })

  assert.deepEqual(
    rows.map((row) => row.state),
    [
      { readiness: "ready" },
      { readiness: "failed", error: "Preparation stopped before it finished. Retry to resume." },
      { readiness: "pending", progress: 25 },
      { readiness: "unsupported" },
    ]
  )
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

  const tooMany = Array.from({ length: preparation.MAX_STATUS_SOURCES + 1 }, () => mine)
  await assert.rejects(
    preparation.sourceStates._handler({ db }, { projectId, sourceIds: tooMany }),
    /at most/
  )
})
