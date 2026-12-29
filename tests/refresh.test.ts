/**
 * Covers refresher decks: reading the taught lesson out of a Teach session,
 * the deck prompt, and checking a deck reply against the lesson before it is
 * saved.
 */

import assert from "node:assert/strict"
import test from "node:test"

import type { ChatCitation } from "../lib/citations.ts"
import {
  buildRefreshPrompt,
  MAX_CARDS_PER_SECTION,
  parseRefreshDeck,
  plainLessonText,
  readTaughtLesson,
  refreshDeckSchema,
  refreshLessonKey,
  withoutCitationLabels,
  type RefreshLessonMessage,
} from "../lib/refresh.ts"
import type { TeachOutline } from "../lib/teach.ts"

const outline: TeachOutline = {
  title: "Week 8: Timing and clocking",
  sections: [
    { id: "s1", title: "Clock timing", concepts: ["Task time", "Setup and hold time"] },
    { id: "s2", title: "Synchronisers", concepts: ["Metastability"] },
    { id: "s3", title: "Pipelining", concepts: ["Pipeline stages"] },
  ],
}

const citation: ChatCitation = {
  id: "c1",
  filename: "timing.pdf",
  label: "Page 4",
  text: "Task time is the clock period multiplied by the number of cycles.",
  startOffset: 0,
  endOffset: 66,
  page: 4,
}

let clock = 0

/** Builds a saved Teach message with sensible defaults. */
function message(
  id: string,
  role: "user" | "assistant",
  content: string,
  overrides: Partial<RefreshLessonMessage> = {}
): RefreshLessonMessage {
  clock += 1
  return {
    id,
    role,
    status: "completed",
    content,
    clientMessageId: null,
    replacesMessageId: null,
    redoSectionId: null,
    createdAt: clock,
    citations: [],
    ...overrides,
  }
}

const quiz = '```quiz\n{"id":"q1","concept":"Task time","type":"true-false","question":"?","answer":true}\n```'

/** A lesson with an outline reply, a follow-up answer, a section redone in place and a recap. */
function lessonMessages(): RefreshLessonMessage[] {
  return [
    message("u0", "user", "Teach me"),
    message("a0", "assistant", '```outline\n{"title":"Week 8","sections":[]}\n```\n\nHere is the plan.'),
    message("u1", "user", "Start"),
    message(
      "a1",
      "assistant",
      `\`\`\`section\ns1\n\`\`\`\n\n## Task time\n\nTask time is the clock period times the number of cycles [Page 4](citation:c1).\n\nAt 2 ns per cycle, 12 cycles take 24 ns.\n\n${quiz}`,
      { citations: [citation] }
    ),
    message("u2", "user", "Why can't the clock be shorter?"),
    message("a2", "assistant", "Because the slowest path must finish inside one cycle."),
    message("u3", "user", "Next"),
    message("a3", "assistant", "```section\ns2\n```\n\nAn old explanation of metastability."),
    message("u4", "user", "Teach it again", { clientMessageId: "redo" }),
    message("a4", "assistant", "```section\ns2\n```\n\nA flip-flop sampling a changing input can hang between 0 and 1.", {
      replacesMessageId: "a3",
      redoSectionId: "s2",
      clientMessageId: "redo",
    }),
    message("u5", "user", "Finish"),
    message("a5", "assistant", "```section\ndone\n```\n\nRecap: everything above."),
    message("u6", "user", "One more question"),
    message("a6", "assistant", "An answer after the recap."),
  ]
}

test("reads taught sections in outline order, with follow-ups and redos in place", () => {
  const messages = lessonMessages()
  const lesson = readTaughtLesson(outline, messages)
  assert.deepEqual(
    lesson.sections.map((section) => section.id),
    ["s1", "s2"],
    "a section never taught is left out"
  )
  const [s1, s2] = lesson.sections
  assert.deepEqual(
    s1.paragraphs.map((paragraph) => [paragraph.number, paragraph.messageId]),
    [
      [1, "a1"],
      [2, "a1"],
      [3, "a2"],
    ]
  )
  assert.match(s1.paragraphs[0].markdown, /^## Task time\n\nTask time is/, "a heading joins the next block")
  assert.ok(
    s1.paragraphs.every((paragraph) => !paragraph.markdown.includes("```")),
    "markers and quick checks are dropped"
  )
  assert.equal(s2.paragraphs.length, 1)
  assert.match(s2.paragraphs[0].markdown, /hang between 0 and 1/, "the redo replaces the original")
  assert.deepEqual(lesson.citations.a1, [citation])
  assert.ok(
    !JSON.stringify(lesson).includes("after the recap") && !JSON.stringify(lesson).includes("Recap:"),
    "the recap and anything after it are not lesson text"
  )
  assert.equal(
    lesson.lessonAt,
    messages.find((entry) => entry.id === "a4")!.createdAt,
    "the newest lesson reply dates the lesson, not the recap or later answers"
  )
})

test("ignores a reply still being written", () => {
  const messages = lessonMessages()
  messages.push(message("a7", "assistant", "```section\ns3\n```\n\nPipelines overlap", { status: "running" }))
  const lesson = readTaughtLesson(outline, messages)
  assert.ok(!lesson.sections.some((section) => section.id === "s3"))
})

/** Appends a request to teach section s1 again and the tutor's redo, with the given status. */
function withRedo(status: "running" | "completed" | "failed"): RefreshLessonMessage[] {
  return [
    ...lessonMessages(),
    message("u8", "user", "Teach it again", { clientMessageId: "redo-s1" }),
    message("a8", "assistant", "```section\ns1\n```\n\nA clearer take on task time.", {
      status,
      replacesMessageId: "a1",
      redoSectionId: "s1",
      clientMessageId: "redo-s1",
    }),
  ]
}

test("keeps a section's earlier teaching until a redo of it finishes", () => {
  const original = readTaughtLesson(outline, lessonMessages()).sections[0]
  for (const status of ["running", "failed"] as const) {
    const section = readTaughtLesson(outline, withRedo(status)).sections[0]
    assert.equal(section.id, "s1", `a ${status} redo leaves the section in the lesson`)
    assert.deepEqual(
      section.paragraphs.map((paragraph) => paragraph.markdown),
      original.paragraphs.map((paragraph) => paragraph.markdown),
      `a ${status} redo leaves the original in place`
    )
  }
  const redone = readTaughtLesson(outline, withRedo("completed")).sections[0]
  assert.match(redone.paragraphs[0].markdown, /clearer take/, "a finished redo takes the section's place")
})

test("leaves out a redo that taught another section, as Teach does", () => {
  const messages = [
    ...lessonMessages(),
    message("u8", "user", "Teach it again", { clientMessageId: "redo-s1" }),
    message("a8", "assistant", "```section\ns2\n```\n\nOff course: synchronisers again.", {
      replacesMessageId: "a1",
      redoSectionId: "s1",
      clientMessageId: "redo-s1",
    }),
  ]
  const lesson = readTaughtLesson(outline, messages)
  const s2 = lesson.sections.find((section) => section.id === "s2")!
  assert.match(s2.paragraphs[0].markdown, /hang between 0 and 1/, "the real s2 teaching stays")
  assert.ok(!JSON.stringify(lesson).includes("Off course"))
  assert.equal(refreshLessonKey(outline, messages), refreshLessonKey(outline, lessonMessages()))
})

test("keeps a stopped redo whose original was rewound away", () => {
  const messages = withRedo("failed").filter((entry) => entry.id !== "a1")
  const s1 = readTaughtLesson(outline, messages).sections.find((section) => section.id === "s1")!
  assert.match(s1.paragraphs[0].markdown, /clearer take/, "with nothing to fall back on, the partial redo is the lesson")
})

test("changes the lesson key when a stopped reply is continued", () => {
  const messages = lessonMessages()
  const continued = messages.map((entry) =>
    entry.id === "a4" ? { ...entry, content: `${entry.content} It settles to one value eventually.` } : entry
  )
  assert.notEqual(refreshLessonKey(outline, continued), refreshLessonKey(outline, messages))
})

test("starts a section over when a lesson update teaches it again", () => {
  const messages = [
    ...lessonMessages().slice(0, 6),
    message("u9", "user", "Next"),
    message("a9", "assistant", "```section\ns1\n```\n\nUpdated: task time also counts stall cycles."),
  ]
  const s1 = readTaughtLesson(outline, messages).sections.find((section) => section.id === "s1")!
  assert.deepEqual(
    s1.paragraphs.map((paragraph) => paragraph.markdown),
    ["Updated: task time also counts stall cycles."],
    "the superseded explanation and its follow-ups are left out"
  )
})

test("changes the lesson key only when the lesson a deck reads changes", () => {
  const key = refreshLessonKey(outline, lessonMessages())
  assert.equal(refreshLessonKey(outline, lessonMessages()), key, "the same lesson gives the same key")
  assert.equal(refreshLessonKey(outline, withRedo("running")), key, "a redo being written changes nothing yet")
  assert.equal(refreshLessonKey(outline, withRedo("failed")), key, "a stopped redo changes nothing")
  assert.notEqual(
    refreshLessonKey(outline, withRedo("completed")),
    key,
    "a finished redo changes the key, whatever its creation time"
  )
  const afterRecap = [...lessonMessages(), message("a9", "assistant", "Another answer after the recap.")]
  assert.equal(refreshLessonKey(outline, afterRecap), key, "replies after the recap are not lesson")
})

test("puts numbered lesson paragraphs and concept names in the prompt, without citation targets", () => {
  const lesson = readTaughtLesson(outline, lessonMessages())
  const prompt = buildRefreshPrompt({ moduleTitle: "Processor design", unitTitle: "Week 8", lesson })
  assert.match(prompt, /SECTION s1: Clock timing/)
  assert.match(prompt, /Concepts: Task time; Setup and hold time/)
  assert.match(prompt, /\[P1\] ## Task time/)
  assert.match(prompt, /number of cycles\./, "a location label is dropped")
  assert.ok(!prompt.includes("citation:c1"))
  assert.match(prompt, /LESSON BEGIN[\s\S]*LESSON END/)
})

test("asks for a non-empty card list in strict shape", () => {
  const schema = refreshDeckSchema() as {
    properties: { cards: { minItems: number; items: { required: string[] } } }
  }
  assert.equal(schema.properties.cards.minItems, 1)
  assert.deepEqual(schema.properties.cards.items.required, [
    "section",
    "concept",
    "front",
    "idea",
    "example",
    "fromLesson",
    "watchOut",
    "paragraphs",
  ])
})

/** Builds a reply card with sensible defaults. */
function card(overrides: Record<string, unknown> = {}) {
  return {
    section: "s1",
    concept: "Task time",
    front: "Task time",
    idea: "Task time is the clock period times the number of cycles.",
    example: "2 ns × 12 cycles = 24 ns",
    fromLesson: null,
    watchOut: null,
    paragraphs: [1, 2],
    ...overrides,
  }
}

test("builds each card's lesson passage from its own section's paragraphs", () => {
  const lesson = readTaughtLesson(outline, lessonMessages())
  const { deck, rejected } = parseRefreshDeck(
    JSON.stringify({
      intro: { lede: "Timing then synchronisers.", thread: "What limits clock speed?" },
      sections: [
        { id: "s2", why: "Signals from other clocks." },
        { id: "s1", why: "What sets the clock." },
        { id: "s9", why: "Unknown." },
      ],
      cards: [
        card({ section: "s2", concept: "Metastability", front: "Metastability", paragraphs: [4] }),
        card(),
        card({ front: "Slowest path", paragraphs: [3] }),
      ],
    }),
    lesson
  )
  assert.equal(rejected, 0)
  assert.deepEqual(
    deck.sections,
    [
      { id: "s1", title: "Clock timing", why: "What sets the clock." },
      { id: "s2", title: "Synchronisers", why: "Signals from other clocks." },
    ],
    "parts keep the lesson's order and titles"
  )
  assert.deepEqual(
    deck.cards.map((entry) => entry.front),
    ["Task time", "Slowest path", "Metastability"],
    "cards follow the lesson's order"
  )
  const [taskTime, slowest] = deck.cards
  assert.match(taskTime.passage, /^## Task time[\s\S]*24 ns\.$/)
  assert.deepEqual(taskTime.citations, [citation], "links in the passage keep their citations")
  assert.deepEqual(slowest.citations, [], "a passage without links carries none")
  assert.equal(taskTime.example, "2 ns × 12 cycles = 24 ns")
  assert.ok(!("watchOut" in taskTime), "a null field is left out")
})

test("drops cards that point outside their section, repeat a front, or lack text", () => {
  const lesson = readTaughtLesson(outline, lessonMessages())
  const { deck, rejected } = parseRefreshDeck(
    {
      text: "no json here",
      output: {
        intro: { lede: "", thread: "" },
        sections: [],
        cards: [
          card(),
          card({ front: "  task   TIME " }),
          card({ front: "Wrong section", paragraphs: [4] }),
          card({ front: "Unknown section", section: "s3" }),
          card({ front: "", idea: "No front" }),
          card({ front: "No idea", idea: "  " }),
          card({ front: "No paragraphs", paragraphs: [] }),
          "not a card",
        ],
      },
    },
    lesson
  )
  assert.deepEqual(
    deck.cards.map((entry) => entry.front),
    ["Task time"]
  )
  assert.equal(rejected, 7)
  assert.deepEqual(deck.sections, [{ id: "s1", title: "Clock timing", why: "" }])
})

test("keeps only paragraphs from the first cited reply in one passage", () => {
  const lesson = readTaughtLesson(outline, lessonMessages())
  const { deck } = parseRefreshDeck(JSON.stringify({ cards: [card({ paragraphs: [3, 1] })] }), lesson)
  assert.match(deck.cards[0].passage, /^## Task time/)
  assert.ok(!deck.cards[0].passage.includes("slowest path"), "a paragraph from another reply is left out")
})

test("fills a passage between its cited paragraphs and finishes a sentence ending in a colon", () => {
  const messages = [
    message("u1", "user", "Start"),
    message(
      "a1",
      "assistant",
      "```section\ns1\n```\n\nIf a task takes $N$ cycles, then:\n\n$$t = N \\times T$$\n\nAt 2 ns per cycle, 12 cycles take 24 ns.\n\nShorter cycles can need more of them.\n\nAn unrelated aside."
    ),
  ]
  const lesson = readTaughtLesson(outline, messages)
  const { deck } = parseRefreshDeck(
    JSON.stringify({
      cards: [
        card({ paragraphs: [3, 1] }),
        card({ front: "Colon", paragraphs: [1] }),
        card({ front: "Last", paragraphs: [4] }),
      ],
    }),
    lesson
  )
  const [between, colon, last] = deck.cards.map((entry) => entry.passage)
  assert.equal(
    between,
    "If a task takes $N$ cycles, then:\n\n$$t = N \\times T$$\n\nAt 2 ns per cycle, 12 cycles take 24 ns.",
    "the formula between two cited paragraphs is kept"
  )
  assert.equal(colon, "If a task takes $N$ cycles, then:\n\n$$t = N \\times T$$", "a colon pulls in the next block")
  assert.equal(last, "Shorter cycles can need more of them.")
})

test("uses only the cited paragraphs when the run between them is too long", () => {
  const long = (word: string) => `${word} `.repeat(660).trim()
  const messages = [
    message("u1", "user", "Start"),
    message(
      "a1",
      "assistant",
      `\`\`\`section\ns1\n\`\`\`\n\nTask time is cycles times period.\n\n${long("alpha")}\n\n${long("beta")}\n\nSo a shorter period can need more cycles.`
    ),
  ]
  const lesson = readTaughtLesson(outline, messages)
  const { deck } = parseRefreshDeck(JSON.stringify({ cards: [card({ paragraphs: [1, 4] })] }), lesson)
  assert.equal(
    deck.cards[0].passage,
    "Task time is cycles times period.\n\nSo a shorter period can need more cycles.",
    "both cited paragraphs survive; the long ones between them are left out"
  )
  const pair = [
    message("u1", "user", "Start"),
    message("a1", "assistant", `\`\`\`section\ns1\n\`\`\`\n\n${long("gamma")}\n\n${long("delta")}`),
  ]
  const { deck: big } = parseRefreshDeck(
    JSON.stringify({ cards: [card({ paragraphs: [1, 2] })] }),
    readTaughtLesson(outline, pair)
  )
  assert.ok(
    big.cards[0].passage.includes("gamma") && big.cards[0].passage.includes("delta"),
    "cited blocks are kept even when together they pass the cap"
  )
})

test("keeps a quoted lesson line only when the lesson says it", () => {
  const lesson = readTaughtLesson(outline, lessonMessages())
  const { deck } = parseRefreshDeck(
    JSON.stringify({
      cards: [
        card({ fromLesson: "Task time is the clock period times the number of cycles (Page 4)." }),
        card({ front: "Real quote", fromLesson: "task time is the clock period times the number of cycles" }),
        card({ front: "Made up", fromLesson: "Task time is always measured in microseconds by convention." }),
        card({ front: "Too short", fromLesson: "Task time" }),
      ],
    }),
    lesson
  )
  assert.deepEqual(
    deck.cards.map((entry) => entry.fromLesson ?? null),
    [null, "task time is the clock period times the number of cycles", null, null]
  )
})

test("caps the cards in one part", () => {
  const lesson = readTaughtLesson(outline, lessonMessages())
  const cards = Array.from({ length: MAX_CARDS_PER_SECTION + 2 }, (_, index) => card({ front: `Card ${index}` }))
  const { deck, rejected } = parseRefreshDeck(JSON.stringify({ cards }), lesson)
  assert.equal(deck.cards.length, MAX_CARDS_PER_SECTION)
  assert.equal(rejected, 2)
})

test("fails a reply with no usable cards", () => {
  const lesson = readTaughtLesson(outline, lessonMessages())
  assert.throws(() => parseRefreshDeck('{"cards":[]}', lesson), /No valid cards/)
  assert.throws(() => parseRefreshDeck('{"intro":{}}', lesson), /no cards list/)
  assert.throws(() => parseRefreshDeck("nothing", lesson), /no JSON/)
})

test("drops citation labels but keeps prose a citation link wraps", () => {
  assert.equal(
    withoutCitationLabels(
      "Cycles add up [Page 4](citation:c1). [the clock period times cycles](citation:c1) gives task time.",
      [citation]
    ),
    "Cycles add up. the clock period times cycles gives task time."
  )
  assert.equal(
    withoutCitationLabels("Cycles add up [Page 4](citation:c1) [Page 4](citation:c1), then stop.", [citation]),
    "Cycles add up, then stop.",
    "chips in a row leave no spaces behind"
  )
  const css = "Links differ [Page 4](citation:c1).\n\n```css\na :hover {}\n```"
  assert.equal(
    withoutCitationLabels(css, [citation]),
    "Links differ.\n\n```css\na :hover {}\n```",
    "spaces that no chip left behind are the lesson's own"
  )
})

test("an endless heading can't crowd out the code block it introduces", () => {
  const code = `\`\`\`js\n${"x".repeat(1_000)}\n\`\`\``
  const messages = [message("a1", "assistant", `\`\`\`section\ns1\n\`\`\`\n\n## ${"h".repeat(50_000)}\n\n${code}`)]
  const [block] = readTaughtLesson(outline, messages).sections[0].paragraphs
  assert.ok(block.markdown.length < 1_500, `${block.markdown.length} characters`)
  assert.ok(block.markdown.endsWith(code))
})

test("matches a lesson line copied without its citation label", () => {
  const lesson = readTaughtLesson(outline, lessonMessages())
  const { deck } = parseRefreshDeck(
    JSON.stringify({
      cards: [card({ fromLesson: "Task time is the clock period times the number of cycles." })],
    }),
    lesson
  )
  assert.equal(deck.cards[0].fromLesson, "Task time is the clock period times the number of cycles.")
})

test("compares lesson text without links, emphasis, case or typographic marks", () => {
  assert.equal(
    plainLessonText("**Setup** time — the input’s [Page 2](citation:x) `D`\n  value"),
    "setup time - the input's page 2 d value"
  )
  assert.equal(plainLessonText("Use `time*cycles` or time*cycles in snake_case"), "use time*cycles or time*cycles in snake_case")
  assert.notEqual(plainLessonText("`time*cycles`"), plainLessonText("timecycles"), "an operator cannot be dropped")
  assert.equal(plainLessonText("``x```y``"), "x```y", "a longer backtick run inside a code span is code")
})

test("a long heading or paragraph is cut between characters", () => {
  // Two offsets one code unit apart, so one of them puts each cut inside an emoji.
  for (const offset of ["", "x"]) {
    const text = offset + "😀".repeat(3_000)
    const lesson = readTaughtLesson(outline, [
      message("a1", "assistant", `\`\`\`section\ns1\n\`\`\`\n\n# ${text}\n\n${text}\n\n${text}`),
    ])
    const paragraphs = lesson.sections[0]?.paragraphs ?? []
    assert.equal(paragraphs.length, 2)
    assert.ok(paragraphs.every(({ markdown }) => markdown.length < text.length && markdown.isWellFormed()))
  }
})
