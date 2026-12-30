/**
 * Checks the database side of writing a lesson one section ahead: when a
 * section is due, that Next puts the finished one in the lesson and carries on
 * in the session it was written in, and that anything else the lesson does
 * throws it away with that session.
 */
import assert from "node:assert/strict"
import { before, beforeEach, test } from "node:test"

import { TEACH_QUICK_REPLIES } from "../lib/teach.ts"
import { loadConvex, MemoryDb, type Handler } from "./fixtures/memory-convex.ts"

const outline = {
  title: "Packets",
  sections: [
    { id: "s1", title: "Layers" },
    { id: "s2", title: "Delay" },
  ],
}

let prepared: Record<string, Handler>
let units: Record<string, Handler>
let chats: Record<string, Handler>
let db: MemoryDb
let ctx: { db: MemoryDb } & Record<string, unknown>
let chatId: string
let replyId: string

before(async () => {
  ;({ preparedSections: prepared, units, workspaceChats: chats } = await loadConvex(
    "preparedSections",
    "units",
    "workspaceChats"
  ))
})

beforeEach(async () => {
  db = new MemoryDb()
  ctx = {
    db,
    scheduler: { runAfter: async () => undefined },
    runMutation: (_fn: unknown, args: Record<string, unknown>) => units.recordTeachProgress(ctx, args),
  }
  const projectId = await db.insert("projects", { title: "Networks", createdAt: 1 })
  const unitId = await db.insert("units", { projectId, title: "Packets", order: 1, createdAt: 1, updatedAt: 1 })
  chatId = await db.insert("workspaceChats", {
    projectId,
    unitId,
    purpose: "teach",
    title: "Teach: Packets",
    teachOutline: outline,
    teachSectionIndex: 0,
    teachTaughtSectionIds: ["s1"],
    status: "idle",
    providerId: "claude-code",
    providerSessionId: "session-1",
    codexContextReady: true,
    updatedAt: 1,
  })
  await db.insert("workspaceChatMessages", {
    chatId, role: "user", content: TEACH_QUICK_REPLIES.next, clientMessageId: "m1", status: "completed", createdAt: 1, updatedAt: 1,
  })
  replyId = await db.insert("workspaceChatMessages", {
    chatId, role: "assistant", content: "```section\ns1\n```\n\nLayers.", clientMessageId: "m1", providerTurnId: "turn-1", status: "completed", createdAt: 2, updatedAt: 2,
  })
})

/** What is due, as the server is told it. */
type Due = { sectionId: string; after: string; basis: Record<string, unknown>; throughTurnId: string; providerId: string }

/** Asks what should be written now. */
const due = () => prepared.due(ctx, { chatId }) as Promise<Due | null>

/** Leaves a section written from what is due, as the server does. */
async function write(overrides: Record<string, unknown> = {}): Promise<boolean> {
  const now = await due()
  assert.ok(now)
  return save(now, overrides)
}

/** Saves a section written from what was due earlier. */
function save(from: Due, overrides: Record<string, unknown> = {}): Promise<boolean> {
  return prepared.save(ctx, {
    chatId,
    sectionId: from.sectionId,
    after: from.after,
    basis: from.basis,
    content: `\`\`\`section\n${from.sectionId}\n\`\`\`\n\nWritten ahead.`,
    citations: [],
    providerId: from.providerId,
    providerSessionId: "session-2",
    providerTurnId: "turn-2",
    copiedTurns: [{ from: "turn-1", to: "copy-1" }],
    restated: false,
    updateDelivered: false,
    ...overrides,
  }) as Promise<boolean>
}

/** Presses Next. */
const take = (overrides: Record<string, unknown> = {}) =>
  prepared.take(ctx, {
    chatId, clientMessageId: "m2", message: TEACH_QUICK_REPLIES.next, after: replyId, spoken: false, ...overrides,
  }) as Promise<{ messageId: string; sectionId: string } | null>

/** The runtime sessions waiting to be deleted. */
const deleted = () =>
  db.table("runtimeThreadJobs").filter(({ kind }) => kind === "delete").map(({ threadId }) => threadId)

test("Next shows the section written ahead and carries on in its session", async () => {
  assert.deepEqual(await due(), {
    projectId: db.table("projects")[0]._id,
    sectionId: "s2",
    after: replyId,
    basis: { sessionId: "session-1" },
    throughTurnId: "turn-1",
    restate: false,
    providerId: "claude-code",
    providerModel: null,
    providerEffort: null,
  })
  const before = { ...(await db.get(chatId)) }
  assert.equal(await write(), true)
  assert.deepEqual(await db.get(chatId), before, "The lesson doesn't change until Next is pressed")
  assert.equal(await due(), null, "One section ahead is enough")

  const shown = await take()
  assert.equal(shown?.sectionId, "s2")
  const messages = db.table("workspaceChatMessages")
  assert.deepEqual(messages.map(({ role, status }) => [role, status]), [
    ["user", "completed"], ["assistant", "completed"], ["user", "completed"], ["assistant", "completed"],
  ])
  assert.equal(messages[1].providerTurnId, "copy-1", "Earlier turns are found by their names in the copy")
  assert.equal(messages[3].providerTurnId, "turn-2")
  assert.ok((messages[3].createdAt as number) > (messages[2].createdAt as number))
  const chat = await db.get(chatId)
  assert.equal(chat?.providerSessionId, "session-2")
  assert.equal(chat?.teachSectionIndex, 1)
  assert.deepEqual(chat?.teachTaughtSectionIds, ["s1", "s2"])
  assert.deepEqual(deleted(), ["session-1"])
  assert.deepEqual(db.table("preparedSections"), [])

  // The recap comes after the last section, and nothing after that.
  const recap = await due()
  assert.equal(recap?.sectionId, "done")
  assert.equal(recap?.throughTurnId, "turn-2")
  assert.equal(await save(recap!, { content: "```section\ndone\n```\n\nRecap.", providerSessionId: "session-3" }), true)
  assert.equal((await take({ clientMessageId: "m3", after: shown?.messageId }))?.sectionId, "done")
  assert.equal(await due(), null)
})

test("Next pressed twice shows one section", async () => {
  await write()
  assert.ok(await take())
  assert.equal(await take({ clientMessageId: "m3" }), null, "It answers a reply the lesson has moved past")
  assert.equal(await take({ after: undefined }), null)
  assert.equal(db.table("workspaceChatMessages").length, 4)
})

test("a section is only kept if it teaches what is next and the lesson is where it was", async () => {
  const from = (await due())!
  assert.equal(await save(from, { content: "```section\ns1\n```\n\nLayers again." }), false)
  assert.equal(await save(from, { content: "No marker." }), false)
  for (const change of [
    { status: "running" },
    { providerSessionId: "session-9" },
    { contextCompactions: [{ at: 5, origin: "manual" }] },
    { teachUpdates: [{ at: 5, summary: "New file." }] },
    { providerId: "codex" },
    { isArchived: true },
  ]) {
    const chat = { ...(await db.get(chatId)) }
    await db.patch(chatId, change)
    assert.equal(await save(from), false, JSON.stringify(change))
    db.rows.set(chatId, chat as never)
  }
  assert.equal(await save(from), true)
})

test("a section written ahead isn't shown once the lesson has changed under it", async () => {
  await write()
  for (const change of [
    { contextCompactions: [{ at: 5, origin: "manual" }] },
    { teachUpdates: [{ at: 5, summary: "New file." }] },
    { providerHandoff: { from: "claude-code" } },
    { compactingSince: Date.now() },
    { status: "running" },
  ]) {
    const chat = { ...(await db.get(chatId)) }
    await db.patch(chatId, change)
    assert.equal(await take(), null, JSON.stringify(change))
    db.rows.set(chatId, chat as never)
  }
  assert.equal(await take({ message: "Teach section 1: Layers" }), null)
  assert.ok(await take())
})

test("a section written to be heard is only for a voice lesson", async () => {
  await write({ spoken: true })
  assert.equal(await take(), null)
  assert.ok(await take({ spoken: true }))
})

test("nothing is written ahead when Next wouldn't have the tutor write", async () => {
  for (const change of [
    // The first section starts by itself once the lesson is planned.
    { teachTaughtSectionIds: [] },
    { teachSectionIndex: 2 },
    { purpose: undefined },
    // Neither can copy a session.
    { providerId: "opencode" },
    { providerId: "antigravity" },
    { providerSessionId: undefined },
    { codexContextReady: false },
    { status: "failed" },
    // The turn compacts it first.
    { contextUsage: { usedTokens: 190_000, maxTokens: 200_000, percent: 95, updatedAt: 1 } },
    // It came with a shared lesson.
    { teachReceivedSectionIds: ["s2"] },
  ]) {
    const chat = { ...(await db.get(chatId)) }
    await db.patch(chatId, change)
    assert.equal(await due(), null, JSON.stringify(change))
    db.rows.set(chatId, chat as never)
  }
  await db.patch(replyId, { status: "failed" })
  assert.equal(await due(), null)
})

test("any other turn throws the section away with its session", async () => {
  await write()
  await chats.startTurn(ctx, {
    chatId, clientMessageId: "m9", message: "Teach section 1: Layers", attachments: [], providerId: "claude-code", providerModel: null, providerEffort: null,
  })
  assert.deepEqual(db.table("preparedSections"), [])
  assert.deepEqual(deleted(), ["session-2"])
})

test("starting the lesson over throws the section away", async () => {
  await write()
  await units.restartTeach(ctx, { unitId: (await db.get(chatId))!.unitId })
  assert.deepEqual(db.table("preparedSections"), [])
  // The old lesson is kept with its own session.
  assert.deepEqual(deleted(), ["session-2"])
})

test("a turn that takes over a section being written moves the lesson into its session", async () => {
  const message = await db.insert("workspaceChatMessages", {
    chatId, role: "assistant", content: "", clientMessageId: "m2", status: "running", createdAt: 4, updatedAt: 4,
  })
  await db.patch(chatId, { status: "running", activeMessageId: message })
  await chats.bindTurn(ctx, {
    chatId,
    messageId: message,
    providerId: "claude-code",
    providerSessionId: "session-2",
    providerTurnId: "turn-2",
    copiedTurns: [{ from: "turn-1", to: "copy-1" }],
    replacesSession: true,
  })
  assert.equal((await db.get(chatId))?.providerSessionId, "session-2")
  assert.equal((await db.get(replyId))?.providerTurnId, "copy-1")
  assert.deepEqual(deleted(), ["session-1"])
})
