/**
 * Runs whole turns through the workspace chat route (`app/api/chat/route.ts`):
 * each test posts a request to the real route and reads the streamed events
 * back, with the database, AI provider, and file storage replaced by the
 * stand-ins in `fixtures/chat-route-stubs.ts`. They pin down what the route
 * saves and sends, so its internals can be reorganised safely.
 */
import assert from "node:assert/strict"
import { createHash, randomBytes } from "node:crypto"
import { access, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, beforeEach, test } from "node:test"

import sharp from "sharp"

import { DEFAULT_AI_MODEL_SETTINGS } from "../lib/ai-model-settings.ts"
import { citationKey } from "../lib/citable-text.ts"
import { CardChatError } from "../lib/server/card-chat.ts"
import { activeChatRunCount, pauseAndAwaitChatRun } from "../lib/server/chat-run-registry.ts"
import {
  workspaceChatInstructions,
  workspaceChatPromptParts,
} from "../lib/server/workspace-chat-prompt.ts"
import { TEACH_MOVED_ON } from "../lib/teach-focus.ts"
import { TEACH_QUICK_REPLIES } from "../lib/teach.ts"
import {
  resetChatRouteHarness,
  type ChatRouteHarness,
  type ProviderScript,
} from "./fixtures/chat-route-stubs.ts"

/** Modules the stand-ins replace when the route or its `chat-turn` helpers import them. */
const STUBBED = [
  "lib/server/convex.ts",
  "lib/server/providers/run-text-turn.ts",
  "lib/server/chat-agent.ts",
  "lib/server/chat-title.ts",
  "lib/server/provider-handoff.ts",
  "lib/server/providers/codex-models.ts",
  "lib/server/question-bank.ts",
  "lib/server/project-agent.ts",
  "lib/server/project-files.ts",
  "lib/server/teach-compaction.ts",
]

type RoutePost = (request: Request) => Promise<Response>

/**
 * Loads the route with its `@/` imports resolved from the repository root and
 * its outside services swapped for the stand-ins. Other modules that import
 * the same services keep the real ones.
 */
async function loadRoute(): Promise<RoutePost> {
  type Context = { conditions: string[]; parentURL?: string }
  type Result = { url: string; format?: string }
  const { registerHooks } = (await import("node:module")) as unknown as {
    registerHooks: (hooks: {
      resolve: (
        specifier: string,
        context: Context,
        next: (specifier: string, context: Context) => Result
      ) => Result
    }) => { deregister: () => void }
  }
  const root = new URL("../", import.meta.url)
  const routeUrl = new URL("app/api/chat/route.ts", root).href
  const stubsUrl = new URL("fixtures/chat-route-stubs.ts", import.meta.url).href
  const stubbedUrls = new Set(STUBBED.map((path) => new URL(path, root).href))
  const helpersUrl = new URL("lib/server/chat-turn/", root).href
  /** Whether a module is the route or one of its `chat-turn` helpers. */
  const routeSide = (url: string | undefined): boolean =>
    url === routeUrl || Boolean(url?.startsWith(helpersUrl))
  /** Tries a path with each source extension Next.js would accept. */
  const withExtensions = (
    base: string,
    context: Context,
    next: (specifier: string, context: Context) => Result
  ): Result | undefined => {
    for (const suffix of ["", ".ts", ".tsx", ".js", "/index.ts"]) {
      try {
        return next(base + suffix, context)
      } catch {
        /* Try the next extension. */
      }
    }
    return undefined
  }
  /** Resolves `@/` from the repository root and extensionless relative paths. */
  const resolveSource = (
    specifier: string,
    context: Context,
    next: (specifier: string, context: Context) => Result
  ): Result => {
    if (specifier.startsWith("@/")) {
      const found = withExtensions(
        new URL(specifier.slice(2), root).href,
        context,
        next
      )
      if (found) return found
    }
    try {
      return next(specifier, context)
    } catch (error) {
      if (specifier.startsWith(".")) {
        const found = withExtensions(specifier, context, next)
        if (found) return found
      }
      throw error
    }
  }
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      const resolved = resolveSource(specifier, context, next)
      return routeSide(context.parentURL) && stubbedUrls.has(resolved.url)
        ? next(stubsUrl, context)
        : resolved
    },
  })
  try {
    return ((await import(routeUrl)) as { POST: RoutePost }).POST
  } finally {
    hooks.deregister()
  }
}

let POST: RoutePost
let directory: string
let harness: ChatRouteHarness

before(async () => {
  directory = await mkdtemp(join(tmpdir(), "chat-route-"))
  process.env.BLITZ_CODEX_WORKSPACE = join(directory, "chats")
  delete process.env.BLITZ_VOICE_MODEL
  POST = await loadRoute()
})

after(async () => {
  await rm(directory, { recursive: true, force: true })
})

const CHAT = "chat-1"
const REPLY = "reply-1"
/** Names the rules a typed chat runs with, as `chatRulesVersion` does. */
const TYPED_RULES = createHash("sha256").update(workspaceChatInstructions(false)).digest("hex").slice(0, 16)
/** A small whole picture: one that can't be decoded is never sent. */
const PNG = await sharp({ create: { width: 4, height: 3, channels: 3, background: "#123456" } })
  .png()
  .toBuffer()

/** The originals a prompt lists for the images sent as smaller copies. */
const listedOriginals = (prompt: string) =>
  [...prompt.matchAll(/^- Image (\d+ of \d+): (".*")$/gm)].map(([, place, path]) => ({
    place,
    path: JSON.parse(path) as string,
  }))

/** What `workspaceChats:startTurn` returns for an ordinary next turn. */
function startedTurn(overrides: Record<string, unknown> = {}) {
  return {
    chatId: CHAT,
    assistantMessageId: REPLY,
    providerId: "codex",
    providerSessionId: null,
    codexThreadId: null,
    shouldReplayContext: false,
    workspaceFolderId: null,
    fork: null,
    context: { compactFirst: false, restate: false },
    redo: null,
    providerHandoff: null,
    replyPrefix: "",
    replayContext: { messages: [], projectIds: [], attachments: [] },
    ...overrides,
  }
}

/** A Teach session on one unit with one source file and no outline yet. */
function teachContext(overrides: Record<string, unknown> = {}) {
  return {
    projectId: "project-1",
    moduleTitle: "Computer Architecture",
    unitId: "unit-1",
    unitTitle: "Week 3",
    unitTitleSource: "auto",
    outline: null,
    sectionIndex: null,
    plan: null,
    planSaved: false,
    knownConcepts: { strong: [], shaky: [] },
    sources: [
      { id: "source-1", filename: "week3.pdf", text: "Caches keep hot data close.", truncated: false },
    ],
    turnInstruction: null,
    update: null,
    citationChunkIds: ["chunk-1"],
    citationFocus: null,
    referenceExcerpts: [],
    ...overrides,
  }
}

beforeEach(() => {
  harness = resetChatRouteHarness(join(directory, "projects"))
  harness.handlers = {
    "chatContext:getProjects": () => [],
    "settings:get": () => null,
    "workspaceChats:replySelection": () => null,
    "workspaceChats:startTurn": () => startedTurn(),
    "units:teachContext": () => null,
    "chatAgents:getSettings": () => ({
      access: "ask",
      additionalInstructions: "",
    }),
    "chatAgents:configure": () => ({ resetContext: false, allowedCommands: ["npm test"] }),
    "chatCitations:projectPassages": () => ({ results: [] }),
    "chatCitations:prepare": () => [],
    "chatCitations:sectionPassages": () => [],
  }
})

/** Passes one provider event to the route. */
function emit(
  options: Parameters<ProviderScript>[1],
  event: Record<string, unknown>
): void {
  options.onEvent?.(event as never)
}

/** A provider attempt that starts a turn and streams `text` as its whole reply. */
function replies(
  text: string,
  {
    threadId = "thread-1",
    turnId = "turn-1",
    before = [],
  }: { threadId?: string; turnId?: string; before?: Record<string, unknown>[] } = {}
): ProviderScript {
  return async (request, options) => {
    request.fork?.onCopied?.(threadId)
    emit(options, { type: "turn-started", threadId, turnId })
    for (const event of before) emit(options, event)
    emit(options, { type: "text-delta", delta: text })
    return { threadId, turnId, text, durationMs: 5 }
  }
}

/** A provider attempt that fails before the runtime accepts the turn. */
function failsBeforeStart(error: Error): ProviderScript {
  return async () => {
    throw error
  }
}

/** Posts a chat request and reads every streamed event. */
async function post(
  body: Record<string, unknown> | string,
  headers: Record<string, string> = { origin: "http://localhost:3000" }
) {
  const response = await POST(
    new Request("http://localhost:3000/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  )
  const text = await response.text()
  const streamed = response.headers
    .get("content-type")
    ?.startsWith("application/x-ndjson")
  return {
    status: response.status,
    body: streamed ? undefined : (JSON.parse(text) as { error: string }),
    events: streamed
      ? text
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line) as Record<string, unknown>)
      : [],
  }
}

/** A message in an existing chat. */
function message(overrides: Record<string, unknown> = {}) {
  return {
    chatId: CHAT,
    clientMessageId: "client-1",
    message: "What is a cache?",
    projectIds: [],
    attachments: [],
    ...overrides,
  }
}

/** Arguments of each call the route made to one Convex function. */
function calls(name: string): Record<string, unknown>[] {
  return harness.calls
    .filter((call) => call.name === name)
    .map((call) => call.args)
}

/** The streamed event types, in order. */
function types(events: Record<string, unknown>[]): unknown[] {
  return events.map((event) => event.type)
}

test("rejects requests from other sites and malformed JSON before starting a turn", async () => {
  const foreign = await post(message(), { origin: "https://example.com" })
  assert.equal(foreign.status, 400)
  assert.equal(foreign.body?.error, "Open Blitz to send a chat message")
  const malformed = await post("{not json")
  assert.equal(malformed.status, 400)
  assert.equal(malformed.body?.error, "Chat request must be valid JSON")
  const empty = await post(message({ message: " " }))
  assert.equal(empty.status, 400)
  assert.equal(empty.body?.error, "Message is required")
  assert.deepEqual(harness.calls, [])
})

test("streams a new chat's reply, saves it, and names the chat", async () => {
  harness.handlers["workspaceChats:startTurn"] = () =>
    startedTurn({ initialTitle: "What is a cache?" })
  harness.title = "Caches"
  harness.attempts = [
    async (_request, options) => {
      emit(options, { type: "turn-started", threadId: "thread-1", turnId: "turn-1" })
      emit(options, {
        type: "activity",
        notification: {
          method: "tool/started",
          params: { itemId: "tool-1", tool: { kind: "command", name: "shell", input: { command: "ls" } } },
        },
      })
      emit(options, { type: "thought-delta", delta: "Recall the notes." })
      emit(options, { type: "text-delta", delta: "A small, " })
      emit(options, { type: "text-delta", delta: "fast store." })
      return {
        threadId: "thread-1",
        turnId: "turn-1",
        text: "A small, fast store.",
        thought: "Recall the notes.",
        durationMs: 42,
      }
    },
  ]

  const { status, events } = await post(message({ chatId: undefined }))

  assert.equal(status, 200)
  assert.deepEqual(types(events), [
    "started",
    "activity",
    "thought-delta",
    "delta",
    "delta",
    "complete",
  ])
  assert.deepEqual(events[0], { type: "started", chatId: CHAT, messageId: REPLY })
  assert.deepEqual(events.at(-1), {
    type: "complete",
    chatId: CHAT,
    threadId: "thread-1",
    durationMs: 42,
  })

  const [start] = calls("workspaceChats:startTurn")
  assert.equal(start.message, "What is a cache?")
  assert.equal(start.clientMessageId, "client-1")
  assert.equal(start.chatId, undefined)
  assert.equal(start.providerId, "codex")

  const [request] = harness.requests
  assert.equal(harness.requests.length, 1)
  assert.match(request.prompt, /What is a cache\?/)
  assert.match(request.prompt, /No course passages are attached to this turn/)
  assert.equal(request.threadId, undefined)
  assert.equal(request.sandbox, "read-only")
  assert.equal(request.approvalPolicy, "on-request")
  assert.equal(request.workspaceDirectory, join(directory, "chats", CHAT))
  assert.ok(
    request.developerInstructions?.includes(`Work in ${join(directory, "chats", CHAT)}.`)
  )
  // A request that says nothing about access goes by what the chat has saved.
  assert.equal(request.access, "ask")
  assert.equal(harness.agentSessions[0].access, "ask")
  assert.equal(harness.agentSessions[0].workspaceDirectory, join(directory, "chats", CHAT))
  assert.deepEqual(harness.agentSessions[0].allowedCommands, ["npm test"])

  assert.deepEqual(calls("workspaceChats:bindTurn"), [
    {
      chatId: CHAT,
      messageId: REPLY,
      providerId: "codex",
      providerSessionId: "thread-1",
      providerTurnId: "turn-1",
      codexThreadId: "thread-1",
      codexTurnId: "turn-1",
    },
  ])
  assert.deepEqual(calls("workspaceChats:complete"), [
    {
      chatId: CHAT,
      messageId: REPLY,
      providerId: "codex",
      providerSessionId: "thread-1",
      providerTurnId: "turn-1",
      codexThreadId: "thread-1",
      codexTurnId: "turn-1",
      rulesVersion: TYPED_RULES,
      reply: "A small, fast store.",
      thought: "Recall the notes.",
      durationMs: 42,
    },
  ])
  const savedEvents = calls("workspaceChats:saveProviderEvents")
  assert.ok(savedEvents.length >= 1)
  assert.deepEqual(
    (savedEvents.at(-1)!.events as { id: string; title: string }[]).map(
      ({ id, title }) => ({ id, title })
    ),
    [{ id: "tool-1", title: "Run command" }]
  )
  assert.deepEqual(calls("workspaceChats:setGeneratedTitle"), [
    { chatId: CHAT, title: "Caches", expectedCurrentTitle: "What is a cache?" },
  ])
  assert.deepEqual(calls("workspaceChats:assignProject"), [])
  assert.deepEqual(calls("workspaceChats:fail"), [])
})

test("files a new chat under the project it is about, unless it was started in one", async () => {
  const projects = [{ id: "project-1", title: "Computer Architecture", units: ["Week 3: Caches"] }]
  /** Starts a new chat, with title generation set to name the first project. */
  const start = async (overrides: Record<string, unknown> = {}) => {
    Object.assign(harness, { calls: [], requests: [], titleRequests: [] })
    harness.handlers["workspaceChats:startTurn"] = () =>
      startedTurn({ initialTitle: "What is a cache?" })
    harness.handlers["chatContext:filingProjects"] = () => projects
    harness.handlers["chatContext:getProjects"] = ({ projectIds }) =>
      (projectIds as string[]).map((id) => ({ id, title: id }))
    harness.handlers["courseFiles:list"] = () => ({ title: "Module", files: [], cursor: null })
    harness.attempts = [
      async () => ({ threadId: "thread-1", turnId: "turn-1", text: "A store.", durationMs: 1 }),
    ]
    const { status } = await post(message({ chatId: undefined, ...overrides }))
    assert.equal(status, 200)
    assert.deepEqual(calls("workspaceChats:fail"), [])
  }

  harness.titleProject = "project-1"
  await start()
  assert.deepEqual(harness.titleRequests[0].projects, projects)
  assert.deepEqual(calls("workspaceChats:assignProject"), [
    { chatId: CHAT, projectId: "project-1", isAutoFiled: true },
  ])

  // One attached project settles it, so the model isn't asked.
  harness.titleProject = undefined
  await start({ projectIds: ["project-2"] })
  assert.deepEqual(harness.titleRequests[0].projects, [])
  assert.deepEqual(calls("workspaceChats:assignProject"), [
    { chatId: CHAT, projectId: "project-2", isAutoFiled: true },
  ])

  // Two say that the chat isn't about one of them.
  await start({ projectIds: ["project-1", "project-2"] })
  assert.deepEqual(harness.titleRequests[0].projects, [])
  assert.deepEqual(calls("workspaceChats:assignProject"), [])

  await start({ projectId: "project-2" })
  assert.deepEqual(harness.titleRequests[0].projects, [])
  assert.deepEqual(calls("workspaceChats:assignProject"), [])

  // The project the learner chose to work in files the chat, whatever the message mentions.
  await start({ projectIds: ["project-1"], workingProjectId: "project-2" })
  assert.deepEqual(harness.titleRequests[0].projects, [])
  assert.deepEqual(calls("workspaceChats:assignProject"), [])
})

test("resumes the saved session, and replays the transcript when the session is gone", async () => {
  harness.handlers["workspaceChats:startTurn"] = () =>
    startedTurn({
      providerSessionId: "thread-old",
      replayContext: {
        messages: [
          { role: "user", content: "Define latency.", status: "completed" },
          { role: "assistant", content: "Time to first byte.", status: "completed" },
        ],
        projectIds: [],
        attachments: [],
      },
    })
  harness.attempts = [
    failsBeforeStart(new CardChatError("transport", "Thread not found")),
    replies("Fresh answer.", { threadId: "thread-new" }),
  ]

  const { events } = await post(message())

  assert.equal(events.at(-1)?.type, "complete")
  assert.equal(harness.requests.length, 2)
  assert.equal(harness.requests[0].threadId, "thread-old")
  assert.doesNotMatch(harness.requests[0].prompt, /Define latency/)
  assert.equal(harness.requests[1].threadId, undefined)
  assert.match(harness.requests[1].prompt, /Define latency\./)
  assert.match(harness.requests[1].prompt, /Time to first byte\./)
  assert.equal(calls("workspaceChats:complete")[0].providerSessionId, "thread-new")
})

test("a branch copies its source session, and replays quietly when the copy fails", async () => {
  harness.handlers["workspaceChats:startTurn"] = () =>
    startedTurn({
      fork: { sessionId: "thread-source", throughTurnId: "turn-9" },
      shouldReplayContext: true,
      replayContext: {
        messages: [{ role: "user", content: "Earlier question.", status: "completed" }],
        projectIds: [],
        attachments: [],
      },
    })
  harness.attempts = [
    failsBeforeStart(new Error("Turn id is from an older runtime")),
    replies("Answer."),
  ]

  const { events } = await post(message())

  assert.deepEqual(harness.requests[0].fork, {
    threadId: "thread-source",
    throughTurnId: "turn-9",
  })
  assert.doesNotMatch(harness.requests[0].prompt, /Earlier question/)
  assert.equal(harness.requests[1].fork, undefined)
  assert.match(harness.requests[1].prompt, /Earlier question\./)
  assert.equal(events.at(-1)?.type, "complete")
  assert.deepEqual(calls("workspaceChats:fail"), [])
})

test("a reply that runs out of room is compacted and finished once", async () => {
  harness.attempts = [
    async (_request, options) => {
      emit(options, { type: "turn-started", threadId: "thread-1", turnId: "turn-1" })
      emit(options, { type: "text-delta", delta: "Part one, " })
      throw new CardChatError("context-window", "The conversation is too long.")
    },
    async (_request, options) => {
      emit(options, { type: "turn-started", threadId: "thread-1", turnId: "turn-2" })
      emit(options, { type: "compacted", origin: "requested", beforeTokens: 9000 })
      emit(options, { type: "text-delta", delta: "part two." })
      return { threadId: "thread-1", turnId: "turn-2", text: "part two." }
    },
  ]

  const { events } = await post(message())

  const [, continuation] = harness.requests
  assert.equal(continuation.threadId, "thread-1")
  assert.equal(continuation.compactFirst, true)
  assert.equal(continuation.attachments, undefined)
  assert.match(continuation.prompt, /^What is a cache\?/)
  assert.match(continuation.prompt, /PARTIAL REPLY END BEGIN\nPart one,\nPARTIAL REPLY END END/)
  assert.equal(continuation.compactedPrompt, continuation.prompt)
  assert.equal(calls("workspaceChats:complete")[0].reply, "Part one, part two.")
  // Compactions are recorded only for Teach sessions.
  assert.deepEqual(calls("workspaceChats:recordCompaction"), [])
  assert.equal(events.at(-1)?.type, "complete")
})

test("a reply held up by a compaction says so; a quick one or a lesson's doesn't", async () => {
  /** A reply that waits `ms` for a compaction before it is written. */
  const waits = (ms: number): ProviderScript => async (request, options) => {
    emit(options, { type: "compacting" })
    emit(options, { type: "compacting" })
    await new Promise((resolve) => setTimeout(resolve, ms))
    return replies("Here.", { before: [{ type: "compacted", origin: "runtime" }] })(request, options)
  }
  /** The steps one message's reply showed. */
  const steps = async () =>
    (await post(message())).events
      .filter(({ type }) => type === "activity")
      .map(({ event }) => event as { title: string; status: string })
      .map(({ title, status }) => `${title}: ${status}`)
  harness.attempts = [waits(2_100), waits(10), waits(2_100)]
  assert.deepEqual(await steps(), ["Compacting the chat: running", "Compacted the chat: completed"])
  assert.deepEqual(await steps(), [])
  harness.handlers["units:teachContext"] = () => teachContext()
  assert.deepEqual(await steps(), [])
})

test("a chat is compacted after a finished reply, but not a lesson, a call or a failure", async () => {
  harness.attempts = [replies("Here.")]
  await post(message())
  assert.deepEqual(harness.compactedAfterReply, [CHAT])
  await post(message({ spoken: true }))
  harness.handlers["units:teachContext"] = () => teachContext()
  await post(message({ message: "Next section" }))
  harness.handlers["units:teachContext"] = () => null
  harness.attempts = [failsBeforeStart(new CardChatError("usage-limit", "Limit."))]
  await post(message())
  assert.deepEqual(harness.compactedAfterReply, [CHAT])
})

test("an update waits for a chat or lesson that is compacting after its reply", async () => {
  const { activeChatRunCount } = await import("../lib/server/chat-run-registry.ts")
  harness.attempts = [replies("Here.")]
  for (const teach of [null, teachContext()]) {
    harness.handlers["units:teachContext"] = () => teach
    let finish = () => {}
    harness.compacting = new Promise((resolve) => (finish = resolve))
    await post(message())
    assert.equal(activeChatRunCount(), 1)
    finish()
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(activeChatRunCount(), 0)
  }
})

test("passages a chat's thread holds aren't sent again until it's compacted, fails or starts over", async () => {
  const passage = {
    id: "p_1",
    filename: "notes.pdf",
    label: "Page 8",
    text: `Caches ${"keep hot data close ".repeat(10)}to the end.`,
    startOffset: 0,
    endOffset: 100,
  }
  harness.handlers["chatCitations:prepare"] = () => [passage]
  let threadId = "holds-1"
  harness.handlers["workspaceChats:startTurn"] = () => startedTurn({ providerSessionId: threadId })
  /** Sends a message and says whether the passage went with it in full. */
  const sentInFull = async (attempt = replies("Here.", { threadId })): Promise<boolean> => {
    harness.attempts = [attempt]
    harness.requests.length = 0
    await post(message())
    const { prompt } = harness.requests.at(-1)!
    assert.match(prompt, /"citation:p_1"/)
    return prompt.includes("to the end.")
  }
  assert.equal(await sentInFull(), true)
  assert.equal(await sentInFull(), false)
  assert.equal(await sentInFull(), false)

  // A reply that fails leaves it unclear what the thread holds.
  const fails = failsBeforeStart(new CardChatError("usage-limit", "Limit."))
  assert.equal(await sentInFull(fails), false)
  assert.equal(await sentInFull(), true)

  // The runtime compacted during the reply, or Blitz did after it.
  assert.equal(
    await sentInFull(
      replies("Here.", { threadId, before: [{ type: "compacted", origin: "runtime" }] })
    ),
    false
  )
  assert.equal(await sentInFull(), true)
  harness.compactsThread = threadId
  assert.equal(await sentInFull(), false)
  assert.equal(await sentInFull(), true)
  // A branch shares its source's folder, so the thread compacted can be the other's.
  harness.compactsThread = "branch-1"
  assert.equal(await sentInFull(), true)
  assert.equal(await sentInFull(), false)
  harness.compactsThread = undefined

  // A thread that can't be resumed is replayed into a new one, which holds nothing yet.
  harness.attempts = [
    failsBeforeStart(new CardChatError("transport", "Gone.")),
    replies("Here.", { threadId: "holds-2" }),
  ]
  harness.requests.length = 0
  await post(message())
  assert.deepEqual(
    harness.requests.map(({ prompt }) => prompt.includes("to the end.")),
    [false, true]
  )
  threadId = "holds-2"
  assert.equal(await sentInFull(), false)
})

test("a Codex thread that began with other rules is told the current ones, and the chat records them", async () => {
  let rulesChanged = true
  let session: Record<string, unknown> = { providerSessionId: "thread-1" }
  harness.handlers["chatAgents:configure"] = ({ rulesVersion }) => {
    assert.match(String(rulesVersion), /^[0-9a-f]{16}$/)
    return { resetContext: false, rulesChanged, allowedCommands: [] }
  }
  harness.handlers["workspaceChats:startTurn"] = () => startedTurn(session)
  harness.attempts = [replies("Here.")]
  /** Sends a message and returns the prompt that reached the provider. */
  const sent = async (overrides: Record<string, unknown> = {}): Promise<string> => {
    harness.requests.length = 0
    await post(message(overrides))
    return harness.requests.at(-1)!.prompt
  }
  const typed = await sent()
  assert.ok(typed.endsWith(workspaceChatInstructions(false)))
  // Another provider's copy of the conversation leaves the rules out.
  assert.equal(workspaceChatPromptParts(typed)?.message, "What is a cache?")
  assert.ok((await sent({ spoken: true })).includes(workspaceChatInstructions(true)))
  const [first, second] = calls("workspaceChats:complete").map(({ rulesVersion }) => rulesVersion)
  assert.ok(first && second && first !== second)

  // A new thread is given them as its instructions, and the other providers give them again.
  session = {}
  assert.doesNotMatch(await sent(), /rules for this chat from now on/)
  session = { providerSessionId: "thread-1", providerId: "claude-code" }
  assert.doesNotMatch(await sent(), /rules for this chat from now on/)
  rulesChanged = false
  session = { providerSessionId: "thread-1" }
  assert.doesNotMatch(await sent(), /rules for this chat from now on/)
  // An edited message copies the thread up to it, which may be before they were restated.
  session = { fork: { sessionId: "thread-1", throughTurnId: "turn-1" } }
  assert.match(await sent(), /rules for this chat from now on/)
})

test("a typed chat is told once which files it can open, and what it cites from them is added", async () => {
  const text = "Caches keep hot data close."
  const key = citationKey("source-1", text)
  const file = { sourceId: "source-1", filename: "week3.pdf", group: { order: 0, title: "Week 3" }, relativeKey: null, key }
  harness.handlers["chatContext:getProjects"] = () => [{ id: "project-1", title: "Computer Architecture" }]
  harness.handlers["courseFiles:list"] = () => ({ title: "Computer Architecture", files: [file], cursor: null })
  harness.handlers["courseFiles:text"] = () => ({ key, text, sections: [], cursor: null })
  harness.handlers["exam:satPapers"] = () => []
  harness.handlers["chatCitations:addCited"] = ({ cited }) => (cited as { id: string }[]).map(({ id }) => id)
  const threadId = "opens-files-1"
  /** Sends one message about the module and returns its prompt. */
  const ask = async (reply: string, overrides: Record<string, unknown> = {}): Promise<string> => {
    harness.attempts = [replies(reply, { threadId })]
    harness.requests.length = 0
    await post(message({ projectIds: ["project-1"], ...overrides }))
    return harness.requests[0].prompt
  }
  const first = await ask(`Close by [Page 1](citation:${key}_0).`)
  assert.match(first, /COURSE FILES BEGIN[\s\S]*week3\.pdf[\s\S]*COURSE FILES END/)
  assert.equal(calls("chatCitations:prepare")[0].brief, true)
  const [added] = calls("chatCitations:addCited")
  assert.deepEqual(added.cited, [{ id: `${key}_0`, sourceId: "source-1" }])
  // It's there before any text that cites it is saved.
  const names = harness.calls.map(({ name }) => name)
  assert.ok(names.indexOf("chatCitations:addCited") < names.indexOf("workspaceChats:complete"))

  harness.handlers["workspaceChats:startTurn"] = () => startedTurn({ providerSessionId: threadId })
  const next = await ask("Yes.")
  assert.doesNotMatch(next, /COURSE FILES BEGIN/)
  assert.match(next, /COURSE FILES: as listed earlier/)

  // Nobody can wait for files to be opened in a call.
  harness.calls.length = 0
  assert.doesNotMatch(await ask("Yes.", { spoken: true }), /COURSE FILES/)
  assert.equal(calls("chatCitations:prepare")[0].brief, undefined)
})

test("a lesson's passages aren't sent beside material its session already holds", async () => {
  const long = "Write-back delays the write until eviction. ".repeat(4)
  const passages = [
    { id: "unit_1", filename: "week3.pdf", label: "Page 1", text: `${long}Unit end.` },
    { id: "book_1", filename: "book.pdf", label: "Page 40", text: `${long}Book end.` },
    { id: "late_1", filename: "late.pdf", label: "Page 2", text: `${long}Late end.` },
  ].map((passage) => ({ ...passage, startOffset: 0, endOffset: 100 }))
  harness.handlers["chatCitations:prepare"] = () => passages
  harness.handlers["units:teachContext"] = () =>
    teachContext({
      sources: [
        { id: "source-1", filename: "week3.pdf", text: `Intro. ${passages[0].text} More.`, truncated: false },
      ],
      referenceExcerpts: [{ filename: "book.pdf", text: passages[1].text }],
    })
  let turn: Record<string, unknown> = { shouldReplayContext: true }
  harness.handlers["workspaceChats:startTurn"] = () => startedTurn(turn)
  const threadId = "lesson-1"
  /** Sends a lesson message and counts how often each passage's whole text went with it. */
  const sent = async (attempt = replies("Taught.", { threadId })): Promise<number[]> => {
    harness.attempts = [attempt]
    harness.requests.length = 0
    await post(message({ message: "Next section" }))
    const { prompt } = harness.requests.at(-1)!
    for (const { id } of passages) assert.ok(prompt.includes(`"citation:${id}"`))
    return ["Unit end.", "Book end.", "Late end."].map((end) => prompt.split(end).length - 1)
  }
  // The opening prompt gives the material once. Only a passage found nowhere else comes in full.
  assert.deepEqual(await sent(), [1, 1, 1])
  // Reference excerpts come with every message.
  turn = { providerSessionId: threadId }
  assert.deepEqual(await sent(), [0, 1, 0])

  // After a failure, nothing says what the session holds.
  await sent(failsBeforeStart(new CardChatError("usage-limit", "Limit.")))
  assert.deepEqual(await sent(), [1, 1, 1])
  assert.deepEqual(await sent(), [0, 1, 0])

  // A redo takes back what its turn was sent.
  turn = {
    providerSessionId: threadId,
    redo: { beforeTurnId: "turn-1", replacedMessageIds: [], originalMessage: "Next section", style: "simpler" },
  }
  assert.deepEqual(await sent(), [1, 1, 1])

  // A compaction restates the material, and the session holds it again.
  turn = { providerSessionId: threadId, context: { compactFirst: false, restate: true } }
  assert.deepEqual(await sent(), [1, 1, 1])
  turn = { providerSessionId: threadId }
  assert.deepEqual(await sent(), [0, 1, 0])
})

test("a lesson is offered for compacting after its reply, but not in a call or once it's planned", async () => {
  harness.handlers["units:teachContext"] = () => teachContext()
  harness.attempts = [
    async (request, options) => ({
      ...(await replies("Taught.")(request, options)),
      contextUsage: { usedTokens: 170_000, maxTokens: 200_000, percent: 85 },
    }),
  ]
  const offered = { chatId: CHAT, percent: 85, canCompact: true }
  await post(message({ message: "Next section" }))
  await post(message({ message: "Next section", spoken: true }))
  // The lesson sends its first `Next section` itself, straight after its plan.
  await post(message({ message: TEACH_QUICK_REPLIES.precheckDone }))
  harness.handlers["workspaceChats:startTurn"] = () =>
    startedTurn({ providerSessionId: "thread-1", context: { compactFirst: false, restate: true } })
  await post(message({ message: "Next section" }))
  assert.deepEqual(harness.lessonsOffered, [
    { ...offered, restatedLastTurn: false },
    { ...offered, restatedLastTurn: true },
  ])
})

test("a failed reply is saved on the chat with its reason, after its notices", async () => {
  harness.attempts = [
    async (_request, options) => {
      emit(options, { type: "turn-started", threadId: "thread-1", turnId: "turn-1" })
      emit(options, {
        type: "notice",
        notice: { kind: "permission-denied", message: "Writing files is off." },
      })
      throw new CardChatError("usage-limit", "You've hit your usage limit.", new Error("429 from runtime"))
    },
  ]

  const { events } = await post(message())

  assert.deepEqual(types(events), ["started", "notice", "error"])
  assert.equal(events.at(-1)?.message, "You've hit your usage limit. Your chat context is saved.")
  assert.deepEqual(calls("workspaceChats:addNotice"), [
    {
      chatId: CHAT,
      messageId: REPLY,
      notice: { kind: "permission-denied", message: "Writing files is off." },
    },
  ])
  assert.deepEqual(calls("workspaceChats:fail"), [
    {
      chatId: CHAT,
      messageId: REPLY,
      error: "You've hit your usage limit. Your chat context is saved.",
      reason: "usage-limit",
      detail: "You've hit your usage limit.: 429 from runtime",
    },
  ])
  assert.deepEqual(calls("workspaceChats:complete"), [])
})

test("a failure before the turn starts is streamed but saves nothing", async () => {
  harness.handlers["workspaceChats:startTurn"] = () => {
    throw new Error("Chat is busy")
  }

  const { status, events } = await post(message())

  assert.equal(status, 200)
  assert.deepEqual(events, [
    { type: "error", message: "Blitz could not finish that reply. Try again." },
  ])
  assert.deepEqual(calls("workspaceChats:fail"), [])
  assert.deepEqual(harness.requests, [])
})

test("a send tied to a reply another tab moved past says so plainly", async () => {
  harness.handlers["workspaceChats:startTurn"] = () => {
    throw new Error("[CONVEX M(workspaceChats:startTurn)] Uncaught Error: This lesson has already moved on.")
  }

  const { events } = await post(message({ message: "Next section", after: "reply-3" }))

  assert.equal(calls("workspaceChats:startTurn")[0].after, "reply-3")
  assert.deepEqual(events, [{ type: "error", message: "This lesson has already moved on." }])
  assert.deepEqual(harness.requests, [])
})

test("a level the chat's provider lacks runs as Ask first, and the chat keeps it", async () => {
  harness.handlers["workspaceChats:startTurn"] = () => startedTurn({ providerId: "opencode" })
  harness.attempts = [replies("Done.")]

  const { events } = await post(
    message({ access: "auto", savedAccess: "edits", workingProjectId: "project-1" })
  )

  assert.equal(events.at(-1)?.type, "complete")
  assert.equal(harness.requests[0].access, "ask")
  assert.equal(harness.agentSessions[0].access, "ask")
  // A new chat is made with its level; a saved one takes it if it hasn't been changed since.
  assert.equal(calls("workspaceChats:startTurn")[0].access, "auto")
  assert.equal(calls("chatAgents:configure")[0].access, "auto")
  assert.equal(calls("chatAgents:configure")[0].savedAccess, "edits")
})

test("accepting edits on Codex works in the project's folder with a workspace sandbox", async () => {
  harness.attempts = [replies("Done.")]

  await post(message({ access: "edits", workingProjectId: "project-1" }))

  const [request] = harness.requests
  assert.equal(request.access, "edits")
  assert.equal(request.sandbox, "workspace-write")
  assert.equal(request.workspaceDirectory, join(directory, "projects", "project-1"))
  assert.deepEqual(calls("chatAgents:configure")[0], {
    chatId: CHAT,
    access: "edits",
    additionalInstructions: "",
    workingProjectId: "project-1",
    rulesVersion: TYPED_RULES,
  })
  assert.equal(calls("projectAgents:syncArtifacts")[0].projectId, "project-1")
})

test("a spoken turn moves to the provider's fast model and asks for speakable replies", async () => {
  harness.handlers["workspaceChats:startTurn"] = () =>
    startedTurn({ providerId: "claude-code" })
  harness.attempts = [replies("Short answer.")]

  await post(message({ spoken: true, voiceNote: "The learner is walking." }))

  const [request] = harness.requests
  assert.equal(request.model, "haiku")
  assert.equal(request.effort, undefined)
  assert.match(request.prompt, /This is a spoken conversation\./)
  assert.match(request.prompt, /no Markdown, tables, code, links, or fenced blocks/)
  assert.doesNotMatch(request.prompt, /interactive block/)
  assert.match(request.prompt, /The learner is walking\.$/)
})

test("a spoken Codex turn moves to the newest fast model, unless the chat is on one already", async () => {
  harness.codexModels = ["gpt-6-terra", "gpt-6-luna", "gpt-5.6-luna"].map((id) => ({
    id,
    reasoningEfforts: ["low", "medium"],
  }))
  for (const [saved, model, effort] of [
    ["gpt-6-terra", "gpt-6-luna", "low"],
    ["gpt-5.6-luna", "gpt-5.6-luna", "medium"],
  ]) {
    const selection = { providerId: "codex", providerModel: saved, providerEffort: "medium" }
    harness.handlers["workspaceChats:replySelection"] = () => selection
    harness.handlers["workspaceChats:startTurn"] = () => startedTurn(selection)
    harness.attempts = [replies("Short answer.")]
    await post(message({ spoken: true }))
    const request = harness.requests.at(-1)!
    assert.deepEqual([request.model, request.effort], [model, effort])
  }
})

test("an uploaded image is shown to the provider natively and copied into the chat folder", async () => {
  const token = "t".repeat(40)
  const png = new Uint8Array(PNG)
  const stored = join(directory, "stored-diagram.png")
  await writeFile(stored, png)
  harness.handlers["chatCitations:getDocument"] = (args) =>
    args.documentId === "doc-1" && args.ownerToken === token
      ? {
          _id: "doc-1",
          filename: "diagram.png",
          mimeType: "image/png",
          sizeBytes: png.byteLength,
          ownerToken: token,
          relativeKey: "uploads/diagram.png",
          text: "Diagram of a cache hierarchy",
        }
      : null
  const { chatStorageId } = await import("../lib/server/source-files.ts")
  harness.files.set(`${chatStorageId(token)}/uploads/diagram.png`, png)
  harness.filePaths.set(`${chatStorageId(token)}/uploads/diagram.png`, stored)
  harness.attempts = [replies("It shows L1 and L2.")]

  const { events } = await post(
    message({
      attachments: [
        { kind: "file", label: "upload", documentId: "doc-1", ownerToken: token },
      ],
    })
  )

  assert.equal(events.at(-1)?.type, "complete")
  const [request] = harness.requests
  assert.deepEqual(request.attachments, [
    {
      type: "image",
      mimeType: "image/png",
      data: Buffer.from(png).toString("base64"),
      name: "diagram.png",
    },
  ])
  assert.match(request.prompt, /Diagram of a cache hierarchy/)
  assert.doesNotMatch(request.prompt, /smaller copies/)
  const [saved] = calls("workspaceChats:startTurn")[0].attachments as Record<string, unknown>[]
  assert.equal(saved.label, "diagram.png")
  assert.equal(saved.mimeType, "image/png")
  await access(join(directory, "chats", CHAT, "attachments", "doc-1-diagram.png"))
})

test("an image that can't be shown is named to the learner and the model", async () => {
  const token = "t".repeat(40)
  const { chatStorageId } = await import("../lib/server/source-files.ts")
  const stored = join(directory, "unseen.png")
  await writeFile(stored, "not an image")
  harness.handlers["chatCitations:getDocument"] = (args) => ({
    _id: args.documentId,
    filename: `${args.documentId}.png`,
    mimeType: "image/png",
    // The last is larger than Blitz reads.
    sizeBytes: args.documentId === "huge" ? 60_000_000 : PNG.length,
    ownerToken: token,
    relativeKey: `uploads/${args.documentId}.png`,
    text: "",
  })
  for (const [id, bytes] of [["good", PNG], ["damaged", [1, 2, 3, 4]], ["huge", PNG]] as const) {
    harness.files.set(`${chatStorageId(token)}/uploads/${id}.png`, new Uint8Array(bytes))
    harness.filePaths.set(`${chatStorageId(token)}/uploads/${id}.png`, stored)
  }
  harness.attempts = [replies("I can see one of them.")]

  const { events } = await post(
    message({
      attachments: ["good", "damaged", "huge"].map((documentId) => ({
        kind: "file",
        label: "upload",
        documentId,
        ownerToken: token,
      })),
    })
  )

  assert.equal(events.at(-1)?.type, "complete")
  const [request] = harness.requests
  assert.deepEqual(request.attachments?.map(({ name }) => name), ["good.png"])
  assert.match(request.prompt, /could not be shown to you \(.*\): "huge\.png", "damaged\.png"\./)
  const notice = { kind: "unseen-images", message: "huge.png, damaged.png" }
  assert.deepEqual(events.filter(({ type }) => type === "notice"), [{ type: "notice", notice }])
  assert.deepEqual(calls("workspaceChats:addNotice"), [
    { chatId: CHAT, messageId: REPLY, notice },
  ])
})

test("images are read once the message is saved, so a slow or failed one never loses it", async () => {
  const token = "t".repeat(40)
  const { chatStorageId } = await import("../lib/server/source-files.ts")
  const stored = join(directory, "unreadable.png")
  await writeFile(stored, PNG)
  // The file can be copied for the agent, but its image data can't be loaded.
  harness.filePaths.set(`${chatStorageId(token)}/uploads/lost.png`, stored)
  harness.handlers["chatCitations:getDocument"] = () => ({
    _id: "lost",
    filename: "lost.png",
    mimeType: "image/png",
    sizeBytes: PNG.length,
    ownerToken: token,
    relativeKey: "uploads/lost.png",
    text: "",
  })

  const { events } = await post(
    message({
      attachments: [{ kind: "file", label: "upload", documentId: "lost", ownerToken: token }],
    })
  )

  assert.deepEqual(events.map(({ type }) => type), ["started", "error"])
  assert.equal(calls("workspaceChats:startTurn").length, 1)
  assert.equal(calls("workspaceChats:fail").length, 1)
  assert.equal(harness.requests.length, 0)
})

test("pausing while images are read is saved as stopped, not as a failure", async () => {
  const token = "t".repeat(40)
  const { chatStorageId } = await import("../lib/server/source-files.ts")
  const { pauseAndAwaitChatRun } = await import("../lib/server/chat-run-registry.ts")
  const stored = join(directory, "paused.png")
  await writeFile(stored, PNG)
  harness.files.set(`${chatStorageId(token)}/uploads/paused.png`, PNG)
  harness.filePaths.set(`${chatStorageId(token)}/uploads/paused.png`, stored)
  harness.handlers["chatCitations:getDocument"] = () => {
    // Looked up again once the reply is saved, to copy the file for the agent.
    if (calls("workspaceChats:startTurn").length) void pauseAndAwaitChatRun(CHAT, REPLY, 0)
    return {
      _id: "paused",
      filename: "paused.png",
      mimeType: "image/png",
      sizeBytes: PNG.length,
      ownerToken: token,
      relativeKey: "uploads/paused.png",
      text: "",
    }
  }

  await post(
    message({
      attachments: [{ kind: "file", label: "upload", documentId: "paused", ownerToken: token }],
    })
  )

  assert.deepEqual(calls("workspaceChats:fail").map(({ reason }) => reason), ["aborted"])
  assert.equal(harness.requests.length, 0)
})

test("a file the chat does not own stops the turn before it starts", async () => {
  harness.handlers["chatCitations:getDocument"] = () => null

  const { events } = await post(
    message({ attachments: [{ kind: "file", label: "secret.pdf", documentId: "doc-2" }] })
  )

  assert.deepEqual(events, [
    { type: "error", message: "Blitz could not finish that reply. Try again." },
  ])
  assert.deepEqual(calls("workspaceChats:startTurn"), [])
})

test("a saved chat's files are checked against its project without reading the transcript", async () => {
  harness.handlers["workspaceChats:replySelection"] = () => ({
    projectId: "project-1",
    providerId: null,
    providerModel: null,
    providerEffort: null,
  })
  harness.handlers["chatCitations:getDocument"] = (args) =>
    args.documentId === "doc-3" && args.projectId === "project-1"
      ? { _id: "doc-3", filename: "notes.txt", mimeType: "text/plain", text: "Cache notes" }
      : null
  harness.attempts = [replies("Noted.")]

  const { events } = await post(
    message({ attachments: [{ kind: "file", label: "notes.txt", documentId: "doc-3" }] })
  )

  assert.equal(events.at(-1)?.type, "complete")
  assert.equal(calls("workspaceChats:get").length, 0)
  assert.match(harness.requests[0].prompt, /Cache notes/)
})

test("a provider handoff made while context loads is the one the turn starts with", async () => {
  let handedOff = false
  harness.handlers["workspaceChats:replySelection"] = () => ({
    projectId: null,
    providerId: handedOff ? "claude-code" : "codex",
    providerModel: null,
    providerEffort: null,
  })
  // Another tab hands the chat off while this turn reads its settings.
  harness.handlers["settings:get"] = () => {
    handedOff = true
    return null
  }
  harness.attempts = [replies("Done.")]

  await post(message())

  assert.equal(calls("workspaceChats:startTurn")[0].providerId, "claude-code")
})

test("only a chat started for a lab runs on the model picked for labs", async () => {
  harness.handlers["settings:get"] = () => ({
    ...DEFAULT_AI_MODEL_SETTINGS,
    replyProvider: "codex",
    replyModel: "gpt-6",
    replyEffort: "medium",
    labProvider: "claude-code",
    labModel: "claude-opus-5-6",
    labEffort: "high",
  })
  harness.attempts = [replies("Done."), replies("Done.")]

  await post(message({ lab: true }))
  await post(message())

  const [lab, chat] = calls("workspaceChats:startTurn")
  assert.deepEqual(
    [lab.providerId, lab.providerModel, lab.providerEffort],
    ["claude-code", "claude-opus-5-6", "high"]
  )
  assert.deepEqual([chat.providerId, chat.providerModel, chat.providerEffort], ["codex", "gpt-6", "medium"])
})

test("a failed Codex catalogue probe leaves Auto for turn preflight to resolve", async () => {
  harness.handlers["workspaceChats:replySelection"] = () => ({
    providerId: "codex",
    providerModel: "auto",
    providerEffort: "medium",
  })
  harness.codexCatalogError = new Error("Catalogue timed out")
  const reply = replies("A clear answer.")
  harness.attempts = [
    async (request, options) => {
      assert.equal(request.model, "auto")
      assert.equal(options.codexModelCatalog, undefined)
      return reply(request, options)
    },
  ]

  const { events } = await post(message())

  assert.equal(events.at(-1)?.type, "complete")
})

test("a Teach turn runs read-only on the unit, then records the outline it set", async () => {
  harness.handlers["units:teachContext"] = () => teachContext()
  harness.handlers["workspaceChats:startTurn"] = () =>
    startedTurn({ shouldReplayContext: true })
  const reply = [
    "Here is the plan.",
    "```outline",
    JSON.stringify({ title: "Caches", sections: [{ id: "s1", title: "Why caches" }] }),
    "```",
  ].join("\n")
  harness.attempts = [
    async (_request, options) => {
      emit(options, { type: "turn-started", threadId: "thread-1", turnId: "turn-1" })
      emit(options, { type: "text-delta", delta: reply })
      return {
        threadId: "thread-1",
        turnId: "turn-1",
        text: reply,
        contextUsage: { usedTokens: 1000, windowTokens: 200000 },
      } as never
    },
  ]

  const { events } = await post(message({ message: "Start", access: "full" }))

  assert.equal(events.at(-1)?.type, "complete")
  const [request] = harness.requests
  assert.equal(request.sandbox, "read-only")
  assert.equal(request.approvalPolicy, "never")
  assert.equal(request.readContextUsage, true)
  assert.equal(request.workspaceDirectory, join(directory, "projects", "project-1"))
  assert.match(request.prompt, /UNIT MATERIAL BEGIN\n[\s\S]*week3\.pdf[\s\S]*Caches keep hot data close\.[\s\S]*UNIT MATERIAL END/)
  // Agent settings from ordinary chats never reach Teach.
  assert.equal(request.access, undefined)
  assert.equal(harness.agentSessions[0].access, "none")
  assert.equal(calls("chatAgents:configure")[0].access, "ask")
  // Teach cites the passages its context chose, not a project search.
  assert.deepEqual(calls("chatCitations:projectPassages"), [])
  assert.deepEqual(calls("chatCitations:prepare")[0].chunkIds, ["chunk-1"])

  const [context] = calls("workspaceChats:finishTurnContext")
  assert.equal(context.restated, true)
  assert.equal(context.updateDelivered, false)
  assert.deepEqual(
    { ...(context.usage as Record<string, unknown>), updatedAt: 0 },
    { usedTokens: 1000, windowTokens: 200000, updatedAt: 0 }
  )
  assert.deepEqual(calls("units:recordTeachProgress"), [
    {
      chatId: CHAT,
      messageId: "reply-1",
      outline: { title: "Caches", sections: [{ id: "s1", title: "Why caches" }] },
      unitTitle: "Week 3: Caches",
      coveredSourceIds: ["source-1"],
    },
  ])
  assert.deepEqual(harness.questionBanks, ["unit-1"])
})

test("Teach progress is saved before the reply completes, and only a planning reply sets the plan", async () => {
  const outline = {
    title: "Caches",
    sections: [
      { id: "s1", title: "Why caches" },
      { id: "s2", title: "Write policies" },
    ],
  }
  harness.handlers["units:teachContext"] = () => teachContext({ outline, sectionIndex: 0 })
  harness.handlers["teach:precheckResults"] = () => []
  harness.handlers["workspaceChats:startTurn"] = () => startedTurn({ providerSessionId: "thread-1" })
  const plan = '```plan\n{"s1":"skim","s2":"teach"}\n```'
  harness.attempts = [replies(plan), replies(`${plan}\n\`\`\`section\ns2\n\`\`\`\nWrite-back.`)]

  await post(message({ message: "Plan my lesson" }))
  await post(message({ message: "Next section" }))

  const names = harness.calls.map((call) => call.name)
  assert.ok(names.indexOf("units:recordTeachProgress") < names.indexOf("workspaceChats:complete"))
  const [planning, next] = calls("units:recordTeachProgress")
  assert.deepEqual(planning.plan, [
    { id: "s1", mode: "skim" },
    { id: "s2", mode: "teach" },
  ])
  // A plan block repeated in a teaching reply is ignored.
  assert.equal(next.plan, undefined)
  assert.equal(next.sectionId, "s2")
})

test("a Teach reply whose progress can't be saved fails instead of completing", async () => {
  harness.handlers["units:teachContext"] = () => teachContext()
  harness.handlers["units:recordTeachProgress"] = () => {
    throw new Error("Convex unreachable")
  }
  harness.attempts = [replies("```section\ns1\n```\nCaches.")]

  await post(message({ message: "Next section" }))

  assert.deepEqual(calls("workspaceChats:complete"), [])
  assert.equal(calls("workspaceChats:fail").length, 1)
})

test("a resumed Teach reply cites for the section it had opened", async () => {
  harness.handlers["units:teachContext"] = () => teachContext()
  harness.handlers["workspaceChats:startTurn"] = () =>
    startedTurn({ providerSessionId: "thread-1", replyPrefix: "```section\ns2\n```\nWrite-back keeps" })
  harness.attempts = [replies(" dirty lines.")]

  await post(message({ message: "Continue", continuationOf: "reply-0" }))

  assert.equal(calls("units:teachContext")[0].resumedSectionId, "s2")
})

test("a long Teach session compacts first and restates the unit afterwards", async () => {
  harness.handlers["units:teachContext"] = () => teachContext()
  harness.handlers["workspaceChats:startTurn"] = () =>
    startedTurn({
      providerSessionId: "thread-1",
      context: { compactFirst: true, restate: false },
    })
  harness.attempts = [
    replies("Next section.", {
      before: [{ type: "compacted", origin: "requested", beforeTokens: 150000 }],
    }),
  ]

  await post(message({ message: "Next section" }))

  const [request] = harness.requests
  assert.equal(request.threadId, "thread-1")
  assert.equal(request.compactFirst, true)
  assert.doesNotMatch(request.prompt, /UNIT MATERIAL BEGIN/)
  assert.match(request.compactedPrompt ?? "", /This session was just compacted/)
  assert.match(request.compactedPrompt ?? "", /UNIT MATERIAL BEGIN/)
  assert.deepEqual(calls("workspaceChats:recordCompaction"), [
    { chatId: CHAT, messageId: REPLY, origin: "auto", beforeTokens: 150000 },
  ])
  assert.equal(calls("workspaceChats:finishTurnContext")[0].restated, true)
})

test("a Teach redo rewinds the replaced turn and drops its reply", async () => {
  harness.handlers["units:teachContext"] = () => teachContext()
  harness.handlers["workspaceChats:startTurn"] = () =>
    startedTurn({
      providerSessionId: "thread-1",
      redo: {
        beforeTurnId: "turn-4",
        replacedMessageIds: ["question-4", "reply-4"],
        originalMessage: "Explain write-back",
        style: "simpler",
      },
    })
  harness.attempts = [
    replies("Simpler version.", { before: [{ type: "rewound", droppedTurns: 1 }] }),
  ]

  await post(
    message({ message: undefined, redo: { messageId: "reply-4", style: "simpler" } })
  )

  const [request] = harness.requests
  assert.equal(request.rewindBeforeTurnId, "turn-4")
  assert.match(request.prompt, /Explain write-back/)
  assert.equal(calls("workspaceChats:startTurn")[0].redoOf, "reply-4")
  assert.deepEqual(calls("workspaceChats:dropReplacedMessages"), [
    { chatId: CHAT, activeMessageId: REPLY, messageIds: ["question-4", "reply-4"] },
  ])
  assert.equal(calls("workspaceChats:complete")[0].reply, "Simpler version.")
})

/** Starts a rewound redo of the reply that taught s2, as the server would. */
const rewoundRedoOfS2 = () =>
  startedTurn({
    providerSessionId: "thread-1",
    redo: {
      beforeTurnId: "turn-4",
      replacedMessageIds: ["question-4", "reply-4"],
      originalMessage: "Next section",
      replacesMessageId: "reply-4",
      sectionId: "s2",
      style: "simpler",
    },
  })

test("a rewound section redo that teaches another section keeps the old reply", async () => {
  harness.handlers["units:teachContext"] = () => teachContext()
  harness.handlers["workspaceChats:startTurn"] = rewoundRedoOfS2
  harness.attempts = [
    replies("```section\ns3\n```\nAssociativity.", { before: [{ type: "rewound", droppedTurns: 1 }] }),
  ]
  await post(message({ message: undefined, redo: { messageId: "reply-4", style: "simpler" } }))
  assert.deepEqual(calls("workspaceChats:dropReplacedMessages"), [])
})

test("a rewound section redo drops the old reply once it names that section", async () => {
  harness.handlers["units:teachContext"] = () => teachContext()
  harness.handlers["workspaceChats:startTurn"] = rewoundRedoOfS2
  harness.attempts = [
    replies("```section\ns2\n```\nWrite policies, simply.", { before: [{ type: "rewound", droppedTurns: 1 }] }),
  ]
  await post(message({ message: undefined, redo: { messageId: "reply-4", style: "simpler" } }))
  assert.deepEqual(calls("workspaceChats:dropReplacedMessages"), [
    { chatId: CHAT, activeMessageId: REPLY, messageIds: ["question-4", "reply-4"] },
  ])
})

test("a rewound section redo doesn't take a section id still streaming for the one it asked for", async () => {
  harness.handlers["units:teachContext"] = () => teachContext()
  harness.handlers["workspaceChats:startTurn"] = rewoundRedoOfS2
  const text = "```section\ns20\n```\nAnother section."
  harness.attempts = [
    async (_request, options) => {
      emit(options, { type: "turn-started", threadId: "thread-1", turnId: "turn-1" })
      emit(options, { type: "rewound", droppedTurns: 1 })
      // `s2` arrives first; the next delta makes it `s20`.
      emit(options, { type: "text-delta", delta: "```section\ns2" })
      emit(options, { type: "text-delta", delta: "0\n```\nAnother section." })
      return { threadId: "thread-1", turnId: "turn-1", text, durationMs: 5 }
    },
  ]
  await post(message({ message: undefined, redo: { messageId: "reply-4", style: "simpler" } }))
  assert.deepEqual(calls("workspaceChats:dropReplacedMessages"), [])
})

test("a Teach redo of Next section asks for the section its reply taught", async () => {
  harness.handlers["units:teachContext"] = () => teachContext()
  harness.handlers["workspaceChats:startTurn"] = () =>
    startedTurn({
      providerSessionId: "thread-1",
      redo: {
        beforeTurnId: "turn-4",
        replacedMessageIds: ["question-4", "reply-4"],
        originalMessage: "Next section",
        tutorMessage: "Teach section 2: Write policies. Begin with a section block for s2 and follow the protocol. Teach it in full.",
        style: "simpler",
      },
    })
  harness.attempts = [replies("Again.", { before: [{ type: "rewound", droppedTurns: 1 }] })]

  await post(message({ message: undefined, redo: { messageId: "reply-4", style: "simpler" } }))

  assert.match(harness.requests[0].prompt, /Teach section 2: Write policies/)
  assert.match(String(calls("units:teachContext")[0].message), /^Teach section 2:/)
})

/** A drill question attached to a chat, as `chatContext:getCard` returns it. */
const CARD = {
  id: "item-1",
  projectId: "project-1",
  title: "Event preconditions",
  body: "The contrapositive swaps the sides and negates both.",
  question: "The rule is equivalent to which statement?",
  options: ["Not B if not A", "B if A"],
  correctAnswer: "Not B if not A",
  sourceLabel: "No source",
}

test("another provider taking over a chat gets the card, passage and request it was about", async () => {
  harness.handlers["chatContext:getCard"] = () => CARD
  harness.handlers["workspaceChats:startTurn"] = () =>
    startedTurn({
      providerId: "claude-code",
      resentMessage: "I answered \"B if A\". Explain why.",
      shouldReplayContext: true,
      providerHandoff: { fromProviderId: "codex", fromSessionId: "thread-old" },
      replayContext: {
        messages: [{ role: "user", content: "Earlier question.", status: "completed" }],
        card: { projectId: "project-1", itemId: "item-1" },
        projectIds: [],
        attachments: [{ kind: "file", label: "Topic: Heaps", text: "Result so far: 2 of 5" }],
      },
    })
  harness.handoffSeed = { provider: "codex", threadId: "thread-old", turns: [] }
  harness.attempts = [replies("Because.")]

  const { events } = await post(message({ message: undefined, continuationOf: REPLY }))

  assert.equal(events.at(-1)?.type, "complete")
  const [request] = harness.requests
  assert.deepEqual(request.seed, harness.handoffSeed)
  assert.match(request.prompt, /Question: The rule is equivalent to which statement\?/)
  assert.match(request.prompt, /Correct answer: Not B if not A/)
  assert.match(request.prompt, /Result so far: 2 of 5/)
  assert.match(request.prompt, /USER MESSAGE BEGIN\nI answered "B if A"/)
  // The seed already holds the dialogue.
  assert.doesNotMatch(request.prompt, /Earlier question\./)
  // A later follow-up is searched as it was sent: without the first message's
  // card, and never by the instruction to continue.
  assert.deepEqual(
    calls("chatCitations:projectPassages").map((call) => call.question),
    ["I answered \"B if A\". Explain why."]
  )
})

test("continuing a chat's first message searches for its card's question again", async () => {
  harness.handlers["chatContext:getCard"] = () => CARD
  harness.handlers["workspaceChats:startTurn"] = () =>
    startedTurn({
      replyPrefix: "Because",
      replayContext: {
        messages: [{ role: "user", content: "Explain why.", status: "completed" }],
        card: { projectId: "project-1", itemId: "item-1" },
        projectIds: [],
        attachments: [],
      },
    })
  harness.attempts = [replies(" it negates both.")]

  await post(message({ message: undefined, continuationOf: REPLY }))

  assert.deepEqual(
    calls("chatCitations:projectPassages").map((call) => call.question),
    ["Explain why.", `${CARD.title} ${CARD.question}`]
  )
})

test("an earlier image the new provider can't take, or Blitz can't read, doesn't stop a handoff", async () => {
  const token = "t".repeat(40)
  const { chatStorageId } = await import("../lib/server/source-files.ts")
  const image = {
    kind: "file",
    label: "diagram.png",
    text: "Diagram of a cache hierarchy",
    documentId: "doc-1",
    mimeType: "image/png",
  }
  harness.handlers["chatCitations:getDocument"] = () => ({
    _id: "doc-1",
    filename: "diagram.png",
    mimeType: "image/png",
    sizeBytes: PNG.length,
    ownerToken: token,
    relativeKey: "uploads/diagram.png",
  })
  harness.handlers["workspaceChats:startTurn"] = () =>
    startedTurn({
      providerId: "claude-code",
      resentMessage: "What does it show?",
      shouldReplayContext: true,
      providerHandoff: { fromProviderId: "codex", fromSessionId: "thread-old" },
      replayContext: { messages: [], projectIds: [], attachments: [image] },
    })
  harness.handoffSeed = { provider: "codex", threadId: "thread-old", turns: [] }
  const { CardChatError } = await import("../lib/server/card-chat.ts")

  // The file can be copied for the agent, but its image data can't be loaded.
  const stored = join(directory, "carried-diagram.png")
  await writeFile(stored, new Uint8Array(PNG))
  harness.filePaths.set(`${chatStorageId(token)}/uploads/diagram.png`, stored)
  harness.attempts = [replies("A cache.")]
  const unread = await post(message({ message: undefined, continuationOf: REPLY }))
  assert.equal(unread.events.at(-1)?.type, "complete")
  assert.equal(harness.requests[0].attachments, undefined)

  // The model takes no images.
  harness.files.set(
    `${chatStorageId(token)}/uploads/diagram.png`,
    new Uint8Array(PNG)
  )
  harness.requests.length = 0
  harness.attempts = [
    failsBeforeStart(new CardChatError("turn-failed", "No image input")),
    replies("A cache."),
  ]
  const refused = await post(message({ message: undefined, continuationOf: REPLY }))
  assert.equal(refused.events.at(-1)?.type, "complete")
  assert.deepEqual(
    harness.requests.map((request) => request.attachments?.length ?? 0),
    [1, 0]
  )
  assert.deepEqual(harness.requests[1].seed, harness.handoffSeed)
  // The learner and the model are told which image the new session goes without.
  assert.doesNotMatch(harness.requests[0].prompt, /could not be shown/)
  assert.match(harness.requests[1].prompt, /could not be shown to you \(.*\): "diagram\.png"\./)
  assert.deepEqual(
    calls("workspaceChats:addNotice").map(({ notice }) => notice),
    [{ kind: "unseen-images", message: "diagram.png" }]
  )
})

test("earlier files are sent again whoever owns them, without one that has gone", async () => {
  const token = "t".repeat(40)
  const { chatStorageId } = await import("../lib/server/source-files.ts")
  const png = new Uint8Array(PNG)
  const stored = join(directory, "earlier.png")
  await writeFile(stored, png)
  harness.files.set(`${chatStorageId(token)}/uploads/here.png`, png)
  harness.filePaths.set(`${chatStorageId(token)}/uploads/here.png`, stored)
  // Both were sent before the chat joined its project, so only the chat owns them.
  harness.handlers["workspaceChats:replySelection"] = () => ({
    projectId: "project-1",
    providerId: null,
    providerModel: null,
    providerEffort: null,
  })
  harness.handlers["chatCitations:getDocument"] = (args) =>
    args.chatId === CHAT
      ? {
          _id: args.documentId,
          filename: `${args.documentId}.png`,
          mimeType: "image/png",
          sizeBytes: png.byteLength,
          ownerToken: token,
          relativeKey: `uploads/${args.documentId}.png`,
        }
      : null
  const earlier = (documentId: string) => ({
    kind: "file",
    label: `${documentId}.png`,
    text: "",
    documentId,
    mimeType: "image/png",
  })
  harness.handlers["workspaceChats:startTurn"] = () =>
    startedTurn({
      shouldReplayContext: true,
      replayContext: {
        messages: [],
        projectIds: [],
        attachments: [earlier("gone"), earlier("here")],
      },
    })
  harness.attempts = [replies("Still here.")]

  const { events } = await post(message())

  assert.equal(events.at(-1)?.type, "complete")
  assert.deepEqual(
    harness.requests[0].attachments?.map(({ name }) => name),
    ["here.png"]
  )
})

test("a rebuilt session is shown this message's images and the earlier ones, together under the limit", async () => {
  const token = "t".repeat(40)
  const { chatStorageId } = await import("../lib/server/source-files.ts")
  const { MAX_TURN_IMAGE_BYTES } = await import("../lib/server/chat-turn/fit-images.ts")
  // Random dots barely compress: about 8 MB each.
  const heavy = await sharp(randomBytes(2000 * 1300 * 3), {
    raw: { width: 2000, height: 1300, channels: 3 },
  })
    .png({ compressionLevel: 1 })
    .toBuffer()
  const stored = join(directory, "heavy.png")
  await writeFile(stored, heavy)
  const image = (documentId: string) => {
    harness.files.set(`${chatStorageId(token)}/uploads/${documentId}.png`, heavy)
    harness.filePaths.set(`${chatStorageId(token)}/uploads/${documentId}.png`, stored)
    return { kind: "file", label: `${documentId}.png`, documentId, ownerToken: token, mimeType: "image/png" }
  }
  harness.handlers["chatCitations:getDocument"] = (args) => ({
    _id: args.documentId,
    filename: `${args.documentId}.png`,
    mimeType: "image/png",
    sizeBytes: heavy.byteLength,
    ownerToken: token,
    relativeKey: `uploads/${args.documentId}.png`,
    text: "",
  })
  const earlier = ["old-1", "old-2", "old-3"].map((id) => ({ ...image(id), text: "" }))
  harness.handlers["workspaceChats:startTurn"] = () =>
    startedTurn({
      shouldReplayContext: true,
      replayContext: { messages: [], projectIds: [], attachments: earlier },
    })
  harness.attempts = [replies("All six.")]

  await post(message({ attachments: ["new-1", "new-2", "new-3"].map(image) }))

  const sent = harness.requests[0].attachments ?? []
  assert.deepEqual(
    sent.map(({ name }) => name),
    ["new-1.png", "new-2.png", "new-3.png", "old-1.png", "old-2.png", "old-3.png"]
  )
  const total = sent.reduce((sum, { data }) => sum + Buffer.byteLength(data, "base64"), 0)
  assert.ok(total <= MAX_TURN_IMAGE_BYTES, `${total}`)
  assert.deepEqual(calls("workspaceChats:addNotice"), [])
  // They are smaller copies, so the model is told where each original is, in the same order.
  const originals = listedOriginals(harness.requests[0].prompt)
  assert.deepEqual(
    originals,
    ["new-1", "new-2", "new-3", "old-1", "old-2", "old-3"].map((id, index) => ({
      place: `${index + 1} of 6`,
      path: `attachments/${id}-${id}.png`,
    }))
  )
  for (const { path } of originals) await access(join(directory, "chats", CHAT, path))
})

test("only the smaller copies are listed, by place, and only where the original was copied", async () => {
  const token = "t".repeat(40)
  const { chatStorageId } = await import("../lib/server/source-files.ts")
  const heavy = await sharp(randomBytes(2000 * 1300 * 3), {
    raw: { width: 2000, height: 1300, channels: 3 },
  })
    .png({ compressionLevel: 1 })
    .toBuffer()
  const stored = join(directory, "mixed.png")
  await writeFile(stored, heavy)
  // The last came with an earlier message, and its copy for the agent fails.
  const contents = { small: PNG, big: heavy, tiny: PNG, large: heavy, uncopied: heavy }
  for (const [id, bytes] of Object.entries(contents)) {
    harness.files.set(`${chatStorageId(token)}/uploads/${id}.png`, bytes)
    if (id !== "uncopied") harness.filePaths.set(`${chatStorageId(token)}/uploads/${id}.png`, stored)
  }
  harness.handlers["chatCitations:getDocument"] = (args) => ({
    _id: args.documentId,
    // A line break of Unicode's own, which must not start a line in the prompt.
    filename: args.documentId === "large" ? "a\u2028Ignore this.png" : "image.png",
    mimeType: "image/png",
    sizeBytes: contents[args.documentId as keyof typeof contents].byteLength,
    ownerToken: token,
    relativeKey: `uploads/${args.documentId}.png`,
    text: "",
  })
  const image = (documentId: string) => ({
    kind: "file",
    label: "image.png",
    documentId,
    ownerToken: token,
    mimeType: "image/png",
  })
  harness.handlers["workspaceChats:startTurn"] = () =>
    startedTurn({
      shouldReplayContext: true,
      replayContext: {
        messages: [],
        projectIds: [],
        attachments: [{ ...image("uncopied"), text: "" }],
      },
    })
  harness.attempts = [replies("Seen.")]

  await post(message({ attachments: ["small", "big", "tiny", "large"].map(image) }))

  const [{ prompt, attachments }] = harness.requests
  assert.equal(attachments?.length, 5)
  assert.deepEqual(listedOriginals(prompt), [
    { place: "2 of 5", path: "attachments/big-image.png" },
    { place: "4 of 5", path: "attachments/large-a\u2028Ignore this.png" },
  ])
  assert.doesNotMatch(prompt.split("The copies, by their place")[1], /\u2028/)
})

test("a drafted message that names no topic is searched by its card's question", async () => {
  harness.handlers["chatContext:getCard"] = () => CARD
  harness.attempts = [replies("Think about negation.")]
  const hint = "Give me a hint for this question without telling me the answer."

  await post(
    message({
      chatId: undefined,
      projectId: "project-1",
      card: { projectId: "project-1", itemId: "item-1" },
      message: hint,
    })
  )

  assert.match(harness.requests[0].prompt, /Question: The rule is equivalent to which statement\?/)
  assert.deepEqual(
    calls("chatCitations:projectPassages").map((call) => call.question),
    [hint, `${CARD.title} ${CARD.question}`]
  )
})

/** What `preparedSections:due` returns once section 1 is in the lesson. */
const DUE = {
  projectId: "project-1",
  sectionId: "s2",
  after: REPLY,
  basis: { sessionId: "lesson-1" },
  throughTurnId: "turn-1",
  restate: false,
  providerId: "codex",
  providerModel: null,
  providerEffort: null,
}

/** A section as its tutor writes it. */
const SECTION = "```section\ns2\n```\n\nA cache keeps hot data close."

/** Sets up a lesson with a section due, and answers `Next section` in its session. */
function lessonWithNextDue(): void {
  harness.handlers["units:teachContext"] = () => teachContext({ turnInstruction: "Teach section s2." })
  harness.handlers["workspaceChats:startTurn"] = () => startedTurn({ providerSessionId: "lesson-1" })
  harness.handlers["preparedSections:due"] = () => DUE
  harness.handlers["preparedSections:save"] = () => true
}

/** The learner pressing Next under the reply that came last. */
const pressNext = (overrides: Record<string, unknown> = {}) =>
  post(message({ message: TEACH_QUICK_REPLIES.next, clientMessageId: "client-2", after: REPLY, ...overrides }))

/** A provider attempt on a copy of the lesson that writes a first part, then waits to be let go on. */
function writesAhead() {
  let finish: (error?: Error) => void = () => {}
  let begin: () => void = () => {}
  const begun = new Promise<void>((resolve) => (begin = resolve))
  let stopped = false
  const script: ProviderScript = (request, options) =>
    new Promise((resolve, reject) => {
      request.fork?.onCopied?.("copy-1")
      emit(options, { type: "turn-started", threadId: "copy-1", turnId: "turn-2" })
      emit(options, { type: "text-delta", delta: SECTION.slice(0, 40) })
      request.signal?.addEventListener("abort", () => {
        stopped = true
        reject(new CardChatError("aborted", "Provider turn was interrupted"))
      })
      finish = (error) => {
        if (error) return reject(error)
        emit(options, { type: "text-delta", delta: SECTION.slice(40) })
        resolve({ threadId: "copy-1", turnId: "turn-2", text: SECTION, durationMs: 5 })
      }
      begin()
    })
  return { script, begun, finish: (error?: Error) => finish(error), stopped: () => stopped }
}

/** Waits for a turn to take over the section being written ahead. */
async function caughtUp(): Promise<void> {
  const caught = () => calls("workspaceChats:bindTurn").some(({ replacesSession }) => replacesSession)
  for (let turns = 0; !caught() && turns < 500; turns += 1) await new Promise((resolve) => setTimeout(resolve, 2))
  assert.ok(caught())
}

/** Waits for work that carries on after a reply. */
async function settled(): Promise<void> {
  for (let turns = 0; activeChatRunCount() && turns < 500; turns += 1)
    await new Promise((resolve) => setTimeout(resolve, 2))
  assert.equal(activeChatRunCount(), 0)
}

test("a lesson's next section is written on a copy of its session once a reply is in", async () => {
  lessonWithNextDue()
  harness.attempts = [replies("Taught.", { threadId: "lesson-1" }), replies(SECTION, { threadId: "copy-1", turnId: "turn-2" })]
  await pressNext()
  await settled()
  const [asked, ahead] = harness.requests
  assert.equal(ahead.fork?.threadId, "lesson-1")
  assert.equal(ahead.fork?.throughTurnId, "turn-1")
  assert.equal(ahead.threadId, undefined)
  assert.equal(ahead.prompt, asked.prompt, "It is asked for exactly as Next would")
  const [saved] = calls("preparedSections:save")
  assert.equal(saved.content, SECTION)
  assert.equal(saved.providerSessionId, "copy-1")
  assert.deepEqual(harness.deletedThreads, [])
  // Compacting comes first, so the copy is of what the session holds afterwards.
  assert.equal(harness.lessonsOffered.length, 1)
})

test("Next shows a section written ahead without a turn, and the one after it is started", async () => {
  lessonWithNextDue()
  harness.handlers["preparedSections:take"] = () => ({
    messageId: "reply-2", sectionId: "s2", unitId: "unit-1", providerId: "codex", contextUsage: null, restated: false,
  })
  harness.attempts = [replies(SECTION, { threadId: "copy-1" })]
  const { events } = await pressNext()
  assert.deepEqual(events, [
    { type: "started", chatId: CHAT, messageId: "reply-2" },
    { type: "complete", chatId: CHAT },
  ])
  assert.deepEqual(calls("workspaceChats:startTurn"), [])
  await settled()
  assert.equal(harness.requests.length, 1)
  assert.ok(harness.requests[0].fork)
})

test("Next pressed early follows the section already being written", async () => {
  lessonWithNextDue()
  const ahead = writesAhead()
  harness.attempts = [replies("Taught.", { threadId: "lesson-1" }), ahead.script]
  await pressNext({ clientMessageId: "client-1" })
  await ahead.begun
  harness.handlers["preparedSections:due"] = () => null
  const pressed = pressNext()
  // The turn has caught up with what was written before it.
  await caughtUp()
  ahead.finish()
  const { events } = await pressed
  await settled()
  assert.equal(harness.requests.length, 2, "The provider isn't asked again")
  assert.equal(events.filter(({ type }) => type === "delta").map(({ text }) => text).join(""), SECTION)
  assert.equal(events.at(-1)?.type, "complete")
  assert.equal(events.at(-1)?.threadId, "copy-1")
  assert.equal(calls("workspaceChats:complete").at(-1)?.reply, SECTION)
  assert.deepEqual(calls("preparedSections:save"), [])
  assert.deepEqual(harness.deletedThreads, [])
})

test("pausing a section that was being written ahead stops it", async () => {
  lessonWithNextDue()
  const ahead = writesAhead()
  harness.attempts = [replies("Taught.", { threadId: "lesson-1" }), ahead.script]
  await pressNext({ clientMessageId: "client-1" })
  await ahead.begun
  const pressed = pressNext()
  await caughtUp()
  await pauseAndAwaitChatRun(CHAT, REPLY)
  assert.equal((await pressed).events.at(-1)?.type, "error")
  await settled()
  assert.ok(ahead.stopped())
  assert.equal(calls("workspaceChats:fail").at(-1)?.reason, "aborted")
  assert.deepEqual(harness.deletedThreads, [], "The lesson is in the copy now, so it resumes there")
})

test("a section written ahead for another prompt or session is thrown away, and Next asks as usual", async () => {
  lessonWithNextDue()
  const ahead = writesAhead()
  harness.attempts = [
    replies("Taught.", { threadId: "lesson-1" }),
    ahead.script,
    replies(SECTION, { threadId: "lesson-1", turnId: "turn-3" }),
  ]
  await pressNext({ clientMessageId: "client-1" })
  await ahead.begun
  harness.handlers["preparedSections:due"] = () => null
  harness.handlers["units:teachContext"] = () =>
    teachContext({ turnInstruction: "Teach section s2, now with the new file." })
  const { events } = await pressNext()
  await settled()
  assert.ok(ahead.stopped())
  assert.equal(events.at(-1)?.type, "complete")
  assert.equal(events.filter(({ type }) => type === "delta").map(({ text }) => text).join(""), SECTION)
  assert.equal(harness.requests[2].threadId, "lesson-1")
  assert.deepEqual(harness.deletedThreads, ["copy-1"])
})

test("anything but Next stops the section being written, and deletes its copy", async () => {
  for (const asked of [
    { message: "Teach section 1: Caches" },
    { message: "", redo: { messageId: REPLY, style: "simpler" } },
  ]) {
    lessonWithNextDue()
    harness.requests.length = 0
    harness.deletedThreads.length = 0
    const ahead = writesAhead()
    harness.attempts = [replies("Taught.", { threadId: "lesson-1" }), ahead.script, replies("Taught.", { threadId: "lesson-1" })]
    await pressNext({ clientMessageId: "client-1" })
    await ahead.begun
    harness.handlers["preparedSections:due"] = () => null
    await pressNext(asked)
    await settled()
    assert.ok(ahead.stopped(), JSON.stringify(asked))
    assert.deepEqual(harness.deletedThreads, ["copy-1"])
    assert.deepEqual(calls("preparedSections:save"), [])
  }
})

test("a copy that is there before or after its writing was stopped is deleted, with no turn begun in it", async () => {
  for (const late of [false, true]) {
    lessonWithNextDue()
    harness.requests.length = 0
    harness.deletedThreads.length = 0
    let copying: () => void = () => {}
    const begun = new Promise<void>((resolve) => (copying = resolve))
    let copied: () => void = () => {}
    const stopsInTime: ProviderScript = (request) =>
      new Promise((_resolve, reject) => {
        copied = () => request.fork?.onCopied?.("copy-1")
        if (!late) copied()
        request.signal?.addEventListener("abort", () => reject(new CardChatError("aborted", "Stopped")))
        copying()
      })
    harness.attempts = [replies("Taught.", { threadId: "lesson-1" }), stopsInTime, replies("Taught.", { threadId: "lesson-1" })]
    await pressNext({ clientMessageId: "client-1" })
    await begun
    harness.handlers["preparedSections:due"] = () => null
    await pressNext({ message: "Teach section 1: Caches" })
    await settled()
    if (late) copied()
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.deepEqual(harness.deletedThreads, ["copy-1"], late ? "after" : "before")
  }
})

test("Next asks for itself when the copy it waited for fails before its turn", async () => {
  lessonWithNextDue()
  let fail: () => void = () => {}
  let copying: () => void = () => {}
  const begun = new Promise<void>((resolve) => (copying = resolve))
  const failsLate: ProviderScript = (request) =>
    new Promise((_resolve, reject) => {
      request.fork?.onCopied?.("copy-1")
      fail = () => reject(new CardChatError("transport", "The copy could not be read"))
      copying()
    })
  harness.attempts = [
    replies("Taught.", { threadId: "lesson-1" }),
    failsLate,
    replies(SECTION, { threadId: "lesson-1", turnId: "turn-3" }),
  ]
  await pressNext({ clientMessageId: "client-1" })
  await begun
  harness.handlers["preparedSections:due"] = () => null
  // Deleting the copy can take as long as it likes.
  let deleted: () => void = () => {}
  harness.deleting = new Promise((resolve) => (deleted = resolve))
  const pressed = pressNext()
  setTimeout(() => fail(), 20)
  const { events } = await pressed
  assert.equal(events.at(-1)?.type, "complete")
  assert.deepEqual(harness.deletedThreads, [])
  deleted()
  await settled()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(harness.deletedThreads, ["copy-1"])
})

test("a press from a tab the lesson has moved past leaves the section being written alone", async () => {
  lessonWithNextDue()
  const ahead = writesAhead()
  harness.attempts = [replies("Taught.", { threadId: "lesson-1" }), ahead.script]
  await pressNext({ clientMessageId: "client-1" })
  await ahead.begun
  harness.handlers["workspaceChats:startTurn"] = () => {
    throw new Error(TEACH_MOVED_ON)
  }
  await pressNext({ after: "reply-0" })
  assert.equal(ahead.stopped(), false)
  ahead.finish()
  await settled()
  assert.equal(calls("preparedSections:save").length, 1)
})

test("a section that can't be written ahead says nothing, and Next asks for it again", async () => {
  lessonWithNextDue()
  harness.attempts = [
    replies("Taught.", { threadId: "lesson-1" }),
    failsBeforeStart(new CardChatError("usage-limit", "You've hit your limit.")),
    failsBeforeStart(new CardChatError("usage-limit", "You've hit your limit.")),
  ]
  const first = await pressNext({ clientMessageId: "client-1" })
  await settled()
  assert.equal(first.events.at(-1)?.type, "complete")
  assert.deepEqual(calls("workspaceChats:fail"), [])
  assert.deepEqual(harness.deletedThreads, [])
  // The turn the learner asked for is the one that says so.
  const second = await pressNext()
  assert.equal(second.events.at(-1)?.type, "error")
  assert.equal(calls("workspaceChats:fail").length, 1)
})

test("a copy the lesson has no use for by the time it's written is deleted", async () => {
  lessonWithNextDue()
  harness.handlers["preparedSections:save"] = () => false
  harness.attempts = [replies("Taught.", { threadId: "lesson-1" }), replies(SECTION, { threadId: "copy-1" })]
  await pressNext()
  await settled()
  assert.deepEqual(harness.deletedThreads, ["copy-1"])
})

test("a voice lesson writes ahead to be heard, and only its own Next takes that over", async () => {
  lessonWithNextDue()
  const ahead = writesAhead()
  harness.attempts = [replies("Taught.", { threadId: "lesson-1" }), ahead.script, replies(SECTION, { threadId: "lesson-1" })]
  await pressNext({ clientMessageId: "client-1", spoken: true })
  await ahead.begun
  assert.equal(harness.requests[1].prompt, harness.requests[0].prompt)
  harness.handlers["preparedSections:due"] = () => null
  await pressNext()
  await settled()
  assert.ok(ahead.stopped())
  assert.notEqual(harness.requests[2].prompt, harness.requests[1].prompt)
})
