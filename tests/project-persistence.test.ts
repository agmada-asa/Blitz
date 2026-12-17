/** Verifies project rename validation and the ownership boundaries of project and chat deletion, on synthetic rows only. */
import assert from "node:assert/strict"
import test from "node:test"

/** One stored record; `table` stands in for the table an ID belongs to. */
type Row = { _id: string; table: string; [key: string]: unknown }
/** Records the follow-up work a mutation schedules. */
type Scheduler = {
  runAfter: (delay: number, fn: unknown, args: Record<string, unknown>) => Promise<unknown>
}
/** Mutation signature under test. */
type Handler = (
  ctx: { db: MemoryDb; scheduler?: Scheduler },
  args: Record<string, unknown>
) => Promise<unknown>
/** Index fields by table and index name, read from the real schema. */
type Indexes = Map<string, Map<string, string[]>>

/**
 * In-memory database that counts writes, so refused deletions can be shown to
 * write nothing, and rejects any index the schema does not define.
 */
class MemoryDb {
  rows = new Map<string, Row>()
  writes = 0
  /** Scheduled upload purge steps run so far. */
  purgeSteps = 0
  indexes: Indexes
  next = 0

  /** @param indexes Schema indexes every query is checked against. */
  constructor(indexes: Indexes) {
    this.indexes = indexes
  }

  /** Stores a fixture row without counting it as a write and returns its ID. */
  seed(table: string, fields: Record<string, unknown> = {}): string {
    const _id = `${table}:${this.next++}`
    this.rows.set(_id, { _id, table, ...fields })
    return _id
  }

  /** Seeds `count` rows with the same fields. */
  seedMany(count: number, table: string, fields: Record<string, unknown>) {
    for (let i = 0; i < count; i++) this.seed(table, fields)
  }

  /** Finds one document by ID. */
  async get(id: string) {
    return this.rows.get(id) ?? null
  }

  /** Inserts a document as a counted write. */
  async insert(table: string, fields: Record<string, unknown>) {
    this.writes++
    return this.seed(table, fields)
  }

  /** Applies fields to an existing document. */
  async patch(id: string, fields: Record<string, unknown>) {
    this.writes++
    Object.assign(this.rows.get(id)!, fields)
  }

  /** Deletes a document; like Convex, deleting a missing one fails. */
  async delete(id: string) {
    if (!this.rows.delete(id)) throw new Error(`Delete of missing ${id}`)
    this.writes++
  }

  /** Rows of one table, for assertions. */
  table(table: string) {
    return [...this.rows.values()].filter((row) => row.table === table)
  }

  /** Resolves an equality-prefixed index read after checking the index exists. */
  query(table: string) {
    return {
      withIndex: (
        name: string,
        build: (q: { eq: (field: string, value: unknown) => unknown }) => unknown
      ) => {
        const fields = this.indexes.get(table)?.get(name)
        assert.ok(fields, `${table} has no index ${name}`)
        const conditions: [string, unknown][] = []
        const builder = {
          eq: (field: string, value: unknown) => {
            assert.equal(field, fields[conditions.length], `${table}.${name} field order`)
            conditions.push([field, value])
            return builder
          },
        }
        build(builder)
        const matching = () =>
          this.table(table).filter((row) =>
            conditions.every(([field, value]) => row[field] === value)
          )
        /** Seed order of an ID, which stands in for index order. */
        const position = (id: string) => Number(id.split(":").at(-1))
        return {
          take: async (limit: number) => matching().slice(0, limit),
          // The cursor is the last position read, so rows deleted between
          // pages never shift the next page, as with Convex cursors.
          paginate: async ({ numItems, cursor }: { numItems: number; cursor: string | null }) => {
            const rest = matching().filter((row) => position(row._id) > Number(cursor ?? -1))
            const page = rest.slice(0, numItems)
            return {
              page,
              isDone: rest.length <= numItems,
              continueCursor: String(page.length ? position(page.at(-1)!._id) : cursor),
            }
          },
        }
      },
    }
  }
}

/** Convex validator shape read from the schema, enough to find project ownership fields. */
type FieldValidator = { kind: string; tableName?: string }
/** Schema table shape read through the public `defineTable` result. */
type SchemaTable = {
  validator: { fields: Record<string, FieldValidator> }
  " indexes"(): { indexDescriptor: string; fields: string[] }[]
}

/** Loads the Convex modules and schema with the repository's Node test loader pattern. */
async function load() {
  type ResolveContext = { conditions: string[]; parentURL?: string }
  type ResolveResult = { url: string; format?: string }
  type NextResolve = (specifier: string, context: ResolveContext) => ResolveResult
  type ModuleHooks = {
    registerHooks: (hooks: {
      resolve: (
        specifier: string,
        context: ResolveContext,
        nextResolve: NextResolve
      ) => ResolveResult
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
        ) {
          for (const suffix of [".js", ".ts"]) {
            try {
              return nextResolve(specifier + suffix, context)
            } catch {
              // Try the next local extension.
            }
          }
        }
        throw error
      }
    },
  })
  try {
    const projects = (await import("../convex/projects.ts")) as unknown as {
      renameProject: { _handler: Handler }
      deleteProject: { _handler: Handler }
    }
    const chats = (await import("../convex/workspaceChats.ts")) as unknown as {
      remove: { _handler: Handler }
      purgeChatUploads: { _handler: Handler }
    }
    /** Runs a deletion, then each upload purge step it schedules, as Convex would. */
    const drained =
      (handler: Handler): Handler =>
      async ({ db }, args) => {
        const queued: Record<string, unknown>[] = []
        const scheduler: Scheduler = {
          runAfter: async (_delay, _fn, next) => queued.push(next),
        }
        await handler({ db, scheduler }, args)
        for (let next = queued.shift(); next; next = queued.shift()) {
          db.purgeSteps++
          await chats.purgeChatUploads._handler({ db, scheduler }, next)
        }
      }
    const schema = (await import("../convex/schema.ts")) as unknown as {
      default: { tables: Record<string, SchemaTable> }
    }
    const indexes: Indexes = new Map()
    for (const [name, table] of Object.entries(schema.default.tables))
      indexes.set(
        name,
        new Map(table[" indexes"]().map((index) => [index.indexDescriptor, index.fields]))
      )
    // Tables whose rows belong to a project through a `projectId` reference.
    const projectTables = Object.entries(schema.default.tables)
      .filter(([, table]) => {
        const field = table.validator.fields.projectId
        return field?.kind === "id" && field.tableName === "projects"
      })
      .map(([name]) => name)
    return {
      rename: projects.renameProject._handler,
      removeProject: drained(projects.deleteProject._handler),
      removeChat: drained(chats.remove._handler),
      newDb: () => new MemoryDb(indexes),
      projectTables,
    }
  } finally {
    hooks.deregister()
  }
}

const loaded = load()

test("rename trims names, rejects invalid names, and preserves related data", async () => {
  const { rename, newDb } = await loaded
  const db = newDb()
  const projectId = db.seed("projects", { title: "Before", createdAt: 123 })
  const sourceId = db.seed("sources", { projectId })
  await rename({ db }, { projectId, title: "  After  " })
  assert.equal((await db.get(projectId))?.title, "After")
  assert.equal((await db.get(projectId))?.createdAt, 123)
  assert.ok(await db.get(sourceId))
  for (const title of [" ", "x".repeat(201)])
    await assert.rejects(rename({ db }, { projectId, title }))
  await assert.rejects(rename({ db }, { projectId: "missing", title: "Name" }))
})

test("project deletion removes every row the project owns and nothing another project or chat owns", async () => {
  const { removeProject, newDb, projectTables } = await loaded
  const db = newDb()
  const doomed = db.seed("projects", { title: "Delete" })
  const kept = db.seed("projects", { title: "Keep" })

  // One row per project in every table the schema ties to a project, which
  // includes milestones and question runs whose unit was deleted earlier.
  // Attachments belong to their chat and imports to their proposal.
  for (const projectId of [doomed, kept]) {
    for (const table of projectTables)
      if (table !== "workspaceChatAttachments" && table !== "researchProposalImports")
        db.seed(table, { projectId, unitId: "units:gone" })
    const proposalId = db.seed("researchProposals", { projectId })
    db.seed("researchProposalImports", { proposalId, projectId })
  }

  // A chat with a draft upload, a branch with its own copies, and a project
  // upload shared across the project's chats.
  const chat = db.seed("workspaceChats", { projectId: doomed, providerId: "codex", providerSessionId: "thr-a" })
  db.seed("workspaceChatMessages", { chatId: chat })
  db.seed("workspaceChatAttachments", { chatId: chat, projectId: doomed })
  db.seed("chatDocuments", { chatId: chat })
  const branch = db.seed("workspaceChats", { projectId: doomed, branchedFromChatId: chat, providerId: "claude-code", providerSessionId: "thr-branch" })
  db.seed("workspaceChatMessages", { chatId: branch })
  db.seed("chatDocuments", { chatId: branch })
  db.seed("chatDocuments", { chatId: branch, projectId: doomed })
  db.seed("runtimeThreadJobs", { kind: "rename", providerId: "codex", threadId: "thr-a" })

  // Rows outside the project: another project's chat citing this one, an
  // unassigned chat, and another project's upload bound to a doomed chat.
  const otherChat = db.seed("workspaceChats", { projectId: kept })
  const citing = db.seed("workspaceChatAttachments", { chatId: otherChat, kind: "project", projectId: doomed })
  const loose = db.seed("workspaceChats", {})
  db.seed("workspaceChatMessages", { chatId: loose })
  db.seed("chatDocuments", { chatId: loose })
  const foreignUpload = db.seed("chatDocuments", { chatId: chat, projectId: kept })
  db.seed("runtimeThreadJobs", { kind: "rename", providerId: "codex", threadId: "thr-b" })

  const doomedChats = new Set([chat, branch])
  const isOwned = (row: Row) =>
    row._id === doomed ||
    (row.projectId === doomed && row._id !== citing) ||
    (doomedChats.has(row.chatId as string) && row._id !== foreignUpload)
  const survivors = [...db.rows.values()].filter(
    (row) => !isOwned(row) && row.table !== "runtimeThreadJobs"
  )

  await removeProject({ db }, { projectId: doomed })

  assert.deepEqual(
    [...db.rows.values()].filter((row) => row.table !== "runtimeThreadJobs"),
    survivors
  )
  assert.deepEqual(
    db.table("runtimeThreadJobs").map(({ kind, threadId }) => `${kind} ${threadId}`).sort(),
    ["delete thr-a", "delete thr-branch", "rename thr-b"]
  )

  // A retry after success finds nothing and writes nothing.
  const writes = db.writes
  await removeProject({ db }, { projectId: doomed })
  assert.equal(db.writes, writes)
})

test("project deletion handles a large import within the limits", async () => {
  const { removeProject, newDb } = await loaded
  const db = newDb()
  const projectId = db.seed("projects", { title: "Book" })
  db.seedMany(2000, "sourceChunks", { projectId })
  db.seedMany(2000, "sourceOutlines", { projectId })
  const chat = db.seed("workspaceChats", { projectId })
  db.seedMany(2000, "workspaceChatMessages", { chatId: chat })
  await removeProject({ db }, { projectId })
  assert.equal(db.rows.size, 0)
})

test("an oversized project deletion refuses before any write", async () => {
  const { removeProject, newDb } = await loaded
  for (const seed of [
    // One index over its limit.
    (db: MemoryDb, projectId: string) => db.seedMany(2001, "sources", { projectId }),
    // Every index within its limit, but too many rows in total.
    (db: MemoryDb, projectId: string) => {
      for (const table of ["sources", "sourceChunks", "sourceOutlines", "studyEvents"])
        db.seedMany(2000, table, { projectId })
      db.seed("examAttempts", { projectId })
    },
    // A chat over its limit inside the project.
    (db: MemoryDb, projectId: string) => {
      const chatId = db.seed("workspaceChats", { projectId, providerId: "codex", providerSessionId: "thr" })
      db.seedMany(2001, "workspaceChatMessages", { chatId })
    },
  ]) {
    const db = newDb()
    const projectId = db.seed("projects", { title: "Large" })
    seed(db, projectId)
    const size = db.rows.size
    await assert.rejects(removeProject({ db }, { projectId }), /too large/)
    assert.equal(db.writes, 0)
    assert.equal(db.purgeSteps, 0)
    assert.equal(db.rows.size, size)
  }
})

test("project deletion waits while one of its chats is opening a runtime thread", async () => {
  const { removeProject, newDb } = await loaded
  const db = newDb()
  const projectId = db.seed("projects", { title: "Course" })
  db.seed("sources", { projectId })
  // A first reply the provider has started but `bindTurn` has not saved yet.
  const chatId = db.seed("workspaceChats", { projectId, providerId: "codex", status: "running", updatedAt: Date.now() })
  const messageId = db.seed("workspaceChatMessages", { chatId, status: "running" })
  await db.patch(chatId, { activeMessageId: messageId })
  const writes = db.writes
  const size = db.rows.size
  await assert.rejects(removeProject({ db }, { projectId }), /still starting its reply/)
  assert.equal(db.writes, writes)
  assert.equal(db.purgeSteps, 0)
  assert.equal(db.rows.size, size)
  // Once the reply has stalled past the stale-turn limit, deletion goes ahead.
  await db.patch(chatId, { updatedAt: Date.now() - 3 * 60_000 })
  await removeProject({ db }, { projectId })
  assert.equal(await db.get(projectId), null)
  assert.equal(await db.get(chatId), null)
})

test("chat deletion removes every child up to the limit and refuses past it with nothing deleted", async () => {
  const { removeChat, newDb } = await loaded
  for (const count of [0, 2000, 2001, 2002]) {
    const db = newDb()
    const chatId = db.seed("workspaceChats", { providerId: "codex", providerSessionId: "thr" })
    db.seedMany(count, "workspaceChatMessages", { chatId })
    db.seed("workspaceChatAttachments", { chatId })
    db.seed("chatDocuments", { chatId })
    const sibling = db.seed("workspaceChats", {})
    db.seed("workspaceChatMessages", { chatId: sibling })
    const before = [...db.rows.keys()]
    if (count > 2000) {
      await assert.rejects(removeChat({ db }, { chatId }), /too long/)
      assert.equal(db.writes, 0, `${count} messages`)
      assert.equal(db.purgeSteps, 0)
      assert.deepEqual([...db.rows.keys()], before)
      continue
    }
    await removeChat({ db }, { chatId })
    assert.deepEqual(
      [...db.rows.values()].map((row) => row.table).sort(),
      ["runtimeThreadJobs", "workspaceChatMessages", "workspaceChats"],
      `${count} messages`
    )
    assert.ok(await db.get(sibling))
    await removeChat({ db }, { chatId })
  }
})

test("deleting a chat or its branch removes only that chat's own uploads", async () => {
  const { removeChat, newDb } = await loaded
  const db = newDb()
  const projectId = db.seed("projects", { title: "Course" })
  const shared = db.seed("chatDocuments", { projectId })
  const source = db.seed("workspaceChats", { projectId })
  db.seed("workspaceChatMessages", { chatId: source })
  db.seed("workspaceChatAttachments", { chatId: source, documentId: shared })
  const draft = db.seed("chatDocuments", { chatId: source })
  const branch = db.seed("workspaceChats", { projectId, branchedFromChatId: source })
  const branchMessage = db.seed("workspaceChatMessages", { chatId: branch })
  const draftCopy = db.seed("chatDocuments", { chatId: branch })
  const sharedCopy = db.seed("chatDocuments", { chatId: branch, projectId })

  await removeChat({ db }, { chatId: source })
  assert.equal(await db.get(draft), null)
  for (const id of [shared, branch, branchMessage, draftCopy, sharedCopy])
    assert.ok(await db.get(id), id)

  await removeChat({ db }, { chatId: branch })
  assert.equal(await db.get(draftCopy), null)
  assert.ok(await db.get(shared))
  // Project uploads stay with the project until it is deleted.
  assert.ok(await db.get(sharedCopy))
})

test("the upload purge pages through every deleted chat and keeps project uploads", async () => {
  const { removeProject, newDb } = await loaded
  const db = newDb()
  const projectId = db.seed("projects", { title: "Uploads" })
  const first = db.seed("workspaceChats", { projectId })
  const second = db.seed("workspaceChats", { projectId })
  const projectOwned: string[] = []
  for (let i = 0; i < 40; i++) {
    db.seed("chatDocuments", { chatId: first })
    // Another project's upload bound to this chat is not this project's to delete.
    if (i % 2) projectOwned.push(db.seed("chatDocuments", { chatId: first, projectId: "projects:other" }))
  }
  db.seed("chatDocuments", { chatId: second })
  await removeProject({ db }, { projectId })
  assert.deepEqual(db.table("chatDocuments").map((row) => row._id), projectOwned)
  // Each step reads one bounded page, so the 60 rows of the first chat take several.
  assert.ok(db.purgeSteps >= 4, `${db.purgeSteps} steps`)
})
