/** Exercises citation persistence and ownership with real Convex handlers and isolated in-memory records. */
import assert from "node:assert/strict"
import test from "node:test"
import { vizPageAttachment, vizPages } from "../lib/viz-pages.ts"

/** Minimal document representation used by the handler test double. */
type Row = { _id: string; table: string; [key: string]: unknown }
/** Handler interface keeps untrusted test arguments explicit. */
type Handler = (
  ctx: { db: MemoryDb },
  args: Record<string, unknown>
) => Promise<unknown>

/** Implements the indexed operations exercised by citation and branch mutations. */
class MemoryDb {
  rows: Row[] = []
  /** Seeds an isolated row using ID characters accepted by citation links. */
  seed(table: string, data: Record<string, unknown>) {
    const id = `${table}_${this.rows.length}`
    this.rows.push({ _id: id, table, ...data })
    return id
  }
  /** Reads a test document. */
  async get(id: string) {
    return this.rows.find((row) => row._id === id) ?? null
  }
  /** Accepts an ID of the named table, as test IDs start with their table name. */
  normalizeId(table: string, id: string) {
    return id.startsWith(`${table}_`) ? id : null
  }
  /** Applies a mutation without touching live data. */
  async patch(id: string, data: Record<string, unknown>) {
    Object.assign((await this.get(id))!, data)
  }
  /** Removes a document. */
  async delete(id: string) {
    this.rows = this.rows.filter((row) => row._id !== id)
  }
  /** Inserts a document through the same implementation as fixtures. */
  async insert(table: string, data: Record<string, unknown>) {
    return this.seed(table, data)
  }
  /** Supports chained equality filters, chronological ordering, bounded reads, and pages. */
  query(table: string) {
    const filters: Array<[string, unknown]> = []
    let direction = 1
    const index = {
      eq: (field: string, value: unknown) => {
        filters.push([field, value])
        return index
      },
    }
    const chain = {
      first: async (): Promise<Row | null> => (await chain.take(1))[0] ?? null,
      collect: (): Promise<Row[]> => chain.take(Infinity),
      withIndex: (_name: string, callback: (q: typeof index) => unknown) => {
        callback(index)
        return chain
      },
      order: (order: string) => {
        direction = order === "desc" ? -1 : 1
        return chain
      },
      paginate: async ({ numItems, cursor }: { numItems: number; cursor: string | null }) => {
        const all = await chain.take(Infinity)
        const start = Number(cursor ?? 0)
        const end = start + numItems
        return { page: all.slice(start, end), isDone: end >= all.length, continueCursor: String(end) }
      },
      take: async (limit: number) =>
        this.rows
          .filter(
            (row) =>
              row.table === table &&
              filters.every(([field, value]) => row[field] === value)
          )
          .sort(
            (a, b) =>
              direction * (Number(a.createdAt ?? 0) - Number(b.createdAt ?? 0))
          )
          .slice(0, limit),
    }
    return chain
  }
}

/** Loads extensionless Convex imports with Node's repository-standard resolver. */
async function handlers() {
  type ResolveContext = { conditions: string[]; parentURL?: string }
  type ResolveResult = { url: string; format?: string }
  const { registerHooks } = (await import("node:module")) as unknown as {
    registerHooks: (hooks: {
      resolve: (
        specifier: string,
        context: ResolveContext,
        next: (specifier: string, context: ResolveContext) => ResolveResult
      ) => ResolveResult
    }) => { deregister: () => void }
  }
  const hook = registerHooks({
    resolve(specifier, context, next) {
      try {
        return next(specifier, context)
      } catch (error) {
        if (specifier.startsWith("."))
          for (const suffix of [".js", ".ts"]) {
            try {
              return next(specifier + suffix, context)
            } catch {
              /* Try the next extension. */
            }
          }
        throw error
      }
    },
  })
  try {
    const citations =
      (await import("../convex/chatCitations.ts")) as unknown as Record<
        string,
        { _handler: Handler }
      >
    const chats =
      (await import("../convex/workspaceChats.ts")) as unknown as Record<
        string,
        { _handler: Handler }
      >
    const files =
      (await import("../convex/courseFiles.ts")) as unknown as Record<
        string,
        { _handler: Handler }
      >
    return {
      createDocument: citations.createDocument._handler,
      prepare: citations.prepare._handler,
      addCited: citations.addCited._handler,
      listFiles: files.list._handler,
      fileText: files.text._handler,
      read: citations.read._handler,
      getDocument: citations.getDocument._handler,
      branch: chats.branch._handler,
      start: chats.startTurn._handler,
      openTarget: chats.openTarget._handler,
    }
  } finally {
    hook.deregister()
  }
}

test("chat document metadata accepts originals above the former 50 MB cap", async () => {
  const api = await handlers()
  const db = new MemoryDb()
  const projectId = db.seed("projects", { title: "Study project" })
  const documentId = await api.createDocument(
    { db },
    {
      projectId,
      filename: "data.xlsx",
      relativeKey: `Sources/${"a".repeat(64)}-data.xlsx`,
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      text: "[Attached file: data.xlsx]",
      sizeBytes: 50_000_001,
    }
  )
  assert.ok(await db.get(String(documentId)))
})

test("a new chat keeps the folder its agent was opened in, and opens again only once it can resume", async () => {
  const api = await handlers()
  const db = new MemoryDb()
  const folderId = "chat-0e76017e-9739-4241-bba3-7febff6f3af4"
  const message = { message: "Hello", attachments: [], providerId: "codex" }
  const started = (await api.start(
    { db },
    { ...message, clientMessageId: "one", folderId }
  )) as { chatId: string; workspaceFolderId: string }
  assert.equal(started.workspaceFolderId, folderId)
  assert.equal((await db.get(started.chatId))?.workspaceFolderId, folderId)
  // A folder name can't move an existing chat or reach outside the chat folders.
  await assert.rejects(
    async () =>
      api.start({ db }, { ...message, clientMessageId: "two", folderId, chatId: started.chatId }),
    /Chat folder is invalid/
  )
  await assert.rejects(
    async () => api.start({ db }, { ...message, clientMessageId: "three", folderId: "../other" }),
    /Chat folder is invalid/
  )
  // The reply is still running, and there is no session yet.
  const target = () => api.openTarget({ db }, { chatId: started.chatId })
  assert.equal(await target(), null)
  const ready = { status: "idle", providerSessionId: "thr_1", codexContextReady: true }
  await db.patch(started.chatId, ready)
  assert.deepEqual(await target(), {
    threadId: "thr_1",
    folderId,
    providerId: "codex",
    providerModel: null,
    providerEffort: null,
  })
  for (const blocked of [
    { purpose: "teach" },
    { codexContextReady: false },
    { providerHandoff: { fromProviderId: "codex" } },
  ]) {
    await db.patch(started.chatId, { ...ready, purpose: undefined, providerHandoff: undefined, ...blocked })
    assert.equal(await target(), null)
  }
})

test("a chat reads a project's file once it was sent there, and no other chat does", async () => {
  const api = await handlers()
  const db = new MemoryDb()
  const projectId = db.seed("projects", { title: "Fixture" })
  const [chatId, otherChatId] = [0, 1].map(() => db.seed("workspaceChats", { projectId }))
  const documentId = db.seed("chatDocuments", { projectId, filename: "q01.png", mimeType: "image/png" })
  const read = (chat: string) => api.getDocument({ db }, { documentId, chatId: chat })
  assert.equal(await read(chatId), null)
  db.seed("workspaceChatAttachments", { chatId, documentId, kind: "file", label: "q01.png" })
  assert.equal(((await read(chatId)) as Row)._id, documentId)
  assert.equal(await read(otherChatId), null)
})

test("ad hoc passages survive completion, follow-up, and branching; cross-chat reads fail", async () => {
  const api = await handlers()
  const db = new MemoryDb()
  const projectId = db.seed("projects", { title: "Fixture" })
  const chatId = db.seed("workspaceChats", {
    projectId,
    title: "Fixture",
    status: "running",
  })
  const documentId = db.seed("chatDocuments", {
    projectId,
    filename: "notes.pdf",
    text: "[Page 8]\nTokens split input.\n\n[Page 26]\nHistory adds context.",
    mimeType: "application/pdf",
  })
  db.seed("workspaceChatAttachments", {
    chatId,
    documentId,
    kind: "file",
    label: "notes.pdf",
    text: "[Page 8]\nTokens split input.",
    clientMessageId: "request1",
  })
  const messageId = db.seed("workspaceChatMessages", {
    chatId,
    role: "assistant",
    content: "",
    status: "running",
    clientMessageId: "request1",
    createdAt: 1,
  })
  await db.patch(chatId, { activeMessageId: messageId })
  const citations = (await api.prepare(
    { db },
    { chatId, messageId, question: "Explain history on page 26", chunkIds: [] }
  )) as Array<{ id: string; page?: number }>
  assert.ok(citations.some((citation) => citation.page === 26))
  const citation = citations.find((item) => item.page === 26)!
  await db.patch(messageId, {
    content: `[Page 26](citation:${citation.id})`,
    status: "completed",
  })
  assert.equal(
    await api.read(
      { db },
      { chatId: "another", messageId, citationId: citation.id }
    ),
    null
  )
  const read = (await api.read(
    { db },
    { chatId, messageId, citationId: citation.id }
  )) as { text: string; fileUrl: string }
  assert.match(read.text, /Tokens/)
  assert.match(read.fileUrl, /documentId=/)
  await db.patch(chatId, { status: "idle" })
  const branch = (await api.branch(
    { db },
    { chatId, messageId }
  )) as { chatId: string }
  const branchedMessage = db.rows.find(
    (row) =>
      row.table === "workspaceChatMessages" && row.chatId === branch.chatId
  )!
  assert.deepEqual(
    branchedMessage.citations,
    (await db.get(messageId))?.citations
  )
  const branchAttachment = db.rows.find(
    (row) =>
      row.table === "workspaceChatAttachments" && row.chatId === branch.chatId
  )
  assert.ok(branchAttachment?.documentId)
  assert.notEqual(branchAttachment?.documentId, documentId)
  assert.equal(
    (await db.get(String(branchAttachment?.documentId)))?.mimeType,
    "application/pdf"
  )
  const followup = db.seed("workspaceChatMessages", {
    chatId,
    role: "assistant",
    status: "running",
    content: "",
    createdAt: 2,
  })
  await db.patch(chatId, { status: "running", activeMessageId: followup })
  // Where the learner is in an interactive page goes with a message, but is no source.
  const page = vizPages([
    { id: "m", role: "assistant", content: "```viz #paths Paths\n<p>One</p>\n```", status: "completed" },
  ]).get("paths")!
  const { kind, label, text } = vizPageAttachment(page, { state: { done: 2 } })
  // However many have gone since, the file is still found behind them.
  for (let createdAt = 2; createdAt < 102; createdAt += 1)
    db.seed("workspaceChatAttachments", { chatId, kind, label, text, clientMessageId: "request2", createdAt })
  const next = (await api.prepare(
    { db },
    { chatId, messageId: followup, question: "Expand on that", chunkIds: [] }
  )) as Array<{ id: string; filename: string }>
  assert.ok(next.some((item) => item.id === citation.id))
  assert.ok(next.every((item) => item.filename !== "Paths"))
  assert.ok(next.some((item) => item.id !== citation.id && item.filename === "notes.pdf"))
  // Every passage listed before keeps its ID, cited or not, so its text needn't be sent again.
  const listed = new Set(citations.map((item) => item.id))
  assert.ok(next.filter((item) => item.filename === "notes.pdf").every((item) => listed.has(item.id)))
  assert.equal(new Set(next.map((item) => item.id)).size, next.length)
})

test("project chunk references keep their page, reject other projects, and retain deleted-source snapshots", async () => {
  const api = await handlers()
  const db = new MemoryDb()
  const projectId = db.seed("projects", {})
  const chatId = db.seed("workspaceChats", { projectId, status: "running" })
  const messageId = db.seed("workspaceChatMessages", {
    chatId,
    role: "assistant",
    status: "running",
    content: "",
  })
  await db.patch(chatId, { activeMessageId: messageId })
  const sourceId = db.seed("sources", {
    projectId,
    filename: "chapter.pdf",
    extractedText: "[Page 8]\nTokens encode text.",
    kind: "pdf",
  })
  const chunkId = db.seed("sourceChunks", {
    projectId,
    sourceId,
    startOffset: 10,
    endOffset: 26,
  })
  const foreignId = db.seed("sourceChunks", {
    projectId: "foreign",
    sourceId,
    startOffset: 0,
    endOffset: 100,
  })
  const citations = (await api.prepare(
    { db },
    { chatId, messageId, question: "tokens", chunkIds: [chunkId, foreignId] }
  )) as Array<{ id: string; page: number }>
  assert.equal(citations.length, 1)
  assert.equal(citations[0].page, 8)
  db.rows = db.rows.filter((row) => row._id !== sourceId)
  const read = (await api.read(
    { db },
    { chatId, messageId, citationId: citations[0].id }
  )) as { text: string; snapshotOnly: boolean }
  assert.match(read.text, /Tokens encode text/)
  assert.equal(read.snapshotOnly, true)
})

test("reference book passages past the stored excerpt are citable at their page", async () => {
  const api = await handlers()
  const db = new MemoryDb()
  const projectId = db.seed("projects", {})
  const chatId = db.seed("workspaceChats", { projectId, status: "running" })
  const messageId = db.seed("workspaceChatMessages", {
    chatId,
    role: "assistant",
    status: "running",
    content: "",
  })
  await db.patch(chatId, { activeMessageId: messageId })
  // The source row keeps only the start of the book; chunks hold the rest.
  const sourceId = db.seed("sources", {
    projectId,
    filename: "textbook.pdf",
    extractedText: "[Page 1]\nPreface.",
    kind: "pdf",
    relativeKey: "Sources/book.pdf",
    mimeType: "application/pdf",
  })
  const chunkText = "Dijkstra's algorithm finds shortest paths.\n[Page 413]\nIt needs non-negative weights."
  const chunkId = db.seed("sourceChunks", {
    projectId,
    sourceId,
    ordinal: 900,
    text: chunkText,
    startOffset: 2_000_000,
    endOffset: 2_000_000 + chunkText.length,
    references: [
      { kind: "page", label: "[Page 412]", value: "412", startOffset: 1_999_000, endOffset: 2_000_043 },
      { kind: "page", label: "[Page 413]", value: "413", startOffset: 2_000_043, endOffset: 2_000_200 },
    ],
  })
  const citations = (await api.prepare(
    { db },
    { chatId, messageId, question: "Dijkstra", chunkIds: [chunkId] }
  )) as Array<{ id: string; page: number; label: string; chunkId: string }>
  assert.deepEqual(
    citations.map((citation) => [citation.label, citation.page]),
    [
      ["Page 412", 412],
      ["Page 413", 413],
    ]
  )
  assert.ok(citations.every((citation) => citation.chunkId === chunkId))
  const read = (await api.read(
    { db },
    { chatId, messageId, citationId: citations[1].id }
  )) as {
    text: string
    startOffset: number
    endOffset: number
    snapshotOnly: boolean
    fileUrl: string
  }
  // The reader shows the surrounding section with the passage highlighted.
  assert.equal(read.text, chunkText)
  assert.equal(
    read.text.slice(read.startOffset, read.endOffset),
    "[Page 413]\nIt needs non-negative weights."
  )
  assert.equal(read.snapshotOnly, false)
  assert.match(read.fileUrl, /sourceId=/)
})

test("submission rejects an ad hoc document from another project", async () => {
  const api = await handlers()
  const db = new MemoryDb()
  const projectId = db.seed("projects", { title: "Allowed" })
  const foreignId = db.seed("projects", { title: "Other" })
  const documentId = db.seed("chatDocuments", {
    projectId: foreignId,
    text: "Other project text",
  })
  await assert.rejects(
    api.start(
      { db },
      {
        projectId,
        clientMessageId: "foreign-upload",
        message: "Read this",
        attachments: [
          {
            kind: "file",
            label: "notes.txt",
            text: "Injected text",
            documentId,
          },
        ],
      }
    ),
    /File does not belong to this chat/
  )
})

test("submission binds an owned projectless draft to its new chat", async () => {
  const api = await handlers()
  const db = new MemoryDb()
  const documentId = db.seed("chatDocuments", {
    ownerToken: "a".repeat(32),
    text: "Draft text",
    filename: "draft.txt",
    mimeType: "image/png",
  })
  const result = (await api.start(
    { db },
    {
      clientMessageId: "owned-draft",
      message: "Read this",
      attachments: [
        {
          kind: "file",
          label: "draft.txt",
          documentId,
          ownerToken: "a".repeat(32),
        },
      ],
    }
  )) as { chatId: string }
  assert.equal((await db.get(documentId))?.chatId, result.chatId)
  const savedAttachment = db.rows.find(
    (row) => row.table === "workspaceChatAttachments" && row.chatId === result.chatId
  )
  assert.equal(savedAttachment?.text, "Draft text")
  assert.equal(savedAttachment?.mimeType, "image/png")
})

test("submission binds an owned projectless draft to an existing projectless chat", async () => {
  const api = await handlers()
  const db = new MemoryDb()
  const chatId = db.seed("workspaceChats", {
    title: "Existing",
    status: "idle",
  })
  const documentId = db.seed("chatDocuments", {
    ownerToken: "b".repeat(32),
    text: "Draft text",
    filename: "draft.txt",
  })
  await api.start(
    { db },
    {
      chatId,
      clientMessageId: "owned-existing-draft",
      message: "Read this",
      attachments: [
        {
          kind: "file",
          label: "draft.txt",
          documentId,
          ownerToken: "b".repeat(32),
          text: "Draft text",
        },
      ],
    }
  )
  assert.equal((await db.get(documentId))?.chatId, chatId)
})

test("continuation replays before provider acceptance and resumes after acceptance", async () => {
  const api = await handlers()
  const db = new MemoryDb()
  const chatId = db.seed("workspaceChats", {
    title: "Retry",
    status: "failed",
    providerSessionId: "session-old",
    codexThreadId: "thread-old",
    codexContextReady: true,
  })
  const userId = db.seed("workspaceChatMessages", {
    chatId,
    role: "user",
    status: "completed",
    content: "Describe the image",
    clientMessageId: "original",
    createdAt: 1,
  })
  void userId
  const failedId = db.seed("workspaceChatMessages", {
    chatId,
    role: "assistant",
    status: "failed",
    content: "",
    clientMessageId: "original",
    createdAt: 2,
  })
  await db.patch(chatId, { activeMessageId: failedId })
  const fresh = (await api.start(
    { db },
    {
      chatId,
      continuationOf: failedId,
      clientMessageId: "retry-before-accept",
      message: "",
      attachments: [],
    }
  )) as { providerSessionId: string | null; shouldReplayContext: boolean }
  assert.equal(fresh.providerSessionId, null)
  assert.equal(fresh.shouldReplayContext, true)

  const acceptedId = db.seed("workspaceChatMessages", {
    chatId,
    role: "assistant",
    status: "failed",
    content: "Partial answer",
    providerTurnId: "turn-accepted",
    clientMessageId: "accepted",
    createdAt: 3,
  })
  await db.patch(chatId, { activeMessageId: acceptedId, status: "failed" })
  const resumed = (await api.start(
    { db },
    {
      chatId,
      continuationOf: acceptedId,
      clientMessageId: "retry-after-accept",
      message: "",
      attachments: [],
    }
  )) as { providerSessionId: string | null; replyPrefix: string }
  assert.equal(resumed.providerSessionId, "session-old")
  assert.equal(resumed.replyPrefix, "Partial answer")
})

test("a file mentioned in message after message is read once and cited once", async () => {
  const api = await handlers()
  const db = new MemoryDb()
  const projectId = db.seed("projects", { title: "Algorithms" })
  const sourceId = db.seed("sources", { projectId, filename: "graphs.pdf", extractedText: "[Page 4]\nA tree has no cycles.", createdAt: 1 })
  const mention = { kind: "file", label: "graphs.pdf", text: "A tree has no cycles.", projectId, mention: { type: "file", id: sourceId } }
  const { chatId, assistantMessageId } = (await api.start(
    { db },
    { message: "Explain @graphs.pdf", attachments: [mention], clientMessageId: "one", providerId: "codex" }
  )) as { chatId: string; assistantMessageId: string }
  const [first] = db.rows.filter((row) => row.table === "workspaceChatAttachments")
  for (let index = 0; index < 5; index += 1)
    db.seed("workspaceChatAttachments", { ...first, _id: undefined, ...mention, chatId, createdAt: 10 + index })
  for (const [index, row] of db.rows.entries()) row._id ??= `workspaceChatAttachments_${index}`
  const chunkId = db.seed("sourceChunks", { projectId, sourceId, text: "A tree has no cycles.", startOffset: 0, endOffset: 30, references: [] })

  const read: string[] = []
  const get = db.get.bind(db)
  db.get = async (id: string) => (read.push(id), get(id))
  const citations = (await api.prepare(
    { db },
    { chatId, messageId: assistantMessageId, question: "trees", chunkIds: [chunkId] }
  )) as Array<{ filename: string }>
  assert.equal(read.filter((id) => id === sourceId).length, 1)
  assert.deepEqual(citations.map(({ filename }) => filename), ["graphs.pdf"])
})

test("a mention is saved with its message, cited from the file itself, copied to a branch, and dropped by an edit without it", async () => {
  const api = await handlers()
  const db = new MemoryDb()
  const projectId = db.seed("projects", { title: "Algorithms" })
  const unitId = db.seed("units", { projectId, title: "Graphs" })
  const sourceId = db.seed("sources", {
    projectId,
    unitId,
    filename: "graphs.pdf",
    extractedText: "[Page 4]\nA tree has no cycles.",
    createdAt: 1,
  })
  const mentions = [
    { kind: "file", label: "Graphs", text: "THE LESSON", projectId, mention: { type: "lesson", id: unitId } },
    { kind: "file", label: "Old notes", text: "Kept with the message.", projectId, mention: { type: "file", id: "sources_gone" } },
  ]
  const started = (await api.start(
    { db },
    { message: "Quiz me on @Graphs", attachments: mentions, clientMessageId: "one", providerId: "codex" }
  )) as { chatId: string; assistantMessageId: string }
  const saved = (chatId: string) =>
    db.rows
      .filter((row) => row.table === "workspaceChatAttachments" && row.chatId === chatId)
      .map(({ label, mention }) => ({ label, mention }))
  assert.deepEqual(saved(started.chatId), mentions.map(({ label, mention }) => ({ label, mention })))

  const citations = (await api.prepare(
    { db },
    { chatId: started.chatId, messageId: started.assistantMessageId, question: "trees", chunkIds: [] }
  )) as Array<{ filename: string; sourceId?: string; page?: number }>
  // The lesson is cited by its file's page; a file deleted since, by the text saved with the message.
  assert.deepEqual(
    citations.map(({ filename, sourceId: cited, page }) => ({ filename, cited, page })),
    [
      { filename: "graphs.pdf", cited: sourceId, page: 4 },
      { filename: "Old notes", cited: undefined, page: undefined },
    ]
  )

  await db.patch(started.chatId, { status: "idle" })
  await db.patch(started.assistantMessageId, { status: "completed", content: "Has a tree cycles?" })

  // A long chat that mentions a lot can still be branched, though as many uploads would be too much.
  const chatWith = async (extra: object) => {
    const rows = [...db.rows]
    for (let index = 0; index < 120; index += 1)
      db.seed("workspaceChatAttachments", { chatId: started.chatId, clientMessageId: "one", kind: "file", label: "a", text: "a", createdAt: 5, ...extra })
    try {
      await api.branch({ db }, { chatId: started.chatId, messageId: started.assistantMessageId })
    } finally {
      db.rows = rows
    }
  }
  await chatWith({ mention: { type: "file", id: sourceId } })
  await assert.rejects(chatWith({}), /too much context to branch/)

  const branch = (await api.branch(
    { db },
    { chatId: started.chatId, messageId: started.assistantMessageId }
  )) as { chatId: string }
  assert.deepEqual(saved(branch.chatId), saved(started.chatId))
  const asked = db.rows.find((row) => row.table === "workspaceChatMessages" && row.role === "user")!
  await api.start(
    { db },
    { chatId: started.chatId, message: "Never mind", attachments: [], clientMessageId: "two", editOf: asked._id }
  )
  assert.deepEqual(saved(started.chatId), [])
})

/** A chat in a project whose reply is being written, after the learner's message. */
async function runningChat(db: MemoryDb) {
  const projectId = db.seed("projects", { title: "Networks" })
  const chatId = db.seed("workspaceChats", { projectId, status: "running" })
  db.seed("workspaceChatMessages", { chatId, role: "user", content: "Why?", clientMessageId: "now", createdAt: 5 })
  const messageId = db.seed("workspaceChatMessages", { chatId, role: "assistant", status: "running", content: "", createdAt: 5 })
  await db.patch(chatId, { activeMessageId: messageId })
  return { projectId, chatId, messageId }
}

/** Pages about nothing in particular, one of which names a topic. */
const pages = (count: number, topic: string) =>
  Array.from(
    { length: count },
    (_, index) => `[Page ${index + 1}]\n${index === count - 2 ? `${topic}. ` : ""}${"Words go here. ".repeat(60)}`
  ).join("\n\n")

test("an agent that opens files is sent only the closest passages, and a short attached file whole", async () => {
  const api = await handlers()
  const db = new MemoryDb()
  const { projectId, chatId, messageId } = await runningChat(db)
  const attach = (label: string, text: string, clientMessageId: string) =>
    db.seed("workspaceChatAttachments", { chatId, kind: "link", label, text, clientMessageId, createdAt: 4 })
  attach("long.html", pages(40, "Slow start doubles the window"), "now")
  attach("short.txt", "[Page 1]\nBring a calculator.\n\n[Page 2]\nNo phones.", "now")
  attach("old.html", pages(40, "An old page"), "before")
  /** What the reply is given for a question. */
  const prepare = async (question: string, brief: boolean) =>
    (await api.prepare({ db }, { chatId, messageId, question, chunkIds: [], ...(brief ? { brief } : {}) })) as Array<{
      id: string
      filename: string
      label: string
      text: string
    }>
  const close = await prepare("How does slow start change the window?", true)
  const from = (filename: string) => close.filter((item) => item.filename === filename).map(({ label }) => label)
  assert.deepEqual(from("short.txt"), ["Page 1", "Page 2"])
  assert.deepEqual(from("long.html"), ["Page 39"])
  assert.deepEqual(from("old.html"), [])
  // Words that name no topic bring nothing but the start of what was just attached.
  assert.deepEqual(
    (await prepare("Explain that again please", true)).map(({ label }) => label).sort(),
    ["Page 1", "Page 1", "Page 2"]
  )
  // A question about a page goes there.
  assert.ok((await prepare("What is on page 17?", true)).some(({ filename, label }) => filename === "long.html" && label === "Page 17"))
  // A lesson, or a reply in a call, has to be written from the passages alone.
  assert.ok((await prepare("How does slow start change the window?", false)).length > 30)
  assert.ok(projectId)
})

test("a passage the agent found itself can be cited, and a made-up or foreign one can't", async () => {
  const api = await handlers()
  const db = new MemoryDb()
  const { projectId, chatId, messageId } = await runningChat(db)
  const kept = pages(6, "Congestion control")
  const week = db.seed("sources", { projectId, filename: "week1.pdf", kind: "pdf", extractedText: kept })
  const book = db.seed("sources", { projectId, role: "reference", filename: "book.pdf", kind: "pdf", extractedText: "[Page 1]\nPreface." })
  db.seed("sourceChunks", {
    projectId,
    sourceId: book,
    ordinal: 9,
    text: "Routers drop packets.",
    startOffset: 900,
    endOffset: 921,
    references: [{ kind: "page", label: "Page 44", value: "44", startOffset: 880, endOffset: 1_000 }],
  })
  const elsewhere = db.seed("projects", { title: "Another module" })
  const foreign = db.seed("sources", { projectId: elsewhere, filename: "secret.md", kind: "markdown", extractedText: "Private words." })

  const listed = (await api.listFiles({ db }, { projectId, cursor: null })) as {
    title: string
    files: Array<{ filename: string; key: string; group: { title: string } }>
    cursor: string | null
  }
  assert.deepEqual(
    listed.files.map(({ filename, group }) => [filename, group.title]),
    [["week1.pdf", "Not in a unit"], ["book.pdf", "Books for the whole module"]]
  )
  const [weekKey, bookKey] = listed.files.map(({ key }) => key)
  const text = (await api.fileText({ db }, { sourceId: book, cursor: null })) as { key: string; sections: Array<{ ordinal: number }> }
  assert.equal(text.key, bookKey)
  assert.deepEqual(text.sections.map(({ ordinal }) => ordinal), [9])

  const other = (await api.listFiles({ db }, { projectId: elsewhere, cursor: null })) as typeof listed
  const cite = (id: string, sourceId?: string) => api.addCited({ db }, { chatId, messageId, cited: [{ id, sourceId }] })
  assert.deepEqual(await cite(`${weekKey}_4`, week), [`${weekKey}_4`])
  assert.deepEqual(await cite(`${bookKey}_c9_0`, book), [`${bookKey}_c9_0`])
  for (const [id, sourceId] of [
    [`${weekKey}_99`, week],
    [`${bookKey}_c10_0`, book],
    [`${other.files[0].key}_0`, foreign],
    ["p_1", undefined],
  ] as const)
    assert.deepEqual(await cite(id, sourceId), [], id)
  const saved = (await db.get(messageId))!.citations as Array<{ filename: string; label: string; page?: number }>
  assert.deepEqual(
    saved.map(({ filename, page }) => [filename, page]),
    [["week1.pdf", 5], ["book.pdf", 44]]
  )
  const read = (await api.read({ db }, { chatId, messageId, citationId: `${bookKey}_c9_0` })) as { text: string }
  assert.equal(read.text, "Routers drop packets.")

  // Once the file's text has changed, an ID from its old copy leads nowhere.
  await db.patch(week, { extractedText: `${kept} Added.` })
  await db.patch(messageId, { citations: [] })
  assert.deepEqual(await cite(`${weekKey}_4`, week), [])
})

test("a reply can cite what an earlier message gave it, without it being listed again", async () => {
  const api = await handlers()
  const db = new MemoryDb()
  const { chatId, messageId } = await runningChat(db)
  // An ID from before passages had lasting ones.
  const passage = { id: "ab12lx9k3f20_3", filename: "old.pdf", label: "Page 3", text: "Old words.", startOffset: 0, endOffset: 10 }
  db.seed("workspaceChatMessages", { chatId, role: "assistant", status: "completed", content: "", citations: [passage], createdAt: 1 })
  assert.deepEqual(await api.addCited({ db }, { chatId, messageId, cited: [{ id: passage.id }] }), [passage.id])
  assert.deepEqual((await db.get(messageId))!.citations, [passage])
  await db.patch(messageId, { status: "completed" })
  await assert.rejects(async () => api.addCited({ db }, { chatId, messageId, cited: [{ id: "x_1" }] }), /no longer active/)
})
