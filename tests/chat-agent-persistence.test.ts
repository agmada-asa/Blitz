/** Verifies chat agent settings and approval persistence at the Convex mutation boundary. */
import assert from "node:assert/strict"
import test from "node:test"

type Row = { _id: string; table: string; [key: string]: unknown }
type Handler = (
  ctx: { db: MemoryDb },
  args: Record<string, unknown>
) => Promise<unknown>

/** Minimal in-memory database supporting the chat agent handlers under test. */
class MemoryDb {
  rows: Row[] = []

  /** Seeds a document and returns its deterministic test ID. */
  seed(table: string, fields: Record<string, unknown>): string {
    const id = `${table}:${this.rows.length}`
    this.rows.push({ _id: id, table, ...fields })
    return id
  }

  /** Saves a new document. */
  async insert(table: string, fields: Record<string, unknown>): Promise<string> {
    return this.seed(table, fields)
  }

  /** Reads one seeded document. */
  async get(id: string): Promise<Row | null> {
    return this.rows.find((row) => row._id === id) ?? null
  }

  /** Finds a table's only row, as the settings are read. */
  query(table: string) {
    const unique = async (): Promise<Row | null> =>
      this.rows.find((row) => row.table === table) ?? null
    return { withIndex: () => ({ unique }) }
  }

  /** Applies a Convex-like patch, removing fields assigned undefined. */
  async patch(id: string, fields: Record<string, unknown>): Promise<void> {
    const row = await this.get(id)
    if (!row) throw new Error("missing row")
    for (const [key, value] of Object.entries(fields)) {
      if (value === undefined) delete row[key]
      else row[key] = value
    }
  }
}

/** Loads chat agent handlers with the same extension resolver used by persistence tests. */
async function loadHandlers(module: "chatAgents" | "settings" = "chatAgents") {
  type ResolveContext = { conditions: string[]; parentURL?: string }
  type ResolveResult = { url: string; format?: string }
  type NextResolve = (
    specifier: string,
    context: ResolveContext
  ) => ResolveResult
  type ModuleHooks = {
    registerHooks: (hooks: {
      resolve: (
        specifier: string,
        context: ResolveContext,
        nextResolve: NextResolve
      ) => ResolveResult
    }) => { deregister: () => void }
  }
  const { registerHooks } =
    (await import("node:module")) as unknown as ModuleHooks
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
              /* Try the next local extension. */
            }
          }
        }
        throw error
      }
    },
  })
  try {
    const loaded =
      (await import(`../convex/${module}.ts`)) as unknown as Record<
        string,
        { _handler: Handler }
      >
    return Object.fromEntries(
      Object.entries(loaded).map(([name, value]) => [name, value._handler])
    ) as Record<string, Handler>
  } finally {
    hooks.deregister()
  }
}

const approval = (expiresAt = Date.now() + 60_000) => ({
  id: "approval-1",
  method: "item/fileChange",
  details: "Change file",
  expiresAt,
})

test("a chat joins the project it works in, unless taken out or already in one the learner chose", async () => {
  const handlers = await loadHandlers()
  const db = new MemoryDb()
  const trees = db.seed("projects", { title: "Trees" })
  const cells = db.seed("projects", { title: "Cells" })
  const chatId = db.seed("workspaceChats", { title: "My notes", status: "idle" })
  const send = (workingProjectId: string) =>
    handlers.configure({ db }, { chatId, access: "ask", additionalInstructions: "", workingProjectId })

  const projectOf = async () => (await db.get(chatId))?.projectId

  await send(trees)
  assert.equal(await projectOf(), trees)
  await send(cells)
  assert.equal(await projectOf(), trees)

  // Taken out before or after its working project was saved, it stays out.
  await db.patch(chatId, { projectId: undefined, isTakenOut: true })
  await send(cells)
  await send(trees)
  assert.equal(await projectOf(), undefined)

  // Blitz's own pick gives way to a project newly chosen to work in, and only then.
  await db.patch(chatId, { projectId: cells, isAutoFiled: true, isTakenOut: undefined })
  await send(trees)
  assert.equal(await projectOf(), cells)
  await db.patch(chatId, { workingProjectId: undefined })
  await send(trees)
  assert.equal(await projectOf(), trees)
  assert.equal((await db.get(chatId))?.isAutoFiled, undefined)
})

test("configure reports context resets and rejects unknown projects", async () => {
  const handlers = await loadHandlers()
  const db = new MemoryDb()
  const chatId = db.seed("workspaceChats", { status: "idle" })
  const projectId = db.seed("projects", {})
  const first = await handlers.configure(
    { db },
    {
      chatId,
      access: "ask",
      additionalInstructions: "",
      workingProjectId: undefined,
    }
  )
  assert.deepEqual(first, { resetContext: true, rulesChanged: false, allowedCommands: [] })
  const changed = await handlers.configure(
    { db },
    {
      chatId,
      access: "full",
      additionalInstructions: "Use concise replies",
      workingProjectId: projectId,
    }
  )
  assert.deepEqual(changed, { resetContext: true, rulesChanged: false, allowedCommands: [] })
  const unchanged = await handlers.configure(
    { db },
    {
      chatId,
      access: "full",
      additionalInstructions: "Use concise replies",
      workingProjectId: projectId,
    }
  )
  assert.deepEqual(unchanged, { resetContext: false, rulesChanged: false, allowedCommands: [] })
  await assert.rejects(
    handlers.configure(
      { db },
      {
        chatId,
        access: "full",
        additionalInstructions: "",
        workingProjectId: "projects:missing",
      }
    ),
    /Project not found/
  )
})

test("a session's rules count as changed until a reply given the current ones is saved", async () => {
  const handlers = await loadHandlers()
  const db = new MemoryDb()
  // An older chat, whose session was never told them.
  const chatId = db.seed("workspaceChats", { status: "idle" })
  const settings = { chatId, access: "ask", additionalInstructions: "" }
  /** Starts a turn with these rules and says whether the session needs telling. */
  const changed = async (rulesVersion: string): Promise<boolean> =>
    ((await handlers.configure({ db }, { ...settings, rulesVersion })) as { rulesChanged: boolean })
      .rulesChanged
  assert.equal(await changed("typed"), true)
  assert.equal(await changed("typed"), true)
  // `workspaceChats.complete` records them.
  await db.patch(chatId, { agentRulesVersion: "typed" })
  assert.equal(await changed("typed"), false)
  assert.equal(await changed("spoken"), true)
  // That turn failed, so which rules the session follows isn't known.
  assert.equal(await changed("typed"), true)
})

test("approval remains active after decision until the running turn completes", async () => {
  const handlers = await loadHandlers()
  const db = new MemoryDb()
  const chatId = db.seed("workspaceChats", {
    status: "running",
    agentAutonomy: "approval",
  })
  const messageId = db.seed("workspaceChatMessages", {
    chatId,
    role: "assistant",
    status: "running",
  })
  await db.patch(chatId, { activeMessageId: messageId })
  const pending = await handlers.requestApproval(
    { db },
    { chatId, messageId, approval: approval() }
  )
  assert.equal((pending as { status: string }).status, "pending")
  await assert.rejects(
    handlers.requestApproval(
      { db },
      { chatId, messageId, approval: approval() }
    ),
    /already pending/
  )
  const decided = await handlers.decideApproval(
    { db },
    { chatId, messageId, approvalId: "approval-1", decision: "approved" }
  )
  assert.equal((decided as { success: boolean }).success, true)
  const state = (await handlers.getApproval({ db }, { chatId, messageId })) as {
    approval: { status: string }
    active: boolean
  }
  assert.equal(state.approval.status, "approved")
  assert.equal(state.active, true)
  await assert.rejects(
    handlers.decideApproval(
      { db },
      { chatId, messageId, approvalId: "approval-1", decision: "denied" }
    ),
    /no longer available/
  )
  await handlers.clearApproval({ db }, { chatId, messageId })
  assert.equal(
    (
      (await handlers.getApproval({ db }, { chatId, messageId })) as {
        approval: { status: string }
      }
    ).approval.status,
    "approved"
  )
})

test("approval guards reject mismatched scope, non-running turns, and expiry", async () => {
  const handlers = await loadHandlers()
  const db = new MemoryDb()
  const chatId = db.seed("workspaceChats", {
    status: "running",
    agentAutonomy: "approval",
  })
  const otherChatId = db.seed("workspaceChats", {
    status: "running",
    agentAutonomy: "approval",
  })
  const messageId = db.seed("workspaceChatMessages", {
    chatId,
    role: "assistant",
    status: "running",
  })
  const userMessageId = db.seed("workspaceChatMessages", {
    chatId,
    role: "user",
    status: "running",
  })
  await db.patch(chatId, { activeMessageId: messageId })
  await assert.rejects(
    handlers.requestApproval(
      { db },
      { chatId: otherChatId, messageId, approval: approval() }
    ),
    /not found/
  )
  await assert.rejects(
    handlers.requestApproval(
      { db },
      { chatId, messageId: userMessageId, approval: approval() }
    ),
    /cannot request/
  )
  await assert.rejects(
    handlers.requestApproval(
      { db },
      { chatId, messageId, approval: approval(Date.now() - 1) }
    ),
    /invalid/
  )
  await handlers.requestApproval(
    { db },
    { chatId, messageId, approval: approval() }
  )
  await assert.rejects(
    handlers.decideApproval(
      { db },
      { chatId, messageId, approvalId: "wrong", decision: "approved" }
    ),
    /no longer available/
  )
  await assert.rejects(
    handlers.decideApproval(
      { db },
      {
        chatId: otherChatId,
        messageId,
        approvalId: "approval-1",
        decision: "approved",
      }
    ),
    /not found/
  )
  await db.patch(chatId, { status: "idle" })
  await assert.rejects(
    handlers.decideApproval(
      { db },
      { chatId, messageId, approvalId: "approval-1", decision: "approved" }
    ),
    /no longer available/
  )
})

test("structured agent requests persist responses with full access", async () => {
  const handlers = await loadHandlers()
  const db = new MemoryDb()
  const chatId = db.seed("workspaceChats", {
    status: "running",
    agentAutonomy: "full",
  })
  const messageId = db.seed("workspaceChatMessages", {
    chatId,
    role: "assistant",
    status: "running",
  })
  await db.patch(chatId, { activeMessageId: messageId })
  const question = {
    ...approval(),
    kind: "question",
    title: "Blitz needs your input",
    input: JSON.stringify({
      questions: [
        {
          id: "audience",
          header: "Audience",
          question: "Who is this for?",
        },
      ],
    }),
  }
  await handlers.requestApproval(
    { db },
    { chatId, messageId, approval: question }
  )
  await handlers.decideApproval(
    { db },
    {
      chatId,
      messageId,
      approvalId: question.id,
      decision: "approved",
      response: JSON.stringify({
        answers: { audience: { answers: ["Beginners"] } },
      }),
    }
  )
  const state = (await handlers.getApproval({ db }, { chatId, messageId })) as {
    approval: { kind: string; response: string }
  }
  assert.equal(state.approval.kind, "question")
  assert.equal(
    state.approval.response,
    JSON.stringify({ answers: { audience: { answers: ["Beginners"] } } })
  )

  await handlers.clearApproval({ db }, { chatId, messageId })
  const confirmation = {
    ...approval(),
    id: "confirmation-1",
    method: "item/tool/call",
    kind: "approval",
    title: "Confirm this step",
    prompt: "Continue with the requested action?",
  }
  await handlers.requestApproval(
    { db },
    { chatId, messageId, approval: confirmation }
  )
  const confirmed = await handlers.decideApproval(
    { db },
    {
      chatId,
      messageId,
      approvalId: confirmation.id,
      decision: "approved",
    }
  )
  assert.equal((confirmed as { success: boolean }).success, true)
})

test("secret answers are scrubbed from completed history while the live response remains available", async () => {
  const handlers = await loadHandlers()
  const db = new MemoryDb()
  const chatId = db.seed("workspaceChats", { status: "running", agentAutonomy: "full" })
  const messageId = db.seed("workspaceChatMessages", { chatId, role: "assistant", status: "running" })
  await db.patch(chatId, { activeMessageId: messageId })
  const request = {
    id: "secret-question",
    method: "claude/can_use_tool",
    kind: "question",
    details: "question",
    input: JSON.stringify({ questions: [{ id: "token", question: "Token", isSecret: true }, { id: "name", question: "Name" }] }),
    expiresAt: Date.now() + 60_000,
  }
  await handlers.requestApproval({ db }, { chatId, messageId, approval: request })
  const response = JSON.stringify({ answers: { token: { answers: ["secret-value"] }, name: { answers: ["Ada"] } } })
  await handlers.decideApproval({ db }, { chatId, messageId, approvalId: request.id, decision: "approved", response })
  const message = await db.get(messageId)
  assert.equal((message?.agentApproval as Record<string, unknown>)?.response, response)
  const history = (message?.agentRequests as Array<Record<string, unknown>>)?.[0]
  assert.equal(history?.response, JSON.stringify({ answers: { name: { answers: ["Ada"] } } }))
  const reloaded = await handlers.getApproval({ db }, { chatId, messageId }) as { approval: Record<string, unknown>; active: boolean }
  assert.equal(reloaded.active, true)
  assert.equal(reloaded.approval.response, response)
})

test("expired, duplicate, stale, and wrong-chat decisions cannot resolve a request", async () => {
  const handlers = await loadHandlers()
  const db = new MemoryDb()
  const chatId = db.seed("workspaceChats", { status: "running", agentAutonomy: "approval" })
  const otherChatId = db.seed("workspaceChats", { status: "running", agentAutonomy: "approval" })
  const messageId = db.seed("workspaceChatMessages", { chatId, role: "assistant", status: "running" })
  const otherMessageId = db.seed("workspaceChatMessages", { chatId: otherChatId, role: "assistant", status: "running" })
  await db.patch(chatId, { activeMessageId: messageId })
  await db.patch(otherChatId, { activeMessageId: otherMessageId })
  const request = { id: "pending", method: "session/request_permission", details: "permission", expiresAt: Date.now() + 60_000 }
  await handlers.requestApproval({ db }, { chatId, messageId, approval: request })
  await assert.rejects(handlers.requestApproval({ db }, { chatId, messageId, approval: { ...request, id: "duplicate" } }), /already pending/)
  await assert.rejects(handlers.decideApproval({ db }, { chatId: otherChatId, messageId, approvalId: request.id, decision: "approved" }), /not found/)
  await assert.rejects(handlers.decideApproval({ db }, { chatId, messageId, approvalId: "stale", decision: "approved" }), /no longer available/)
  await db.patch(messageId, { agentApproval: { ...request, status: "pending", expiresAt: Date.now() - 1 } })
  const expired = await handlers.getApproval({ db }, { chatId, messageId }) as { active: boolean }
  assert.equal(expired.active, false)
  await assert.rejects(handlers.decideApproval({ db }, { chatId, messageId, approvalId: request.id, decision: "approved" }), /no longer available/)
})

test("clearing an expired pending request terminalizes both live state and history", async () => {
  const handlers = await loadHandlers()
  const db = new MemoryDb()
  const chatId = db.seed("workspaceChats", { status: "running", agentAutonomy: "approval" })
  const messageId = db.seed("workspaceChatMessages", { chatId, role: "assistant", status: "running" })
  await db.patch(chatId, { activeMessageId: messageId })
  const request = { id: "expired-request", method: "session/request_permission", details: "permission", expiresAt: Date.now() + 60_000 }
  await handlers.requestApproval({ db }, { chatId, messageId, approval: request })
  const message = await db.get(messageId)
  await db.patch(messageId, { agentApproval: { ...(message?.agentApproval as Record<string, unknown>), expiresAt: Date.now() - 1 } })
  await handlers.clearApproval({ db }, { chatId, messageId })
  const state = await handlers.getApproval({ db }, { chatId, messageId }) as { approval: Record<string, unknown>; active: boolean }
  assert.equal(state.active, false)
  assert.equal(state.approval.status, "expired")
  assert.equal(((await db.get(messageId))?.agentRequests as Array<Record<string, unknown>>)?.[0]?.status, "expired")
})

test("clear marks pending requests cancelled and keeps bounded completed history across reloads", async () => {
  const handlers = await loadHandlers()
  const db = new MemoryDb()
  const chatId = db.seed("workspaceChats", { status: "running", agentAutonomy: "full" })
  const messageId = db.seed("workspaceChatMessages", { chatId, role: "assistant", status: "running" })
  await db.patch(chatId, { activeMessageId: messageId })
  for (let i = 0; i < 22; i++) {
    await handlers.requestApproval({ db }, { chatId, messageId, approval: { id: `request-${i}`, method: "item/tool/call", kind: "question", details: `request-${i}`, input: JSON.stringify({ questions: [{ id: "answer", question: "Answer" }] }), expiresAt: Date.now() + 60_000 } })
    await handlers.decideApproval({ db }, { chatId, messageId, approvalId: `request-${i}`, decision: "approved", response: JSON.stringify({ answers: { answer: { answers: [`${i}`] } } }) })
  }
  const state = await handlers.getApproval({ db }, { chatId, messageId }) as { approval: Record<string, unknown>; active: boolean }
  assert.equal(state.active, true)
  assert.equal(state.approval.status, "approved")
  const message = await db.get(messageId)
  const history = message?.agentRequests as Array<Record<string, unknown>>
  assert.equal(history.length, 20)
  assert.equal(history[0]?.id, "request-2")
  await handlers.clearApproval({ db }, { chatId, messageId })
  assert.equal((await handlers.getApproval({ db }, { chatId, messageId }) as { approval: Record<string, unknown> }).approval.status, "approved")
})

test("changing level keeps the session, except to or from full access", async () => {
  const handlers = await loadHandlers()
  const db = new MemoryDb()
  const chatId = db.seed("workspaceChats", { status: "idle" })
  const settings = { chatId, additionalInstructions: "", workingProjectId: undefined }
  await handlers.configure({ db }, { ...settings, access: "ask" })
  // Chosen in the menu, which saves it at once, or sent with a message, as a lab's is.
  for (const [access, how, resetContext] of [
    ["auto", "sent", false],
    ["plan", "chosen", false],
    ["edits", "sent", false],
    ["full", "chosen", true],
    ["full", "sent", false],
    ["auto", "chosen", true],
    ["full", "sent", true],
  ] as const) {
    if (how === "chosen") await handlers.setAccess({ db }, { chatId, access })
    const savedAccess = (await db.get(chatId))?.agentAccess
    const configured = await handlers.configure({ db }, { ...settings, access, savedAccess })
    assert.deepEqual(configured, { resetContext, rulesChanged: false, allowedCommands: [] }, access)
    const chat = await db.get(chatId)
    assert.equal(chat?.agentAccess, access)
    // Labs, and an older version opening the same data, still read this one.
    assert.equal(chat?.agentAutonomy, access === "full" ? "full" : "approval")
    assert.equal(
      ((await handlers.getSettings({ db }, { chatId })) as { access: string }).access,
      access
    )
  }
})

test("the walkthrough's level changes nothing else in the settings", async () => {
  const handlers = await loadHandlers("settings")
  const { DEFAULT_AI_MODEL_SETTINGS } = await import("../lib/ai-model-settings.ts")
  // On a new installation nothing is saved yet, so the rest stays at its defaults.
  const db = new MemoryDb()
  assert.equal(await handlers.get({ db }, {}), null)
  await handlers.setChatAccess({ db }, { access: "ask" })
  assert.deepEqual(await handlers.get({ db }, {}), { ...DEFAULT_AI_MODEL_SETTINGS, chatAccess: "ask" })

  const chosen = {
    ...DEFAULT_AI_MODEL_SETTINGS,
    replyProvider: "claude-code",
    replyModel: "claude-haiku-5-5",
    replyEffort: "low",
    chatAccess: "full",
  }
  const used = new MemoryDb()
  used.seed("aiModelSettings", chosen)
  await handlers.setChatAccess({ db: used }, { access: "edits" })
  assert.deepEqual(await handlers.get({ db: used }, {}), { ...chosen, chatAccess: "edits" })
  assert.equal(used.rows.length, 1)
})

test("a chat from before levels goes by its own provider's old setting", async () => {
  const handlers = await loadHandlers()
  const { DEFAULT_AI_MODEL_SETTINGS } = await import("../lib/ai-model-settings.ts")
  const db = new MemoryDb()
  db.seed("aiModelSettings", {
    ...DEFAULT_AI_MODEL_SETTINGS,
    replyProvider: "claude-code",
    replyModel: "auto",
    replyEffort: "default",
    providerApprovalPolicies: { "claude-code": "full-access" },
  })
  const access = async (fields: Record<string, unknown>) => {
    const chatId = db.seed("workspaceChats", { status: "idle", ...fields })
    return ((await handlers.getSettings({ db }, { chatId })) as { access: string }).access
  }
  assert.equal(await access({ providerId: "claude-code" }), "full")
  assert.equal(await access({ providerId: "codex" }), "ask")
  // The oldest chats saved only their Codex thread.
  assert.equal(await access({ codexThreadId: "thread-1" }), "ask")
})

test("choosing a level forgets the commands allowed until then, and a lesson has none", async () => {
  const handlers = await loadHandlers()
  const db = new MemoryDb()
  const chatId = db.seed("workspaceChats", {
    status: "idle",
    agentAutonomy: "approval",
    agentPlanFirst: true,
    agentAllowedCommands: ["npm test"],
  })
  const otherChatId = db.seed("workspaceChats", { status: "idle", agentAccess: "ask" })
  await handlers.setAccess({ db }, { chatId, access: "edits" })
  const chat = await db.get(chatId)
  assert.equal(chat?.agentAccess, "edits")
  assert.equal(chat?.agentPlanFirst, undefined)
  assert.equal(chat?.agentAllowedCommands, undefined)
  // The level is the chat's own.
  assert.equal((await db.get(otherChatId))?.agentAccess, "ask")
  const lesson = db.seed("workspaceChats", { status: "idle", purpose: "teach" })
  await assert.rejects(handlers.setAccess({ db }, { chatId: lesson, access: "full" }), /lesson/)
})

test("a level chosen while a message is starting isn't undone by it", async () => {
  const handlers = await loadHandlers()
  const db = new MemoryDb()
  const settings = { additionalInstructions: "", workingProjectId: undefined }
  /** Starts a turn in a chat that is on Ask first by the time it does. */
  const started = async (turn: Record<string, unknown>) => {
    const chatId = db.seed("workspaceChats", { status: "running", agentAccess: "auto", agentAllowedCommands: ["npm test"] })
    await handlers.setAccess({ db }, { chatId, access: "ask" })
    await handlers.configure({ db }, { ...settings, chatId, ...turn })
    return (await db.get(chatId))?.agentAccess
  }
  assert.equal(await started({ access: "auto", savedAccess: "auto" }), "ask")
  // Nor by one given full access to build a lab, or a caller that doesn't say what it saw.
  assert.equal(await started({ access: "full", savedAccess: "auto" }), "ask")
  assert.equal(await started({ access: "full" }), "ask")

  // One sent before the menu's choice was saved is run, and saved, at that choice.
  const chatId = db.seed("workspaceChats", { status: "running", agentAccess: "auto", agentAllowedCommands: ["npm test"] })
  assert.deepEqual(
    (await handlers.configure({ db }, { ...settings, chatId, access: "ask", savedAccess: "auto" }) as { allowedCommands: string[] }).allowedCommands,
    []
  )
  const chat = await db.get(chatId)
  assert.equal(chat?.agentAccess, "ask")
  assert.equal(chat?.agentAllowedCommands, undefined)
})

test("commands allowed in one project's folder don't follow the chat to another", async () => {
  const handlers = await loadHandlers()
  const db = new MemoryDb()
  const first = db.seed("projects", {})
  const second = db.seed("projects", {})
  const chatId = db.seed("workspaceChats", {
    status: "idle",
    agentAccess: "ask",
    workingProjectId: first,
    agentAllowedCommands: ["npm test"],
  })
  const settings = { chatId, access: "ask", additionalInstructions: "" }
  /** Starts a turn in a project, and returns what it may run without asking. */
  const allowed = async (workingProjectId: string) =>
    ((await handlers.configure({ db }, { ...settings, workingProjectId })) as { allowedCommands: string[] }).allowedCommands
  assert.deepEqual(await allowed(first), ["npm test"])
  assert.deepEqual((await db.get(chatId))?.agentAllowedCommands, ["npm test"])
  assert.deepEqual(await allowed(second), [])
  assert.equal((await db.get(chatId))?.agentAllowedCommands, undefined)
})

/** Shows one request in a running chat, answers it, and returns the chat afterwards. */
async function answered(
  chat: Record<string, unknown>,
  request: Record<string, unknown>,
  answer: { decision: "approved" | "denied"; response?: string }
) {
  const handlers = await loadHandlers()
  const db = new MemoryDb()
  const chatId = db.seed("workspaceChats", { status: "running", ...chat })
  const messageId = db.seed("workspaceChatMessages", { chatId, role: "assistant", status: "running" })
  await db.patch(chatId, { activeMessageId: messageId })
  await handlers.requestApproval({ db }, { chatId, messageId, approval: { ...approval(), ...request } })
  await handlers.decideApproval({ db }, { chatId, messageId, approvalId: "approval-1", ...answer })
  return (await db.get(chatId))!
}

/** The stored controls of a request that offers one lasting answer. */
const offering = (value: string) =>
  JSON.stringify({ approvalOptions: [{ value: "accept", label: "Allow once" }, { value, label: "Lasting" }] })

test("approving a plan moves a chat on Plan to Accept edits, and nothing else does", async () => {
  const plan = { method: "approval/plan", details: "1. Move notes" }
  const approved = { decision: "approved" } as const
  assert.equal((await answered({ agentAccess: "plan" }, plan, approved)).agentAccess, "edits")
  const sentBack = { decision: "denied", response: JSON.stringify({ feedback: "Fewer folders" }) } as const
  assert.equal((await answered({ agentAccess: "plan" }, plan, sentBack)).agentAccess, "plan")
  // A level picked while the plan waited is what the learner wants next.
  for (const access of ["ask", "auto", "full"])
    assert.equal((await answered({ agentAccess: access }, plan, approved)).agentAccess, access)
})

test("a lasting answer is kept only for the kind of request that offered it", async () => {
  const edit = { method: "approval/file-change", input: offering("acceptAllEdits") }
  const command = {
    method: "approval/command",
    input: offering("acceptCommand"),
    details: JSON.stringify({ request: {}, command: "npm test" }),
  }
  /** An approval with one choice. */
  const choose = (optionId: string) =>
    ({ decision: "approved", response: JSON.stringify({ optionId }) }) as const
  const ask = { agentAccess: "ask" }

  assert.equal((await answered(ask, edit, choose("acceptAllEdits"))).agentAccess, "edits")
  assert.equal((await answered(ask, edit, choose("accept"))).agentAccess, "ask")
  assert.equal((await answered({ agentAccess: "full" }, edit, choose("acceptAllEdits"))).agentAccess, "full")
  assert.deepEqual((await answered(ask, command, choose("acceptCommand"))).agentAllowedCommands, ["npm test"])
  // Refused, not offered, or offered for something else: nothing lasts.
  const denied = { decision: "denied", response: JSON.stringify({ optionId: "acceptAllEdits" }) } as const
  assert.equal((await answered(ask, edit, denied)).agentAccess, "ask")
  assert.equal((await answered(ask, command, choose("acceptAllEdits"))).agentAccess, "ask")
  assert.equal((await answered(ask, { ...command, input: undefined }, choose("acceptCommand"))).agentAllowedCommands, undefined)
  assert.equal((await answered(ask, { ...command, method: "approval/tool" }, choose("acceptCommand"))).agentAllowedCommands, undefined)
})

test("a chat keeps its latest fifty allowed commands, each once", async () => {
  const saved = Array.from({ length: 50 }, (_, index) => `make ${index}`)
  const chat = await answered(
    { agentAccess: "ask", agentAllowedCommands: saved },
    {
      method: "approval/command",
      input: offering("acceptCommand"),
      details: JSON.stringify({ command: "npm test" }),
    },
    { decision: "approved", response: JSON.stringify({ optionId: "acceptCommand" }) }
  )
  const allowed = chat.agentAllowedCommands as string[]
  assert.equal(allowed.length, 50)
  assert.equal(allowed[0], "make 1")
  assert.equal(allowed.at(-1), "npm test")
})
