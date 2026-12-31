/**
 * Exercises Codex and Claude Code turns through the agent-engines adapter and
 * the provider router, with an in-memory engine. No runtime process, model
 * turn, subscription usage, or network connection is used.
 */

import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { test } from "node:test"
import { RuntimeModelUnavailableError, type AgentRequest, type TurnInput } from "agent-engines"

import {
  CardChatError,
  MAX_CARD_CHAT_STREAM_TEXT_LENGTH,
  type CardChatEvent,
} from "../lib/server/card-chat.ts"
import { runEngineTurn } from "../lib/server/providers/engine-turn.ts"
import { runProviderTextTurn } from "../lib/server/providers/run-text-turn.ts"
import { withTurnImages } from "../lib/server/providers/turn-images.ts"
import type { ProviderModelOption } from "../lib/server/providers/types.ts"
import { teachTurnSettings } from "../lib/server/teach-turn-settings.ts"
import { FakeEngine, type FakeTurn } from "./fixtures/fake-engine.ts"

const WORKSPACE = "/tmp/blitz-owned-workspace"

/** Runs one turn on a fake engine, collecting every event. */
async function run(
  engine: FakeEngine,
  overrides: Partial<Parameters<typeof runEngineTurn>[0]> = {},
  onRequest?: (request: AgentRequest) => Promise<void>
) {
  const events: CardChatEvent[] = []
  const result = runEngineTurn(
    {
      providerId: engine.provider === "codex" ? "codex" : "claude-code",
      engine,
      thread: { cwd: WORKSPACE },
      input: "Question",
      ...overrides,
    },
    {
      onEvent: (event) => events.push(event),
      ...(onRequest ? { onRequest } : {}),
    }
  )
  return { events, result }
}

/** Asserts a promise rejects with a card-chat error of the given reason. */
async function rejectsWith(promise: Promise<unknown>, reason: string) {
  await assert.rejects(
    promise,
    (error: unknown) =>
      error instanceof CardChatError && error.reason === reason
  )
}

test("requires an absolute workspace and closes the engine without starting a thread", async () => {
  const engine = new FakeEngine("codex")
  const { result } = await run(engine, { thread: { cwd: "relative" } })
  await rejectsWith(result, "invalid-input")
  assert.equal(engine.started.length, 0)
  assert.equal(engine.closed, true)
})

test("a pre-aborted request starts no thread", async () => {
  const engine = new FakeEngine("codex")
  const controller = new AbortController()
  controller.abort()
  const { events, result } = await run(engine, { signal: controller.signal })
  await rejectsWith(result, "aborted")
  assert.equal(engine.started.length, 0)
  assert.deepEqual(
    events.map((event) => event.type),
    ["error"]
  )
})

test("returns IDs, streams the reply, and closes the thread and engine", async () => {
  const engine = new FakeEngine("codex")
  const { events, result } = await run(engine)
  const value = await result
  assert.equal(value.threadId, "thr_new")
  assert.equal(value.turnId, "turn_1")
  assert.equal(value.text, "A clear answer.")
  assert.deepEqual(
    events.map((event) => event.type),
    ["turn-started", "text-delta", "completed"]
  )
  assert.equal(engine.threadCloses, 1)
  assert.equal(engine.closed, true)
})

test("resumes a saved thread with the same thread options", async () => {
  const engine = new FakeEngine("claude")
  const { result } = await run(engine, {
    threadId: "thr_saved",
    thread: { cwd: WORKSPACE, model: "sonnet" },
  })
  assert.equal((await result).threadId, "thr_saved")
  assert.deepEqual(engine.resumed, [
    { id: "thr_saved", options: { cwd: WORKSPACE, model: "sonnet" } },
  ])
})

test("aborting a running turn interrupts it, emits one error, and cleans up", async () => {
  const controller = new AbortController()
  const engine = new FakeEngine("codex", (turn) => {
    turn.push({ type: "turn.started" })
    setTimeout(() => controller.abort(), 5)
  })
  const { events, result } = await run(engine, { signal: controller.signal })
  await rejectsWith(result, "aborted")
  assert.equal(engine.turns[0].interrupts, 1)
  assert.equal(events.filter((event) => event.type === "error").length, 1)
  assert.equal(engine.closed, true)
})

test("times out a running turn and interrupts it", async () => {
  const engine = new FakeEngine("claude", (turn) =>
    turn.push({ type: "turn.started" })
  )
  const { result } = await run(engine, { timeoutMs: 20 })
  await rejectsWith(result, "timeout")
  assert.equal(engine.turns[0].interrupts, 1)
})

test("a completed turn without assistant text fails", async () => {
  const engine = new FakeEngine("codex", (turn) =>
    turn.finish({ status: "completed" })
  )
  await rejectsWith((await run(engine)).result, "turn-failed")
})

test("maps usage limits, capacity, rate limits, and unknown failures to recovery reasons", async () => {
  for (const [error, reason] of [
    [{ kind: "usage-limit", message: "Usage limit reached" }, "usage-limit"],
    [
      { kind: "rate-limit", message: "Selected model is at capacity." },
      "provider-overloaded",
    ],
    [{ kind: "rate-limit", message: "Too many requests" }, "rate-limit"],
    [{ kind: "model", message: "Rerouted" }, "model-unavailable"],
    [{ kind: "connection", message: "Codex exited" }, "transport"],
    [{ kind: "other", message: "Something odd" }, "turn-failed"],
    // A cap the thread set is a spending stop with its own recovery copy.
    [{ kind: "limit", message: "Turn limit reached" }, "spend-limit"],
  ] as const) {
    const engine = new FakeEngine("codex", (turn) =>
      turn.finish({ status: "failed", error: { ...error } })
    )
    const { result } = await run(engine)
    await assert.rejects(result, (failure: unknown) => {
      assert.ok(failure instanceof CardChatError)
      assert.equal(failure.reason, reason)
      // The runtime's own reason stays on the cause for diagnostics.
      assert.equal(
        (failure.cause as { message?: string }).message,
        error.message
      )
      return true
    })
  }
})

test("hook, notice, goal, MCP status and realtime events add nothing to the turn", async () => {
  for (const provider of ["codex", "claude"] as const) {
    const engine = new FakeEngine(provider, (turn) => {
      turn.push({ type: "turn.started" })
      turn.push({ type: "hook.started", hookId: "h1", event: "PreToolUse" })
      turn.push({
        type: "hook.completed",
        hookId: "h1",
        event: "PreToolUse",
        status: "completed",
      })
      turn.push({ type: "notice", kind: "warning", message: "Heads up" })
      turn.push({ type: "goal.updated", goal: null })
      turn.push({ type: "mcp.status", server: "notes", status: "ready" })
      turn.push({ type: "realtime.transcript.delta", role: "user", delta: "x" })
      turn.push({ type: "prompt.suggestion", suggestion: "Next?" })
      turn.push({ type: "text.delta", itemId: "m1", delta: "Answer." })
      turn.push({ type: "text.done", itemId: "m1", text: "Answer." })
      turn.finish({ status: "completed", text: "Answer." })
    })
    const { events, result } = await run(engine)
    assert.equal((await result).text, "Answer.")
    assert.deepEqual(
      events.map((event) => event.type),
      ["turn-started", "text-delta", "completed"]
    )
  }
})

test("an interrupted turn nobody asked to stop reports an interruption", async () => {
  const engine = new FakeEngine("codex", (turn) =>
    turn.finish({ status: "interrupted" })
  )
  await rejectsWith((await run(engine)).result, "turn-interrupted")
})

test("fails when streamed assistant text exceeds the collection bound", async () => {
  const engine = new FakeEngine("claude", (turn) => {
    turn.push({ type: "turn.started" })
    turn.push({
      type: "text.delta",
      itemId: "m",
      delta: "x".repeat(MAX_CARD_CHAT_STREAM_TEXT_LENGTH + 1),
    })
  })
  await rejectsWith((await run(engine)).result, "transport")
})

test("thread start failures map to recovery reasons", async () => {
  const engine = new FakeEngine("claude")
  engine.startError = new RuntimeModelUnavailableError(
    "Claude does not offer opus with low effort."
  )
  await rejectsWith((await run(engine)).result, "invalid-input")
  // A model the plan no longer has can be carried on with elsewhere.
  const gone = new FakeEngine("claude")
  gone.startError = new RuntimeModelUnavailableError("Claude does not offer opus.")
  await rejectsWith((await run(gone)).result, "model-unavailable")
  const other = new FakeEngine("codex")
  other.startError = new Error("spawn failed")
  await rejectsWith((await run(other)).result, "transport")
  assert.equal(other.closed, true)
})

test("Codex progress notes and reasoning become thought; the answers are the reply", async () => {
  const engine = new FakeEngine("codex", (turn: FakeTurn) => {
    turn.push({ type: "turn.started" })
    turn.push({
      type: "text.delta",
      itemId: "c1",
      delta: "Looking at files",
      phase: "commentary",
    })
    turn.push({
      type: "text.done",
      itemId: "c1",
      text: "Looking at files",
      phase: "commentary",
    })
    turn.push({ type: "reasoning.delta", itemId: "r1", delta: "Hmm" })
    turn.push({ type: "reasoning.done", itemId: "r1", text: "Hmm" })
    turn.push({
      type: "text.delta",
      itemId: "s",
      delta: "subagent text",
      agentId: "child",
    })
    turn.push({
      type: "text.delta",
      itemId: "a1",
      delta: "First.",
      phase: "answer",
    })
    turn.push({
      type: "text.done",
      itemId: "a1",
      text: "First.",
      phase: "answer",
    })
    turn.push({
      type: "text.done",
      itemId: "a2",
      text: "Second.",
      phase: "answer",
    })
    turn.finish({ status: "completed", text: "Second." })
  })
  const { events, result } = await run(engine)
  const value = await result
  assert.equal(value.text, "First.\nSecond.")
  assert.equal(value.thought, "Looking at files\n\nHmm")
  const deltas = events.filter(
    (event): event is Extract<CardChatEvent, { delta: string }> =>
      event.type === "text-delta" || event.type === "thought-delta"
  )
  assert.deepEqual(
    deltas.map((event) => [event.type, event.delta]),
    [
      ["thought-delta", "Looking at files"],
      ["thought-delta", "Hmm"],
      ["text-delta", "First."],
    ]
  )
})

test("Claude's reply is everything it streamed", async () => {
  const engine = new FakeEngine("claude", (turn) => {
    turn.push({ type: "turn.started" })
    turn.push({ type: "text.delta", itemId: "m1", delta: "Let me check. " })
    turn.push({ type: "text.delta", itemId: "m2", delta: "The answer is 4." })
    turn.finish({ status: "completed", text: "The answer is 4." })
  })
  assert.equal(
    (await (await run(engine)).result).text,
    "Let me check. The answer is 4."
  )
})

test("Claude's notes between tools are paragraphs of their own", async () => {
  const tool = { kind: "command", name: "shell", input: { command: "ls" } } as const
  const engine = new FakeEngine("claude", (turn) => {
    turn.push({ type: "turn.started" })
    turn.push({ type: "tool.started", itemId: "t1", tool })
    turn.push({ type: "text.delta", itemId: "m1", delta: "Installing " })
    // A tool left running can end while Claude writes, which mustn't split the sentence.
    turn.push({ type: "tool.completed", itemId: "t1", tool, isError: false })
    turn.push({ type: "text.delta", itemId: "m1", delta: "packages." })
    turn.push({ type: "tool.started", itemId: "t2", tool })
    turn.push({ type: "text.delta", itemId: "m2", delta: "All " })
    turn.push({ type: "text.delta", itemId: "m2", delta: "done." })
    turn.finish({ status: "completed", text: "All done." })
  })
  assert.equal((await (await run(engine)).result).text, "Installing packages.\n\nAll done.")
})

const NOTE = "PMA is COMP22111, and nothing there is called a mock, so I'm checking other names for it."
const TOOL = { kind: "command", name: "shell", input: { command: "ls" } } as const

/**
 * Runs a chat turn that keeps notes out of the reply, streaming each string as
 * text a few characters at a time and starting a tool for each `null`.
 */
async function runWithNotes(
  steps: readonly (string | null)[],
  {
    providerId = "claude-code",
    end = (turn) => turn.finish({ status: "completed" }),
    ...request
  }: Partial<Parameters<typeof runEngineTurn>[0]> & { end?: (turn: FakeTurn) => void } = {}
) {
  const engine = new FakeEngine("claude", (turn) => {
    turn.push({ type: "turn.started" })
    steps.forEach((step, index) => {
      if (step === null) {
        turn.push({ type: "tool.started", itemId: `t${index}`, tool: TOOL })
        turn.push({ type: "tool.completed", itemId: `t${index}`, tool: TOOL, isError: false })
        return
      }
      for (const [delta] of step.matchAll(/[\s\S]{1,7}/g))
        turn.push({ type: "text.delta", itemId: `m${index}`, delta })
      turn.push({ type: "text.done", itemId: `m${index}`, text: step })
    })
    end(turn)
  })
  const { events, result } = await run(engine, { providerId, separateNotes: true, ...request })
  /** Everything streamed so far as one kind of text. */
  const streamed = (type: "text-delta" | "thought-delta"): string =>
    events.flatMap((event) => (event.type === type ? [event.delta] : [])).join("")
  return { events, result, streamed }
}

test("notes written before a tool go to the thought, never the streamed or saved reply", async () => {
  for (const providerId of ["claude-code", "opencode", "antigravity"] as const) {
    const { result, streamed } = await runWithNotes(
      [NOTE, null, "Now the quizzes.", null, null, "No, there isn't one."],
      { providerId }
    )
    const value = await result
    assert.equal(value.text, "No, there isn't one.")
    assert.equal(value.thought, `${NOTE}\n\nNow the quizzes.`)
    assert.equal(streamed("text-delta"), "No, there isn't one.")
    assert.equal(streamed("thought-delta").trim(), value.thought)
  }
})

test("an answer an agent writes before it uses a tool stays in the reply", async () => {
  const long = "A long explanation of the idea. ".repeat(12).trim()
  for (const answer of [long, "## Stacks\nLast in, first out.", "```section\ns2\n```\nQueues."]) {
    const { result, streamed } = await runWithNotes([NOTE, null, answer, null, "Saved."])
    const value = await result
    assert.equal(value.text, `${answer}\n\nSaved.`)
    assert.equal(value.thought, NOTE)
    assert.equal(streamed("text-delta"), value.text)
  }
})

test("an answer streams as soon as it can't be a note", async () => {
  const { events, result } = await runWithNotes(["# Heaps\nA heap is a tree.", null, "Done."])
  await result
  const order = events.map((event) => event.type)
  assert.ok(order.indexOf("text-delta") < order.indexOf("activity"))
  assert.ok(order.filter((type) => type === "text-delta").length > 2)
})

test("a turn that ends on a tool replies with what it last said", async () => {
  assert.equal((await (await runWithNotes([NOTE, null])).result).text, NOTE)
})

test("a reply stopped or failed part way keeps the text still held", async () => {
  const { result, streamed } = await runWithNotes([NOTE, null, "It means"], {
    end: (turn) => turn.finish({ status: "failed", error: { kind: "connection", message: "Gone" } }),
  })
  await rejectsWith(result, "transport")
  assert.equal(streamed("text-delta"), "It means")

  const stopped = new AbortController()
  const cut = await runWithNotes(["It means"], {
    signal: stopped.signal,
    end: () => setTimeout(() => stopped.abort(), 5),
  })
  await rejectsWith(cut.result, "aborted")
  assert.equal(cut.streamed("text-delta"), "It means")
})

test("a subagent's tools don't turn the reply into a note", async () => {
  const engine = new FakeEngine("claude", (turn) => {
    turn.push({ type: "turn.started" })
    turn.push({ type: "text.delta", itemId: "m1", delta: "The answer " })
    turn.push({ type: "tool.started", itemId: "t1", tool: TOOL, agentId: "child" })
    turn.push({ type: "text.delta", itemId: "m1", delta: "is 4." })
    turn.finish({ status: "completed" })
  })
  const { result } = await run(engine, { separateNotes: true })
  assert.equal((await result).text, "The answer is 4.")
})

test("tool, tool progress and file events become activity frames, subagents' included", async () => {
  const engine = new FakeEngine("codex", (turn) => {
    turn.push({
      type: "tool.started",
      itemId: "c1",
      tool: { kind: "command", name: "shell", input: { command: "ls" } },
    })
    turn.push({ type: "tool.progress", itemId: "c1", message: "Listing" })
    turn.push({
      type: "tool.completed",
      itemId: "w1",
      tool: { kind: "web-search", name: "web_search", input: { query: "x" } },
      isError: false,
      agentId: "child",
    })
    turn.push({
      type: "file.changed",
      itemId: "f1",
      changes: [{ path: "/tmp/a.md", kind: "add" }],
    })
    turn.answer("Done.")
  })
  const { events, result } = await run(engine)
  await result
  assert.deepEqual(
    events.flatMap((event) =>
      event.type === "activity" && "notification" in event
        ? [event.notification.method]
        : []
    ),
    ["tool/started", "tool/progress", "tool/completed", "file/changed"]
  )
})

test("requests are refused without a handler and answered by one", async () => {
  const answers: unknown[] = []
  /** Builds an approval request that records its decision. */
  const approval = (id: string): AgentRequest => ({
    kind: "approval",
    id,
    action: "command",
    title: "Run ls",
    command: "ls",
    raw: { command: "ls" },
    respond: async (decision) => {
      answers.push([id, decision.decision])
    },
  })
  const script = (id: string) => (turn: FakeTurn) => {
    turn.push({ type: "request", request: approval(id) })
    setTimeout(() => turn.answer("Done."), 5)
  }
  await (
    await run(new FakeEngine("codex", script("unhandled")))
  ).result
  await (
    await run(new FakeEngine("claude", script("handled")), {}, (request) =>
      request.kind === "approval"
        ? request.respond({ decision: "allow" })
        : Promise.resolve()
    )
  ).result
  assert.deepEqual(answers, [
    ["unhandled", "deny"],
    ["handled", "allow"],
  ])
})

/** A catalogue with one default Codex model that accepts images and low effort. */
const CATALOG: readonly ProviderModelOption[] = [
  {
    id: "gpt-6-luna",
    label: "Luna",
    reasoningEfforts: ["low"],
    inputModalities: ["text", "image"],
    isDefault: true,
  },
]

/** Runs the router with a fake engine and returns the engine. */
async function route(
  provider: "codex" | "claude",
  request: Partial<Parameters<typeof runProviderTextTurn>[0]>,
  options: Partial<Parameters<typeof runProviderTextTurn>[1]> = {}
): Promise<FakeEngine> {
  const engine = new FakeEngine(provider)
  await runProviderTextTurn(
    {
      providerId: provider === "codex" ? "codex" : "claude-code",
      workspaceDirectory: WORKSPACE,
      prompt: "Question",
      ...request,
    },
    {
      codexModelCatalog: CATALOG,
      createEngine: () => engine,
      // Never probe the real Claude Code sign-in from a test.
      backgroundLimits: async () => undefined,
      ...options,
    }
  )
  return engine
}

test("Codex Auto chooses a model and effort from the same catalogue used for preflight", async () => {
  const catalog: readonly ProviderModelOption[] = [
    {
      id: "gpt-6.1-terra",
      label: "Terra",
      reasoningEfforts: ["medium", "high"],
      inputModalities: ["text"],
      isDefault: true,
    },
    { ...CATALOG[0], isDefault: false },
  ]
  const attachments = [
    {
      type: "image" as const,
      mimeType: "image/png" as const,
      data: "aGVsbG8=",
      name: "diagram.png",
    },
  ]
  const textTurn = await route(
    "codex",
    { model: "auto", effort: "high" },
    { codexModelCatalog: catalog }
  )
  assert.equal(textTurn.started[0].model, "gpt-6.1-terra")
  assert.equal(textTurn.started[0].effort, "high")

  const imageTurn = await route(
    "codex",
    { model: "auto", effort: "high", attachments },
    { codexModelCatalog: catalog }
  )
  assert.equal(imageTurn.started[0].model, "gpt-6-luna")
  assert.equal(imageTurn.started[0].effort, "low")
})

test("forwards approval policy to new and resumed Codex threads", async () => {
  for (const threadId of [undefined, "thr_saved"]) {
    for (const approvalPolicy of [
      "never",
      "on-request",
      "untrusted",
    ] as const) {
      const engine = await route("codex", { threadId, approvalPolicy })
      const options = threadId ? engine.resumed[0].options : engine.started[0]
      assert.equal(options.codex?.approvalPolicy, approvalPolicy)
    }
  }
  const full = await route("codex", {
    approvalPolicy: "full-access",
    sandbox: "danger-full-access",
  })
  assert.equal(full.started[0].codex?.approvalPolicy, "never")
})

test("forwards Codex sandbox, instructions, search, and images through the router", async () => {
  for (const sandbox of [
    "read-only",
    "workspace-write",
    "danger-full-access",
  ] as const) {
    const engine = await route("codex", {
      sandbox,
      model: "gpt-6-luna",
      effort: "low",
      developerInstructions: "Follow the project rules.",
      webSearchMode: "live",
      attachments: [
        {
          type: "image",
          mimeType: "image/png",
          data: "aGVsbG8=",
          name: "diagram.png",
        },
      ],
      approvalPolicy:
        sandbox === "danger-full-access" ? "full-access" : "on-request",
    })
    const options = engine.started[0]
    assert.equal(options.cwd, WORKSPACE)
    assert.equal(options.model, "gpt-6-luna")
    assert.equal(options.effort, "low")
    assert.equal(options.codex?.sandbox, sandbox)
    // Codex threads list the MCP tools the user's config adds, so the model needn't search for them.
    assert.equal(options.codex?.listMcpTools, true)
    assert.equal(options.codex?.config?.web_search, "live")
    // Writes stay offline; a shell needs a temporary folder even for a heredoc.
    assert.equal(
      options.codex?.config?.["sandbox_workspace_write.network_access"],
      sandbox === "workspace-write" ? false : undefined
    )
    assert.equal(
      options.codex?.config?.["sandbox_workspace_write.exclude_slash_tmp"],
      sandbox === "workspace-write" ? false : undefined
    )
    assert.match(options.instructions ?? "", /project rules/)
    assert.match(
      options.instructions ?? "",
      /Execution environment supplied by Blitz/
    )
    const input = engine.runs[0].input as Exclude<TurnInput, string>
    assert.equal(input.text, "Question")
    assert.deepEqual(input.images?.map(({ type }) => type), ["path"])
  }
})

test("Codex reads images from files that last as long as the turn; others get them in the request", async () => {
  const attachments = (["image/png", "image/webp"] as const).map((mimeType, index) => ({
    type: "image" as const,
    mimeType,
    data: Buffer.from(`image ${index}`).toString("base64"),
    name: "../same name.png",
  }))
  const paths: string[] = []
  await assert.rejects(
    withTurnImages("codex", attachments, async (images) => {
      for (const image of images) {
        assert.ok(image.type === "path")
        paths.push(image.path)
      }
      assert.deepEqual(
        await Promise.all(paths.map((path) => readFile(path, "utf8"))),
        ["image 0", "image 1"]
      )
      throw new Error("The turn failed")
    }),
    /The turn failed/
  )
  assert.equal(paths.length, 2)
  for (const path of paths) await assert.rejects(readFile(path), { code: "ENOENT" })

  assert.deepEqual(
    await withTurnImages("claude-code", attachments, async (images) => images),
    attachments.map(({ mimeType, data }) => ({ type: "base64", mediaType: mimeType, data }))
  )
})

test("only chats wait for the learner's own MCP tools to be listed", async () => {
  /** Reads the setting one Codex turn starts its thread with. */
  const listed = async (request: Parameters<typeof route>[1]) =>
    (await route("codex", request)).started[0].codex?.listMcpTools
  assert.equal(await listed({ ephemeral: true }), false)
  assert.equal(await listed(teachTurnSettings("codex", WORKSPACE)), false)
  // A chat that denies access can still use tools that only read.
  assert.equal(await listed({ sandbox: "read-only", approvalPolicy: "never" }), true)
})

test("the chat agent's Codex policy and tools apply over the router's defaults", async () => {
  const engine = await route(
    "codex",
    { sandbox: "read-only", approvalPolicy: "on-request" },
    {
      codex: {
        thread: {
          approvalPolicy: "never",
          sandbox: "workspace-write",
          approvalsReviewer: "user",
          dynamicTools: [
            {
              name: "blitz_request_user_input",
              description: "Ask",
              inputSchema: {},
            },
          ],
          config: { web_search: "live" },
        },
      },
    }
  )
  const codex = engine.started[0].codex!
  assert.equal(codex.approvalPolicy, "never")
  assert.equal(codex.sandbox, "workspace-write")
  assert.equal(codex.approvalsReviewer, "user")
  assert.equal(codex.dynamicTools?.[0].name, "blitz_request_user_input")
  assert.equal(codex.config?.web_search, "live")
  // The workspace-only write rules follow the overridden sandbox.
  assert.equal(codex.config?.["sandbox_workspace_write.network_access"], false)
})

test("Claude background generation runs isolated, with no tools or user setup", async () => {
  const engine = await route("claude", {
    ephemeral: true,
    webSearchMode: "disabled",
    sandbox: "read-only",
    approvalPolicy: "never",
  })
  const options = engine.started[0]
  assert.equal(options.access, undefined)
  assert.deepEqual(options.claude?.settingSources, [])
  assert.deepEqual(options.claude?.tools, [])
  assert.deepEqual(options.claude?.disallowedTools, ["*"])
  assert.equal(options.claude?.strictMcpConfig, true)
  assert.equal(options.claude?.permissionMode, "dontAsk")
  assert.deepEqual(options.claude?.extra, {
    settings: { disableAllHooks: true },
    includeHookEvents: false,
    extraArgs: { "safe-mode": null, restricted: null },
    persistSession: false,
  })
})

test("Claude chat turns map access policies onto permission modes", async () => {
  for (const [request, access, permissionMode] of [
    [{ approvalPolicy: "full-access" }, "full", undefined],
    [
      { approvalPolicy: "on-request", sandbox: "read-only" },
      "read-only",
      undefined,
    ],
    [{ approvalPolicy: "never" }, undefined, "dontAsk"],
    [{ approvalPolicy: "on-request" }, "ask", undefined],
  ] as const) {
    const engine = await route("claude", request)
    const options = engine.started[0]
    assert.equal(options.access, access)
    assert.equal(options.claude?.permissionMode, permissionMode)
    assert.deepEqual(options.claude?.settingSources, ["user"])
    assert.deepEqual(options.claude?.extra, {
      settings: { disableAllHooks: true },
      includeHookEvents: false,
    })
  }
})

test("Claude normalizes saved aliases, checks effort, and rejects Codex-only policies", async () => {
  const engine = await route("claude", {
    model: "claude-sonnet",
    effort: "high",
    approvalPolicy: "on-request",
  })
  assert.equal(engine.started[0].model, "sonnet")
  assert.equal(engine.started[0].effort, "high")
  const haiku = await route("claude", {
    model: "haiku",
    effort: "default",
    approvalPolicy: "on-request",
  })
  assert.equal(haiku.started[0].effort, undefined)
  // The engine checks effort against the installed runtime's catalogue, so
  // Blitz passes a level its own fallback list may not know about.
  const haikuHigh = await route("claude", {
    model: "haiku",
    effort: "high",
    approvalPolicy: "on-request",
  })
  assert.equal(haikuHigh.started[0].effort, "high")
  await rejectsWith(
    route("claude", { approvalPolicy: "untrusted" }),
    "invalid-input"
  )
  await rejectsWith(
    route("claude", {
      sandbox: "workspace-write",
      approvalPolicy: "on-request",
    }),
    "invalid-input"
  )
})

test("shows refusals, denied tools, and safety checks, and only logs other notices", async () => {
  const engine = new FakeEngine("claude", (turn) => {
    turn.push({ type: "turn.started" })
    turn.push({ type: "notice", kind: "warning", message: "Config file is old" })
    turn.push({
      type: "notice",
      kind: "permission-denied",
      message: "WebFetch was not allowed.",
      details: "dontAsk mode",
    })
    turn.push({ type: "notice", kind: "refusal", message: "The model declined." })
    turn.answer("Partial answer.")
  })
  const logged: unknown[] = []
  const info = console.info
  console.info = (...args: unknown[]) => void logged.push(args)
  try {
    const { events, result } = await run(engine)
    await result
    const notices = events.flatMap((event) =>
      event.type === "notice" ? [event.notice] : []
    )
    assert.deepEqual(notices, [
      {
        kind: "permission-denied",
        message: "WebFetch was not allowed.",
        details: "dontAsk mode",
      },
      { kind: "refusal", message: "The model declined." },
    ])
    assert.equal(logged.length, 1)
  } finally {
    console.info = info
  }
})

test("a context-window failure names the cause instead of a generic failure", async () => {
  const engine = new FakeEngine("codex", (turn) => {
    turn.push({ type: "turn.started" })
    turn.finish({
      status: "failed",
      error: { kind: "context-window", message: "contextWindowExceeded" },
    })
  })
  const { result } = await run(engine)
  await assert.rejects(
    result,
    (error: unknown) =>
      error instanceof CardChatError &&
      error.reason === "context-window" &&
      /ran out of room/.test(error.message)
  )
})

test("compacts before the turn without treating the compaction as the reply's turn", async () => {
  const engine = new FakeEngine("codex")
  const { events, result } = await run(engine, {
    threadId: "thr_saved",
    compactFirst: true,
  })
  const value = await result
  assert.deepEqual(engine.compactions, ["thr_saved"])
  assert.equal(value.turnId, "turn_1")
  assert.deepEqual(
    events.filter((event) => event.type === "compacted"),
    [{ type: "compacted", origin: "requested", beforeTokens: 900, afterTokens: 100 }]
  )
  const started = events.filter((event) => event.type === "turn-started")
  assert.deepEqual(
    started.map((event) => (event.type === "turn-started" ? event.turnId : "")),
    ["turn_1"]
  )
  assert.ok(
    events.findIndex((event) => event.type === "compacted") <
      events.findIndex((event) => event.type === "turn-started")
  )
})

test("a failed compaction is logged and the turn still runs", async () => {
  const engine = new FakeEngine("claude")
  engine.compactScript = (turn) =>
    turn.finish({ status: "failed", error: { kind: "other", message: "no" } })
  const warn = console.warn
  console.warn = () => undefined
  try {
    const { events, result } = await run(engine, {
      threadId: "thr_saved",
      compactFirst: true,
    })
    assert.equal((await result).text, "A clear answer.")
    assert.equal(events.some((event) => event.type === "compacted"), false)
  } finally {
    console.warn = warn
  }
})

test("reports a compaction the runtime makes by itself mid-turn", async () => {
  const engine = new FakeEngine("claude", (turn) => {
    turn.push({ type: "turn.started" })
    turn.push({ type: "status", status: { state: "compacting" } })
    turn.push({ type: "compacted", beforeTokens: 190_000 })
    turn.answer("Still here.")
  })
  const { events, result } = await run(engine, { threadId: "thr_saved" })
  await result
  assert.deepEqual(
    events.filter((event) => event.type === "compacting" || event.type === "compacted"),
    [{ type: "compacting" }, { type: "compacted", origin: "runtime", beforeTokens: 190_000 }]
  )
})

test("rewinds before the turn and reports it; a failed rewind still runs the turn", async () => {
  const engine = new FakeEngine("codex")
  const { events, result } = await run(engine, {
    threadId: "thr_saved",
    rewindBeforeTurnId: "turn_old",
  })
  await result
  assert.deepEqual(engine.rewinds, ["turn_old"])
  assert.deepEqual(
    events.filter((event) => event.type === "rewound"),
    [{ type: "rewound", droppedTurns: 1 }]
  )

  const refusing = new FakeEngine("claude")
  refusing.rewindError = new Error("There is nothing before the first turn")
  const warn = console.warn
  console.warn = () => undefined
  try {
    const second = await run(refusing, {
      threadId: "thr_saved",
      rewindBeforeTurnId: "turn_first",
    })
    assert.equal((await second.result).text, "A clear answer.")
    assert.equal(
      second.events.some((event) => event.type === "rewound"),
      false
    )
  } finally {
    console.warn = warn
  }
})

test("forks a saved thread through a turn instead of resuming it", async () => {
  const engine = new FakeEngine("codex")
  const { result } = await run(engine, {
    threadId: "thr_ignored",
    fork: { threadId: "thr_source", throughTurnId: "turn_7" },
  })
  const value = await result
  assert.equal(value.threadId, "thr_fork")
  assert.equal(engine.resumed.length, 0)
  assert.equal(engine.started.length, 0)
  assert.deepEqual(engine.forks, [
    {
      id: "thr_source",
      options: { cwd: WORKSPACE, throughTurnId: "turn_7" },
    },
  ])
})

test("a copy that opens once the turn was stopped is closed, and says which thread it made", async () => {
  const engine = new FakeEngine("claude")
  const copied: string[] = []
  let copy: () => void = () => {}
  const wait = new Promise<void>((resolve) => (copy = resolve))
  const fork = engine.forkThread.bind(engine)
  engine.forkThread = async (id, options) => {
    await wait
    return fork(id, options)
  }
  const stop = new AbortController()
  const { result } = await run(engine, {
    fork: { threadId: "thr_source", onCopied: (id) => copied.push(id) },
    signal: stop.signal,
  })
  stop.abort()
  await rejectsWith(result, "aborted")
  assert.deepEqual(copied, [])
  assert.equal(engine.threadCloses, 0)
  copy()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(copied, ["thr_fork"])
  assert.equal(engine.threadCloses, 1)
})

test("a copied thread reports the new IDs its turns were given", async () => {
  const started = async (savedTurns: Record<string, string[]>) => {
    const engine = new FakeEngine("claude")
    engine.savedTurns = savedTurns
    const { events, result } = await run(engine, {
      fork: { threadId: "thr_source", throughTurnId: "b" },
    })
    await result
    const event = events.find((event) => event.type === "turn-started")
    return event?.type === "turn-started" ? event.copiedTurns : undefined
  }
  assert.deepEqual(await started({ thr_source: ["a", "b", "c"], thr_fork: ["a2", "b2"] }), [
    { from: "a", to: "a2" },
    { from: "b", to: "b2" },
  ])
  // Lined up from the turn it was cut at, in case the start of one is gone.
  assert.deepEqual(await started({ thr_source: ["a", "b", "c"], thr_fork: ["b2"] }), [
    { from: "b", to: "b2" },
  ])
  // A runtime that keeps the IDs has nothing to report, and one that can't say doesn't stop the turn.
  assert.equal(await started({ thr_source: ["a", "b", "c"], thr_fork: ["a", "b"] }), undefined)
  const warn = console.warn
  console.warn = () => undefined
  try {
    assert.equal(await started({}), undefined)
  } finally {
    console.warn = warn
  }
})

test("a failed fork fails before any turn so the caller can replay instead", async () => {
  const engine = new FakeEngine("claude")
  engine.forkError = new Error("No turn turn_7 on this thread.")
  const { events, result } = await run(engine, {
    fork: { threadId: "thr_source", throughTurnId: "turn_7" },
  })
  await rejectsWith(result, "transport")
  assert.equal(engine.runs.length, 0)
  assert.equal(events.some((event) => event.type === "turn-started"), false)
  assert.equal(engine.closed, true)
})

test("reads context usage after a completed turn when asked, and tolerates a runtime without it", async () => {
  const engine = new FakeEngine("claude")
  engine.contextReport = {
    usedTokens: 78_000,
    maxTokens: 200_000,
    percent: 39,
    categories: [
      { name: "System prompt", tokens: 6_000, kind: "used" },
      { name: "Messages", tokens: 72_000, kind: "used" },
      { name: "Free space", tokens: 122_000, kind: "free" },
    ],
  }
  const { result } = await run(engine, { readContextUsage: true })
  assert.deepEqual((await result).contextUsage, {
    usedTokens: 78_000,
    maxTokens: 200_000,
    percent: 39,
    categories: [
      { label: "instructions", tokens: 6_000 },
      { label: "conversation", tokens: 72_000 },
    ],
  })

  const without = new FakeEngine("codex")
  const second = await run(without, { readContextUsage: true })
  const value = await second.result
  assert.equal(value.text, "A clear answer.")
  assert.equal(value.contextUsage, undefined)
})

test("sends the compacted input only when the compaction ran", async () => {
  const engine = new FakeEngine("codex")
  const first = await run(engine, {
    threadId: "thr_saved",
    compactFirst: true,
    compactedInput: "Restated prompt",
  })
  await first.result
  assert.equal(engine.runs[0]?.input, "Restated prompt")

  const failing = new FakeEngine("codex")
  failing.compactScript = (turn) => turn.finish({ status: "failed" })
  const warn = console.warn
  console.warn = () => undefined
  try {
    const second = await run(failing, {
      threadId: "thr_saved",
      compactFirst: true,
      compactedInput: "Restated prompt",
    })
    await second.result
    assert.equal(failing.runs[0]?.input, "Question")
  } finally {
    console.warn = warn
  }
})

test("a reply schema reaches Codex and Claude threads, and Claude keeps only its StructuredOutput tool", async () => {
  const schema = { type: "object", properties: {}, required: [], additionalProperties: false }
  const background = {
    ephemeral: true,
    webSearchMode: "disabled",
    sandbox: "read-only",
    approvalPolicy: "never",
    outputSchema: schema,
  } as const
  const codex = await route("codex", background)
  assert.deepEqual(codex.started[0].outputSchema, schema)
  const claude = await route("claude", background)
  const options = claude.started[0]
  assert.deepEqual(options.outputSchema, schema)
  assert.deepEqual(options.claude?.tools, [])
  assert.deepEqual(options.claude?.allowedTools, ["StructuredOutput"])
  assert.equal(options.claude?.disallowedTools, undefined)
  assert.equal(options.claude?.permissionMode, "dontAsk")
})

test("a schema reply that arrives only as parsed output becomes the text and is returned", async () => {
  const output = { grades: [{ id: "q1", marks: 2, feedback: "Good." }] }
  const engine = new FakeEngine("claude", (turn) => {
    turn.push({ type: "turn.started" })
    turn.finish({ status: "completed", text: "", output })
  })
  const { result } = await run(engine)
  const value = await result
  assert.deepEqual(value.output, output)
  assert.equal(value.text, JSON.stringify(output))
})

test("background Claude turns carry the spending caps; chats, subscriptions and Codex do not", async () => {
  const caps = { maxBudgetUsd: 3, maxTurns: 10 }
  const background = {
    ephemeral: true,
    webSearchMode: "disabled",
    sandbox: "read-only",
    approvalPolicy: "never",
  } as const
  let asked = 0
  const capped = await route("claude", background, {
    backgroundLimits: async () => {
      asked += 1
      return caps
    },
  })
  assert.deepEqual(capped.started[0].limits, caps)
  const uncapped = await route("claude", background)
  assert.equal(uncapped.started[0].limits, undefined)
  // A chat turn never asks for caps, and Codex cannot take them.
  const chat = await route(
    "claude",
    { approvalPolicy: "on-request" },
    { backgroundLimits: async () => ((asked += 1), caps) }
  )
  assert.equal(chat.started[0].limits, undefined)
  const codex = await route("codex", background, {
    backgroundLimits: async () => ((asked += 1), caps),
  })
  assert.equal(codex.started[0].limits, undefined)
  assert.equal(asked, 1)
})

test("a spending stop names the cap it hit", async () => {
  for (const [message, expected] of [
    ["error_max_budget_usd", /Stopped at your \$2\.50 limit for one task\. Nothing was saved\./],
    ["error_max_turns", /Stopped after 6 steps, your limit for one task\./],
  ] as const) {
    const engine = new FakeEngine("claude", (turn) =>
      turn.finish({ status: "failed", error: { kind: "limit", message } })
    )
    const { result } = await run(engine, {
      thread: { cwd: WORKSPACE, limits: { maxBudgetUsd: 2.5, maxTurns: 6 } },
    })
    await assert.rejects(result, (failure: unknown) => {
      assert.ok(failure instanceof CardChatError)
      assert.equal(failure.reason, "spend-limit")
      assert.match(failure.message, expected)
      assert.match(failure.message, /Raise the limit in Settings/)
      return true
    })
  }
})

/** A Codex plan-mode turn: a proposal and no answer text, as Codex ends one. */
function proposePlan(turn: FakeTurn, plan: string) {
  turn.push({ type: "turn.started" })
  turn.push({ type: "plan.proposal.done", itemId: "p1", text: plan })
  turn.finish({ status: "completed", text: "" })
}

test("a Codex plan goes to review, and approval runs it as the next turn", async () => {
  const engine = new FakeEngine("codex", (turn) =>
    engine.turns.length === 1 ? proposePlan(turn, "1. Create Revision/") : turn.answer("Done: folders created.")
  )
  const reviewed: AgentRequest[] = []
  const { result } = await run(engine, { turnOptions: { mode: "plan" } }, async (request) => {
    reviewed.push(request)
    await (request as Extract<AgentRequest, { kind: "approval" }>).respond({ decision: "allow" })
  })
  const value = await result
  assert.equal(reviewed.length, 1)
  const plan = reviewed[0] as Extract<AgentRequest, { kind: "approval" }>
  assert.equal(plan.action, "plan")
  assert.equal(plan.plan, "1. Create Revision/")
  // The approved plan's edits are accepted, as they are in the chat's next turns.
  assert.deepEqual(engine.runs[1].options, { mode: "default", access: "accept-edits" })
  assert.match(String(engine.runs[1].input), /approved the plan/)
  assert.equal(value.text, "Done: folders created.")
  // The reply is saved under the turn that carried the plan out, so a branch
  // forked through it keeps the work.
  assert.equal(value.turnId, "turn_2")
})

test("a Codex plan sent back is revised, and one declined without a note is the reply", async () => {
  const engine = new FakeEngine("codex", (turn) =>
    proposePlan(turn, engine.turns.length === 1 ? "Plan A" : "Plan B")
  )
  let reviews = 0
  const { result } = await run(engine, { turnOptions: { mode: "plan" } }, async (request) => {
    reviews += 1
    const approval = request as Extract<AgentRequest, { kind: "approval" }>
    await approval.respond(
      reviews === 1 ? { decision: "deny", message: "Use fewer folders." } : { decision: "deny" }
    )
  })
  const value = await result
  assert.equal(reviews, 2)
  assert.deepEqual(engine.runs[1], { input: "Use fewer folders.", options: { mode: "plan" } })
  assert.equal(value.text, "Plan B")
  // Without a handler the plan is refused and still becomes the reply.
  const unattended = new FakeEngine("codex", (turn) => proposePlan(turn, "Plan C"))
  const { result: refused } = await run(unattended, { turnOptions: { mode: "plan" } })
  assert.equal((await refused).text, "Plan C")
  assert.equal(unattended.runs.length, 1)
})

test("plan mode reaches the turn, and Claude allows edits once a plan is approved", async () => {
  const plan = { approvalPolicy: "on-request", access: "plan", mode: "plan" } as const
  const codex = await route("codex", plan)
  assert.deepEqual(codex.runs[0].options, { mode: "plan" })
  const claude = await route("claude", plan)
  assert.equal(claude.started[0].access, "accept-edits")
  assert.deepEqual(claude.runs[0].options, { mode: "plan" })
})

test("a chat's level sets Claude Code's mode, and its originals are asked about below Full access", async () => {
  /** How a chat's thread starts with this level. */
  const started = async (access: "ask" | "edits" | "auto" | "full") =>
    (
      await route("claude", {
        access,
        approvalPolicy: access === "full" ? "full-access" : "on-request",
      })
    ).started[0]
  for (const [level, mode] of [
    ["ask", "ask"],
    ["edits", "accept-edits"],
    ["auto", "auto"],
  ] as const) {
    const thread = await started(level)
    assert.equal(thread.access, mode)
    assert.deepEqual(thread.claude?.allowedTools, ["WebSearch"])
    const { ask } = (thread.claude?.extra?.settings as { permissions: { ask: string[] } }).permissions
    for (const rule of ["Edit(Sources/**)", "Edit(.blitz/**)", "Edit(Labs/**)"])
      assert.ok(ask.includes(rule), `${level} ${rule}`)
    // Claude Code would run these as edits; Auto asks only about the folders above.
    assert.equal(ask.includes("Bash(rm *)"), level !== "auto")
    assert.equal(ask.includes("Bash(rm *Sources*)"), level === "auto")
  }
  const full = await started("full")
  assert.equal(full.access, "full")
  assert.equal((full.claude?.extra?.settings as { permissions?: unknown }).permissions, undefined)
  // Without a level a turn goes by its policy, as background work does.
  assert.equal((await route("claude", { approvalPolicy: "on-request" })).started[0].access, "ask")
})
