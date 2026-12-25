/**
 * Verifies that a question bank is saved while its reply is still being
 * written, and that what gets saved is what the finished reply alone would
 * have given: the incremental reader over every way of splitting a reply, then
 * whole runs against the real Convex handlers with an in-memory database and a
 * fake engine. No model, runtime process or Convex backend is used.
 */

import assert from "node:assert/strict"
import test from "node:test"
import { getFunctionName } from "convex/server"

import { quizPayload } from "../lib/interactive-blocks.ts"
import {
  buildQuestionBankPrompt,
  createQuestionCollector,
  parseQuestionBank,
  questionBankSchema,
} from "../lib/practice.ts"
import { createBankArrayReader } from "../lib/question-stream.ts"
import { runQuestionBank, type QuestionBankOptions } from "../lib/server/question-bank.ts"
import { FakeEngine, type FakeTurn } from "./fixtures/fake-engine.ts"

/** A valid single-choice question, distinct per number. */
function choice(number: number) {
  return {
    id: `x${number}`,
    concept: number % 2 ? "Stacks" : "Queues",
    type: "single-choice",
    question: `Question ${number}: which is right?`,
    options: ["this", "that", "neither"],
    answer: 0,
    explanation: `Because of ${number}.`,
  }
}

const RECAPS = [
  { concept: "Stacks", title: "Last in, first out", body: "A stack gives back the newest item first." },
  { concept: "Queues", title: "First in, first out", body: "A queue gives back the oldest item first." },
]

/** A reply holding the given questions and both recaps, in the order the prompt asks for. */
function bank(questions: unknown[]): string {
  return JSON.stringify({ recaps: RECAPS, questions })
}

/** Everything that could confuse a reader that does not track JSON properly. */
const AWKWARD_REPLY = [
  "Here are {some} questions about sets {",
  'like "this one',
  "```json",
  '{ "note": "not \\"questions\\": [", "nested": {"questions": [1]}, "questions" : [',
  JSON.stringify(choice(1)) + ",",
  JSON.stringify({
    ...choice(2),
    question: 'Braces } ] { [ , and a \\ before a quote " in text',
    options: ['a "}" b', "c\\", "d]"],
  }) + " ,",
  // LaTeX the model forgot to escape.
  '{"id":"b","concept":"Big O","type":"true-false","question":"Is $\\theta(n)$ in $\\(O(n)\\)$?","answer":true,"explanation":"\\frac{1}{2}"}, ',
  "null, 42, \"a string\", [1, 2],",
  JSON.stringify(choice(1)) + ",",
  '{"concept":"Stacks","type":"single-choice","question":"No options"},',
  JSON.stringify({
    ...choice(3),
    type: "matching",
    options: null,
    answer: null,
    pairs: [["a", "1"], ["b", "2"], ["c", "3"]],
  }),
  `], "recaps": ${JSON.stringify(RECAPS)} }`,
  "```",
].join("\n")

/** Questions the streaming path accepts from a reply delivered in these pieces. */
function streamed(pieces: string[]) {
  const read = createBankArrayReader()
  const collector = createQuestionCollector()
  return pieces.flatMap((piece) => read(piece).flatMap((raw) => collector.add(raw) ?? []))
}

/** A repeatable random number source in [0, 1). */
function random(seed: number) {
  return () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647
}

/** Cuts text into pieces of 1 to `most` characters. */
function chunks(text: string, next: () => number, most = 40): string[] {
  const pieces: string[] = []
  for (let at = 0; at < text.length; ) {
    const size = 1 + Math.floor(next() * most)
    pieces.push(text.slice(at, at + size))
    at += size
  }
  return pieces
}

test("a reply split anywhere gives the questions the finished reply gives", () => {
  const expected = parseQuestionBank(AWKWARD_REPLY).questions
  assert.equal(expected.length, 4)
  assert.deepEqual(streamed([AWKWARD_REPLY]), expected)
  for (let at = 0; at <= AWKWARD_REPLY.length; at += 1)
    assert.deepEqual(
      streamed([AWKWARD_REPLY.slice(0, at), AWKWARD_REPLY.slice(at)]),
      expected,
      `split at ${at}`
    )
  assert.deepEqual(streamed([...AWKWARD_REPLY]), expected)
  const next = random(7)
  for (let round = 0; round < 200; round += 1)
    assert.deepEqual(streamed(chunks(AWKWARD_REPLY, next)), expected)
})

test("each element is returned once, as soon as it closes", () => {
  const reply = bank([choice(1), choice(2)])
  const read = createBankArrayReader()
  const seenAt: number[] = []
  for (let at = 0; at < reply.length; at += 1)
    for (const raw of read(reply[at]!)) {
      assert.equal((raw as { id: string }).id, `x${seenAt.length + 1}`)
      seenAt.push(at)
    }
  assert.deepEqual(seenAt, [
    reply.indexOf(JSON.stringify(choice(1))) + JSON.stringify(choice(1)).length - 1,
    reply.indexOf(JSON.stringify(choice(2))) + JSON.stringify(choice(2)).length - 1,
  ])
})

test("replies with no questions list yield nothing", () => {
  for (const reply of ["", "No JSON here.", '{"recaps":[]}', '{"questions":{}}', '{"questions":[]}'])
    assert.deepEqual(createBankArrayReader()(reply), [], reply)
})

test("recaps are read too, before or after the questions", () => {
  for (const reply of [AWKWARD_REPLY, bank([choice(1)])]) {
    const read = createBankArrayReader("recaps")
    assert.deepEqual([...reply].flatMap(read), RECAPS)
  }
})

test("a batch never streams more questions than the finished reply keeps", () => {
  const reply = bank(Array.from({ length: 34 }, (_, index) => choice(index + 1)))
  assert.equal(streamed([reply]).length, 30)
  assert.deepEqual(streamed([reply]), parseQuestionBank(reply).questions)
})

test("recaps are asked for before questions, so early saves can carry them", () => {
  const schema = questionBankSchema(15, { fullBatch: true }) as {
    properties: Record<string, unknown>
  }
  assert.deepEqual(Object.keys(schema.properties), ["recaps", "questions"])
  const prompt = buildQuestionBankPrompt({
    moduleTitle: "Module",
    unitTitle: "Unit",
    sources: [],
    taughtSections: [],
    weakConcepts: [],
    existingQuestions: [],
    existingConcepts: [],
    count: 15,
  })
  assert.match(prompt, /\{"recaps":\[RECAP, \.\.\.\],"questions":\[QUESTION, \.\.\.\]\}/)
})

/** A stored document in the in-memory tables. */
type Row = Record<string, unknown> & { _id: string }

/** The smallest Convex-like database the save and finish handlers use. */
function memoryDb(tables: Record<string, Row[]>) {
  let ids = 0
  const find = (id: string) => Object.values(tables).flat().find((row) => row._id === id) ?? null
  return {
    get: async (id: string) => find(id),
    insert: async (table: string, row: Record<string, unknown>) => {
      const _id = `${table}:${(ids += 1)}`
      ;(tables[table] ??= []).push({ ...row, _id })
      return _id
    },
    patch: async (id: string, fields: Record<string, unknown>) => {
      Object.assign(find(id)!, fields)
    },
    query: (table: string) => ({
      withIndex: (_index: string, range: (q: unknown) => unknown) => {
        const conditions: Array<[string, unknown]> = []
        const builder = {
          eq: (field: string, value: unknown) => {
            conditions.push([field, value])
            return builder
          },
        }
        range(builder)
        const rows = () =>
          (tables[table] ?? []).filter((row) =>
            conditions.every(([field, value]) => row[field] === value)
          )
        return { collect: async () => rows(), first: async () => rows()[0] ?? null }
      },
    }),
  }
}

/** A Convex handler called with the in-memory database. */
type Handler = (
  ctx: { db: ReturnType<typeof memoryDb> },
  args: Record<string, unknown>
) => Promise<unknown>

/** Loads the Practice mutations, resolving Convex's extensionless imports. */
async function practiceHandlers(): Promise<Record<string, Handler>> {
  type Resolve = (specifier: string, context: unknown) => { url: string }
  const { registerHooks } = (await import("node:module")) as unknown as {
    registerHooks: (hooks: {
      resolve: (specifier: string, context: unknown, next: Resolve) => { url: string }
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
    const practice = (await import("../convex/practice.ts")) as unknown as Record<
      string,
      { _handler: Handler }
    >
    return {
      "practice:saveGeneratedQuestions": practice.saveGeneratedQuestions!._handler,
      "practice:finishGeneration": practice.finishGeneration!._handler,
    }
  } finally {
    hook.deregister()
  }
}

/** A database holding one unit with a running question run. */
function unitTables(): Record<string, Row[]> {
  return {
    questionGenerations: [
      {
        _id: "run",
        projectId: "project",
        unitId: "unit",
        status: "running",
        requestedCount: 15,
        createdCount: 0,
        startedAt: Date.now(),
      },
    ],
  }
}

/** One save the run made: how many questions and recaps it carried. */
type Save = { questions: number; recaps: number }

/**
 * Runs one bank against the in-memory database.
 * @param script What the model's turn does.
 * @param save Wraps each save, to fail it before or after it is applied.
 */
async function runBank(
  script: (turn: FakeTurn) => void | Promise<void>,
  save: (apply: () => Promise<unknown>, call: number, tables: Record<string, Row[]>) => Promise<unknown> = (
    apply
  ) => apply(),
  options: Pick<QuestionBankOptions, "timeoutMs"> = {},
  engine = new FakeEngine("codex", (turn) => void script(turn))
) {
  const handlers = await practiceHandlers()
  const tables = unitTables()
  const db = memoryDb(tables)
  const saves: Save[] = []
  const client = {
    query: async (reference: never) =>
      getFunctionName(reference) === "practice:generationContext"
        ? {
            moduleTitle: "Module",
            unitTitle: "Unit",
            sources: [{ filename: "notes.md", text: "Stacks and queues." }],
            taughtSections: [],
            weakConcepts: [],
            existingQuestions: [],
            existingConcepts: [],
          }
        : null,
    mutation: async (reference: never, args: Record<string, unknown>) => {
      const name = getFunctionName(reference)
      const apply = () => handlers[name]!({ db }, args)
      if (name !== "practice:saveGeneratedQuestions") return apply()
      saves.push({
        questions: (args.questions as unknown[]).length,
        recaps: (args.recaps as unknown[] | undefined)?.length ?? 0,
      })
      return save(apply, saves.length, tables)
    },
  } as unknown as QuestionBankOptions["client"]
  await runQuestionBank("unit" as never, "run" as never, 15, {
    ...options,
    client,
    turn: {
      createEngine: () => engine,
      backgroundLimits: async () => undefined,
      codexModelCatalog: ["gpt-6.1-terra", "gpt-6-luna"].map((id) => ({
        id,
        label: id,
        reasoningEfforts: ["low", "medium", "high"],
        inputModalities: ["text"],
        isDefault: id === "gpt-6.1-terra",
      })),
    },
  })
  const items = tables.learningItems ?? []
  return {
    run: tables.questionGenerations?.[0],
    saves,
    questions: items.filter((item) => item.type !== "explain"),
    recaps: items.filter((item) => item.type === "explain"),
  }
}

/** Lets queued events and writes run. */
const tick = () => new Promise((resolve) => setImmediate(resolve))

/** Streams reply text in pieces, giving the server a turn of the loop between them. */
async function stream(turn: FakeTurn, pieces: string[]) {
  turn.push({ type: "turn.started" })
  for (const delta of pieces) {
    turn.push({ type: "text.delta", itemId: "m1", delta })
    await tick()
  }
}

/** Ends the turn with the whole reply. */
function complete(turn: FakeTurn, text: string) {
  turn.push({ type: "text.done", itemId: "m1", text })
  turn.finish({ status: "completed", text })
}

/** The stored text of the questions a finished reply would save, in order. */
function expectedQuestions(reply: string) {
  return parseQuestionBank(reply).questions.map(quizPayload).map((question) => question.question)
}

test("a streamed run saves what the finished reply would, a few at a time", async () => {
  const next = random(11)
  for (let round = 0; round < 5; round += 1) {
    let savedBeforeEnd = 0
    let calls = 0
    const result = await runBank(
      async (turn) => {
        await stream(turn, chunks(AWKWARD_REPLY, next))
        savedBeforeEnd = calls
        complete(turn, AWKWARD_REPLY)
      },
      (apply, call) => {
        calls = call
        return apply()
      }
    )
    assert.ok(savedBeforeEnd >= 1, "nothing was saved while the reply was being written")
    assert.deepEqual(result.questions.map((item) => item.question), expectedQuestions(AWKWARD_REPLY))
    const orders = result.questions.map((item) => item.order as number)
    assert.deepEqual(orders, [...orders].sort((a, b) => a - b))
    assert.equal(new Set(orders).size, orders.length)
    assert.equal(result.recaps.length, 2)
    assert.equal(result.run?.status, "completed")
    assert.equal(result.run?.createdCount, 4)
    assert.equal(result.run?.rejectedCount, parseQuestionBank(AWKWARD_REPLY).rejected)
    // This reply holds its recaps last, so only the last save can carry them.
    assert.deepEqual(result.saves.filter((save) => save.recaps).length, 1)
    assert.equal(result.saves.at(-1)?.recaps, 2)
  }
})

test("questions completed while a save is in flight go together in the next one", async () => {
  const reply = bank([1, 2, 3, 4, 5].map(choice))
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  const result = await runBank(
    async (turn) => {
      await stream(turn, chunks(reply, random(3)))
      release()
      await tick()
      complete(turn, reply)
    },
    async (apply, call) => {
      if (call === 1) await held
      return apply()
    }
  )
  assert.deepEqual(result.saves.map((save) => save.questions), [1, 4, 0])
  assert.deepEqual(result.questions.map((item) => item.question), expectedQuestions(reply))
})

test("a turn that drops or is interrupted keeps the questions it finished", async () => {
  const reply = bank(Array.from({ length: 10 }, (_, index) => choice(index + 1)))
  const cut = reply.indexOf(JSON.stringify(choice(7))) + 20
  for (const end of [
    { status: "failed", error: { kind: "connection", message: "stream closed" } },
    { status: "interrupted" },
  ] as const) {
    const result = await runBank(async (turn) => {
      await stream(turn, chunks(reply.slice(0, cut), random(5)))
      turn.finish(end)
    })
    assert.equal(result.questions.length, 6, end.status)
    assert.equal(result.run?.status, "failed")
    assert.equal(result.run?.createdCount, 6)
    assert.deepEqual(result.recaps.map((item) => item.title), RECAPS.map((recap) => recap.title))
  }
})

test("a run that stops part way has recaps only for the concepts it kept", async () => {
  const reply = bank([choice(1), choice(3), choice(2)])
  const result = await runBank(async (turn) => {
    await stream(turn, chunks(reply.slice(0, reply.indexOf(JSON.stringify(choice(2)))), random(23)))
    turn.finish({ status: "interrupted" })
  })
  assert.equal(result.questions.length, 2)
  assert.deepEqual(result.recaps.map((item) => item.title), [RECAPS[0]!.title])
  assert.equal(result.recaps[0]!.conceptId, result.questions[0]!.conceptId)
})

test("a turn that times out keeps the questions it finished", async () => {
  const reply = bank(Array.from({ length: 10 }, (_, index) => choice(index + 1)))
  const cut = reply.indexOf(JSON.stringify(choice(7))) + 20
  // The turn never ends by itself.
  const result = await runBank(
    (turn) => stream(turn, chunks(reply.slice(0, cut), random(21))),
    undefined,
    { timeoutMs: 500 }
  )
  assert.equal(result.questions.length, 6)
  assert.equal(result.run?.status, "failed")
  assert.equal(result.run?.error, "Writing questions took too long. Try again.")
})

test("a turn that drops during a save still writes what was waiting", async () => {
  const reply = bank([1, 2, 3, 4, 5, 6].map(choice))
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  const result = await runBank(
    async (turn) => {
      await stream(turn, chunks(reply, random(9)))
      turn.finish({ status: "failed", error: { kind: "connection", message: "stream closed" } })
      setImmediate(release)
    },
    async (apply, call) => {
      if (call === 1) await held
      return apply()
    }
  )
  assert.equal(result.questions.length, 6)
  assert.equal(result.run?.status, "failed")
})

test("a provider that streams no reply text saves everything once, at the end", async () => {
  const reply = bank([1, 2, 3].map(choice))
  const result = await runBank((turn) => {
    turn.push({ type: "turn.started" })
    turn.finish({ status: "completed", text: "", output: JSON.parse(reply) })
  })
  assert.deepEqual(result.saves, [{ questions: 3, recaps: 2 }])
  assert.equal(result.run?.status, "completed")
})

test("Claude Code writes the reply as text, so its questions are saved as they arrive", async () => {
  const reply = bank([1, 2, 3].map(choice))
  let savedBeforeEnd = 0
  const script = async (turn: FakeTurn) => {
    await stream(turn, chunks(reply, random(29)))
    savedBeforeEnd = calls
    complete(turn, reply)
  }
  let calls = 0
  const engine = new FakeEngine("claude", (turn) => void script(turn))
  const provider = process.env.BLITZ_REPLY_PROVIDER
  process.env.BLITZ_REPLY_PROVIDER = "claude-code"
  try {
    const result = await runBank(
      script,
      (apply, call) => {
        calls = call
        return apply()
      },
      {},
      engine
    )
    // No schema means no StructuredOutput tool: every tool is refused.
    assert.deepEqual(engine.started[0]?.claude?.disallowedTools, ["*"])
    assert.equal(engine.started[0]?.claude?.allowedTools, undefined)
    assert.ok(savedBeforeEnd >= 1, "nothing was saved while the reply was being written")
    assert.equal(result.questions.length, 3)
    assert.equal(result.run?.status, "completed")
  } finally {
    if (provider === undefined) delete process.env.BLITZ_REPLY_PROVIDER
    else process.env.BLITZ_REPLY_PROVIDER = provider
  }
})

/**
 * Runs one bank on Claude Code, scripting each ask in turn.
 * @param asks What the model does on the first ask, the second, and so on. An
 * ask beyond the list fails the test.
 */
async function runClaude(...asks: Array<(turn: FakeTurn) => void | Promise<void>>) {
  return runClaudeSaving(undefined, ...asks)
}

/** `runClaude` with a say in how each save goes, as `runBank` has. */
async function runClaudeSaving(
  save: Parameters<typeof runBank>[1],
  ...asks: Array<(turn: FakeTurn) => void | Promise<void>>
) {
  const engine = new FakeEngine("claude", (turn) => {
    const script = asks[engine.runs.length - 1]
    assert.ok(script, "asked more often than expected")
    void script(turn)
  })
  const provider = process.env.BLITZ_REPLY_PROVIDER
  process.env.BLITZ_REPLY_PROVIDER = "claude-code"
  try {
    return { ...(await runBank(() => {}, save, {}, engine)), engine }
  } finally {
    if (provider === undefined) delete process.env.BLITZ_REPLY_PROVIDER
    else process.env.BLITZ_REPLY_PROVIDER = provider
  }
}

/** A turn that streams `text` and completes with it. */
const replies = (text: string) => async (turn: FakeTurn) => {
  await stream(turn, chunks(text, random(31)))
  complete(turn, text)
}

/** A turn that answers with a schema-checked object, as Claude Code's tool does. */
const structured = (text: string) => (turn: FakeTurn) => {
  turn.push({ type: "turn.started" })
  turn.finish({ status: "completed", text: "", output: JSON.parse(text) })
}

const SEVEN = bank([1, 2, 3, 4, 5, 6, 7].map(choice))
/** `SEVEN` with a stray quote after its fifth question. */
const BROKEN_AFTER_FIVE = SEVEN.replace(JSON.stringify(choice(6)), `" oops ${JSON.stringify(choice(6))}`)

/** The number of questions an ask's prompt requested. */
function requested(run: FakeEngine["runs"][number]): number {
  const text = typeof run.input === "string" ? run.input : run.input.text
  return Number(/Write exactly (\d+) new questions/.exec(text)?.[1])
}

test("a Claude reply broken at the start is asked for again with the schema", async () => {
  const result = await runClaude(replies(`{"recaps":[" oops ${SEVEN}`), structured(SEVEN))
  assert.equal(result.engine.runs.length, 2)
  assert.equal(result.engine.started[0]?.claude?.allowedTools, undefined)
  assert.deepEqual(result.engine.started[1]?.claude?.allowedTools, ["StructuredOutput"])
  assert.equal(requested(result.engine.runs[1]!), 15)
  assert.equal(result.questions.length, 7)
  assert.equal(result.recaps.length, 2)
  assert.equal(result.run?.status, "completed")
})

test("a Claude reply broken after five asks only for the rest, without repeats", async () => {
  // The second reply repeats the five already saved.
  const result = await runClaude(replies(BROKEN_AFTER_FIVE), structured(SEVEN))
  assert.equal(requested(result.engine.runs[1]!), 10)
  assert.deepEqual(result.questions.map((item) => item.question), expectedQuestions(SEVEN))
  assert.equal(result.run?.createdCount, 7)
  assert.equal(result.run?.status, "completed")
})

test("a readable Claude reply is not asked for again, however short", async () => {
  const result = await runClaude(replies(bank([choice(1), choice(2)])))
  assert.equal(result.engine.runs.length, 1)
  assert.equal(result.questions.length, 2)
  assert.equal(result.run?.status, "completed")
})

test("a Claude reply spoiled after the whole batch is kept without asking again", async () => {
  const full = bank(Array.from({ length: 15 }, (_, index) => choice(index + 1)))
  const result = await runClaude(replies(`${full.slice(0, -1)},"}`))
  assert.equal(result.engine.runs.length, 1)
  assert.equal(result.questions.length, 15)
  assert.equal(result.run?.status, "completed")
})

test("two unreadable Claude replies fail the run and keep what the first finished", async () => {
  const result = await runClaude(replies(BROKEN_AFTER_FIVE), replies("I can't write those."))
  assert.equal(result.engine.runs.length, 2)
  assert.equal(result.questions.length, 5)
  assert.equal(result.run?.createdCount, 5)
  assert.equal(result.run?.status, "failed")
  assert.equal(result.run?.error, "The questions came back in the wrong format. Try again.")
})

test("questions two failed saves held back are saved at the end, with their recaps", async () => {
  const full = bank(Array.from({ length: 15 }, (_, index) => choice(index + 1)))
  for (const [asks, kept] of [
    // The whole batch streamed, so nothing is asked again.
    [[replies(`${full.slice(0, -1)},"}`)], 15],
    // Five streamed; the second reply repeats them.
    [[replies(BROKEN_AFTER_FIVE), structured(SEVEN)], 7],
  ] as const) {
    const result = await runClaudeSaving(
      async (apply, call) => {
        if (call <= 2) throw new Error("fetch failed")
        return apply()
      },
      ...asks
    )
    assert.equal(result.questions.length, kept)
    assert.equal(result.run?.createdCount, kept)
    assert.equal(result.recaps.length, 2)
    assert.equal(result.run?.status, "completed")
  }
})

test("held back questions and a long second reply are cut to one batch, not refused", async () => {
  const long = bank(Array.from({ length: 30 }, (_, index) => choice(index + 6)))
  const result = await runClaudeSaving(
    async (apply, call) => {
      if (call <= 2) throw new Error("fetch failed")
      return apply()
    },
    replies(BROKEN_AFTER_FIVE),
    structured(long)
  )
  assert.equal(result.run?.status, "completed")
  assert.equal(result.questions.length, 30)
  assert.ok(result.questions.some((item) => item.question === "Question 1: which is right?"))
})

test("a run whose saves all fail says so instead of finishing with nothing", async () => {
  const full = bank(Array.from({ length: 15 }, (_, index) => choice(index + 1)))
  const result = await runClaudeSaving(async () => {
    throw new Error("fetch failed")
  }, replies(`${full.slice(0, -1)},"}`))
  assert.equal(result.questions.length, 0)
  assert.equal(result.run?.status, "failed")
})

test("the second ask lists this run's own questions first", async () => {
  const result = await runClaude(replies(BROKEN_AFTER_FIVE), structured(SEVEN))
  const input = result.engine.runs[1]!.input
  const text = typeof input === "string" ? input : input.text
  assert.match(text, /existing questions:\n- Question 5: which is right\?\n- Question 4:/)
})

test("a stop during the second ask keeps what the first finished", async () => {
  const result = await runClaude(replies(BROKEN_AFTER_FIVE), (turn) => {
    turn.push({ type: "turn.started" })
    turn.finish({ status: "interrupted" })
  })
  assert.equal(result.questions.length, 5)
  assert.equal(result.run?.status, "failed")
})

test("a Claude turn that hits a limit, drops or is stopped is not asked for again", async () => {
  for (const end of [
    { status: "failed", error: { kind: "usage-limit", message: "usage limit reached" } },
    { status: "failed", error: { kind: "limit", message: "budget exceeded" } },
    { status: "failed", error: { kind: "auth", message: "signed out" } },
    { status: "failed", error: { kind: "connection", message: "stream closed" } },
    { status: "interrupted" },
  ] as const) {
    const result = await runClaude(async (turn) => {
      await stream(turn, chunks(SEVEN.slice(0, 200), random(37)))
      turn.finish(end)
    })
    assert.equal(result.engine.runs.length, 1, "error" in end ? end.error?.kind : end.status)
    assert.equal(result.run?.status, "failed")
  }
})

test("a failed early save loses and repeats nothing, whether or not it was applied", async () => {
  const reply = bank([1, 2, 3, 4].map(choice))
  for (const applied of [false, true]) {
    const result = await runBank(
      async (turn) => {
        await stream(turn, chunks(reply, random(13)))
        complete(turn, reply)
      },
      async (apply, call) => {
        if (call > 1) return apply()
        if (applied) await apply()
        throw new Error("fetch failed")
      }
    )
    assert.deepEqual(result.questions.map((item) => item.question), expectedQuestions(reply))
    assert.equal(result.run?.createdCount, 4, `applied: ${applied}`)
    assert.equal(result.recaps.length, 2)
    assert.equal(result.run?.status, "completed")
    // Early saving stops at the first failure.
    assert.equal(result.saves.length, 2)
  }
})

test("a run deleted or finished between saves gets nothing more", async () => {
  const reply = bank([1, 2, 3, 4].map(choice))
  for (const change of ["delete", "finish"]) {
    const result = await runBank(
      async (turn) => {
        await stream(turn, chunks(reply, random(17)))
        complete(turn, reply)
      },
      async (apply, call, tables) => {
        const saved = await apply()
        if (call === 1) {
          if (change === "delete") tables.questionGenerations = []
          else tables.questionGenerations![0]!.status = "failed"
        }
        return saved
      }
    )
    assert.equal(result.questions.length, 1, change)
  }
})

test("one run never holds more than 30 questions, however many saves", async () => {
  const handlers = await practiceHandlers()
  const tables = unitTables()
  const db = memoryDb(tables)
  const all = parseQuestionBank(bank(Array.from({ length: 30 }, (_, index) => choice(index + 1))))
    .questions.map(quizPayload)
  const more = parseQuestionBank(bank([choice(31)])).questions.map(quizPayload)
  const save = (questions: typeof all) =>
    handlers["practice:saveGeneratedQuestions"]!(
      { db },
      { generationId: "run", rejectedCount: 1, questions }
    )
  await save(all.slice(0, 20))
  await save(all.slice(20))
  await save(more)
  assert.equal(tables.learningItems?.length, 30)
  assert.equal(tables.questionGenerations?.[0]?.createdCount, 30)
  assert.equal(tables.questionGenerations?.[0]?.rejectedCount, 3)
})
