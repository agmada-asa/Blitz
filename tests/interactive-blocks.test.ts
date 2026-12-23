/** Checks the interactive Markdown block protocol: parsing, normalization, discovery, and summaries. */
import assert from "node:assert/strict"
import { test } from "node:test"
import { lexer, type Tokens } from "marked"
import {
  buildVizDocument,
  findQuizBlocks,
  gradeQuizAnswer,
  INTERACTIVE_BLOCK_LANGUAGES,
  INTERACTIVE_BLOCKS_PROMPT,
  interactiveBlockSpeechText,
  isClosedCodeFence,
  isInteractiveBlockLanguage,
  parseInteractiveBlock,
  VIZ_CONTENT_SECURITY_POLICY,
  type InteractiveBlock,
  type QuizBlock,
} from "../lib/interactive-blocks.ts"
import { VIZ_FONT_DATA_URL } from "../lib/viz-font.ts"

/** Builds a valid single-choice quiz body, letting each test override one field. */
function quiz(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    id: "q1",
    concept: "Karatsuba multiplication",
    type: "single-choice",
    question: "How many recursive multiplications does Karatsuba use?",
    options: ["2", "3", "4"],
    answer: 1,
    explanation: "Three products recover the middle term.",
    ...overrides,
  })
}

/** Parses a block that must be valid and returns it, failing with the parser error otherwise. */
function valid(info: string, source: string): InteractiveBlock {
  const parsed = parseInteractiveBlock(info, source)
  assert.ok(parsed.ok, parsed.ok ? "" : parsed.error)
  return parsed.block
}

/** Asserts that a block is rejected with an error message. */
function invalid(info: string, source: string): string {
  const parsed = parseInteractiveBlock(info, source)
  assert.equal(parsed.ok, false)
  return parsed.ok ? "" : parsed.error
}

test("recognizes only the six interactive languages", () => {
  assert.deepEqual(
    [...INTERACTIVE_BLOCK_LANGUAGES],
    ["quiz", "steps", "graph", "viz", "followups", "lab"]
  )
  for (const language of INTERACTIVE_BLOCK_LANGUAGES)
    assert.equal(isInteractiveBlockLanguage(language), true)
  assert.equal(isInteractiveBlockLanguage("mermaid"), false)
  assert.equal(isInteractiveBlockLanguage(""), false)
  assert.match(invalid("python", "print(1)"), /not an interactive block/)
})

test("normalizes single-choice options to letter ids and accepts a one-element answer array", () => {
  const block = valid("quiz", quiz({ options: ["  2 ", "3", "4"] })) as QuizBlock
  // Options are shown shuffled, but ids keep the written order.
  assert.deepEqual(
    { ...block, options: [...block.options].sort((left, right) => left.id.localeCompare(right.id)) },
    {
      kind: "quiz",
      id: "q1",
      concept: "Karatsuba multiplication",
      type: "single-choice",
      question: "How many recursive multiplications does Karatsuba use?",
      options: [
        { id: "a", text: "2" },
        { id: "b", text: "3" },
        { id: "c", text: "4" },
      ],
      correctOptionIds: ["b"],
      explanation: "Three products recover the middle term.",
    }
  )
  const arrayAnswer = valid("quiz", quiz({ answer: [2] })) as QuizBlock
  assert.deepEqual(arrayAnswer.correctOptionIds, ["c"])
  // Language matching ignores case and a quiz ignores any trailing title.
  assert.equal(valid("Quiz extra words", quiz()).kind, "quiz")
})

test("shuffles choice options so a correct answer written first is not always shown first", () => {
  const positions = new Map<number, number>()
  for (let number = 0; number < 200; number += 1) {
    const block = valid(
      "quiz",
      quiz({
        id: `q${number}`,
        question: `Question ${number}?`,
        options: [`right ${number}`, `wrong a ${number}`, `wrong b ${number}`, `wrong c ${number}`],
        answer: 0,
      })
    ) as QuizBlock
    const shown = block.options.findIndex((option) => option.id === block.correctOptionIds[0])
    positions.set(shown, (positions.get(shown) ?? 0) + 1)
  }
  // Every position is used and none dominates (a uniform spread puts about 50 in each).
  assert.equal(positions.size, 4)
  for (const count of positions.values()) assert.ok(count > 20 && count < 90, `${count} of 200`)

  // The order is stable across parses and does not depend on the order options arrive in.
  const first = valid("quiz", quiz({ options: ["A", "B", "C", "D"], answer: 2 })) as QuizBlock
  const again = valid("quiz", quiz({ options: ["A", "B", "C", "D"], answer: 2 })) as QuizBlock
  const reordered = valid("quiz", quiz({ options: ["D", "C", "B", "A"], answer: 1 })) as QuizBlock
  assert.deepEqual(first.options, again.options)
  assert.deepEqual(
    first.options.map((option) => option.text),
    reordered.options.map((option) => option.text)
  )
  assert.equal(gradeQuizAnswer(first, first.correctOptionIds), true)
  assert.equal(gradeQuizAnswer(reordered, reordered.correctOptionIds), true)
  const textOf = (block: QuizBlock) => block.options.find((option) => option.id === block.correctOptionIds[0])?.text
  assert.equal(textOf(first), "C")
  assert.equal(textOf(reordered), "C")
})

test("normalizes true-false questions to fixed options and ignores supplied options", () => {
  const block = valid(
    "quiz",
    quiz({ type: "true-false", options: ["Yes", "No"], answer: false })
  ) as QuizBlock
  assert.deepEqual(block.options, [
    { id: "true", text: "True" },
    { id: "false", text: "False" },
  ])
  assert.deepEqual(block.correctOptionIds, ["false"])
  assert.match(
    invalid("quiz", quiz({ type: "true-false", answer: "true" })),
    /true or false/
  )
})

test("enforces multiple-answer rules", () => {
  const options = ["A", "B", "C", "D"]
  const block = valid(
    "quiz",
    quiz({ type: "multiple-answer", options, answer: [3, 0] })
  ) as QuizBlock
  assert.deepEqual(block.correctOptionIds, ["a", "d"])

  for (const answer of [[1], [0, 1, 2, 3], [0, 0], [0, 4], [0, 1.5], 1])
    invalid("quiz", quiz({ type: "multiple-answer", options, answer }))
})

test("rejects invalid quiz fields", () => {
  invalid("quiz", "{not json")
  invalid("quiz", "[]")
  invalid("quiz", quiz({ id: "has space" }))
  invalid("quiz", quiz({ id: "x".repeat(65) }))
  invalid("quiz", quiz({ id: undefined }))
  invalid("quiz", quiz({ concept: "   " }))
  invalid("quiz", quiz({ concept: "c".repeat(121) }))
  invalid("quiz", quiz({ question: "q".repeat(1001) }))
  invalid("quiz", quiz({ explanation: "e".repeat(2001) }))
  // A missing explanation keeps the question; it simply shows none after answering.
  assert.equal((valid("quiz", quiz({ explanation: undefined })) as QuizBlock).explanation, "")
  invalid("quiz", quiz({ type: "essay" }))
  invalid("quiz", quiz({ options: ["only one"], answer: 0 }))
  invalid("quiz", quiz({ options: ["1", "2", "3", "4", "5", "6", "7"] }))
  invalid("quiz", quiz({ options: ["same", " same "] }))
  invalid("quiz", quiz({ options: ["ok", 2] }))
  invalid("quiz", quiz({ options: undefined }))
  invalid("quiz", quiz({ answer: 3 }))
  invalid("quiz", quiz({ answer: -1 }))
  invalid("quiz", quiz({ answer: [0, 1] }))
  assert.match(invalid("quiz", quiz({ answer: "1" })), /^Invalid quiz block:/)
})

test("parses steps with an info string title and optional step titles", () => {
  const block = valid(
    "steps   Solving   a linear equation ",
    JSON.stringify({
      steps: [
        { title: "Isolate", body: "Subtract 3: $2x = 8$." },
        { title: "  ", body: "Divide by 2." },
      ],
    })
  )
  assert.deepEqual(block, {
    kind: "steps",
    title: "Solving a linear equation",
    steps: [
      { title: "Isolate", body: "Subtract 3: $2x = 8$." },
      { body: "Divide by 2." },
    ],
  })
  assert.equal("title" in valid("steps", '{"steps":[{"body":"x"}]}'), false)
})

test("rejects invalid steps", () => {
  invalid("steps", '{"steps":[]}')
  invalid("steps", '[{"body":"x"}]')
  invalid("steps", '{"steps":[{"title":"No body"}]}')
  invalid("steps", JSON.stringify({ steps: [{ body: "b".repeat(4001) }] }))
  invalid(
    "steps",
    JSON.stringify({ steps: Array.from({ length: 13 }, () => ({ body: "x" })) })
  )
  invalid("steps", '{"steps":[{"body":"x","title":4}]}')
})

test("parses viz HTML with a title and enforces size limits", () => {
  assert.deepEqual(valid("viz Recursion tree", "\n<svg></svg>\n"), {
    kind: "viz",
    title: "Recursion tree",
    html: "<svg></svg>",
  })
  assert.deepEqual(valid("viz", "<canvas></canvas>"), {
    kind: "viz",
    html: "<canvas></canvas>",
  })
  invalid("viz", "   \n")
  invalid("viz", "x".repeat(60_001))
})

test("parses graphs, filling defaults and clamping slider starts", () => {
  assert.deepEqual(
    valid(
      "graph Growth rates",
      JSON.stringify({
        x: { label: "n", min: 1, max: 32 },
        functions: [
          { label: "n log n", expr: "x*log2(x)" },
          "x^2/k",
          { expr: "x", dashed: true },
        ],
        params: [{ name: "k", min: 1, max: 10, value: 40 }],
      })
    ),
    {
      kind: "graph",
      title: "Growth rates",
      x: { label: "n", min: 1, max: 32 },
      y: {},
      functions: [
        { label: "n log n", expr: "x*log2(x)", dashed: false },
        { label: "x^2/k", expr: "x^2/k", dashed: false },
        { label: "x", expr: "x", dashed: true },
      ],
      points: [],
      params: [{ name: "k", label: "k", min: 1, max: 10, step: 0.09, value: 10 }],
    }
  )
})

test("fits a points-only graph's x range to its data", () => {
  const block = valid(
    "graph",
    '{"y":{"label":"ms","min":0},"points":[{"label":"Run time","data":[[2,5],[8,9]],"line":true}]}'
  )
  assert.equal(block.kind, "graph")
  if (block.kind !== "graph") return
  assert.ok(Math.abs(block.x.min - 1.76) < 1e-9 && Math.abs(block.x.max - 8.24) < 1e-9)
  assert.deepEqual(block.y, { label: "ms", min: 0 })
  assert.deepEqual(block.points[0], {
    label: "Run time",
    data: [
      [2, 5],
      [8, 9],
    ],
    line: true,
  })
})

test("rejects graphs a renderer could not draw", () => {
  assert.match(invalid("graph", "{}"), /at least one function/)
  assert.match(
    invalid("graph", '{"functions":["x"]}'),
    /x.min and x.max are required/
  )
  assert.match(
    invalid("graph", '{"x":{"min":0,"max":1},"functions":["2x"]}'),
    /write multiplication with \*/
  )
  assert.match(
    invalid("graph", '{"x":{"min":0,"max":1},"functions":["a*x"]}'),
    /unknown name "a"/
  )
  assert.match(
    invalid("graph", '{"x":{"min":0,"max":1},"functions":["alert(1)"]}'),
    /unknown function "alert"/
  )
  invalid("graph", '{"x":{"min":1,"max":1},"functions":["x"]}')
  invalid("graph", '{"x":{"min":0,"max":1},"y":{"min":2,"max":1},"functions":["x"]}')
  invalid("graph", '{"x":{"min":0,"max":1},"functions":["x"],"params":[{"name":"x","min":0,"max":1}]}')
  invalid("graph", '{"x":{"min":0,"max":1},"functions":["x"],"params":[{"name":"sin","min":0,"max":1}]}')
  invalid("graph", '{"x":{"min":0,"max":1},"functions":["x"],"params":[{"name":"k","min":1,"max":0}]}')
  invalid("graph", '{"points":[{"data":[[1,"2"]]}]}')
  invalid("graph", '{"points":[{"data":[]}]}')
  invalid(
    "graph",
    JSON.stringify({ x: { min: 0, max: 1 }, functions: Array(7).fill("x") })
  )
})

test("parses follow-ups and rejects invalid lists", () => {
  assert.deepEqual(valid("followups", '[" Why? ","Show another example"]'), {
    kind: "followups",
    items: ["Why?", "Show another example"],
  })
  invalid("followups", "[]")
  invalid("followups", '["1","2","3","4","5"]')
  invalid("followups", JSON.stringify(["x".repeat(121)]))
  invalid("followups", '[""]')
  invalid("followups", '{"items":["Why?"]}')
  invalid("followups", "[1]")
})

test("finds valid quizzes in order, skipping invalid blocks and duplicate ids", () => {
  const markdown = [
    "# Karatsuba",
    "",
    "Splitting each number in half gives four products.",
    "",
    "```quiz",
    quiz({ id: "split" }),
    "```",
    "",
    "```steps Worked example",
    '{"steps":[{"body":"Multiply 12 by 34."}]}',
    "```",
    "",
    "```quiz",
    quiz({ id: "broken", answer: 9 }),
    "```",
    "",
    "> ```quiz",
    `> ${quiz({ id: "quoted", type: "true-false", answer: true })}`,
    "> ```",
    "",
    "1. A list item",
    "",
    "   ```quiz",
    `   ${quiz({ id: "listed", question: "Listed?" })}`,
    "   ```",
    "",
    "```quiz",
    quiz({ id: "split", question: "Duplicate id" }),
    "```",
    "",
    "```followups",
    '["Why three products?"]',
    "```",
  ].join("\n")

  const found = findQuizBlocks(markdown)
  assert.deepEqual(
    found.map((block) => block.id),
    ["split", "quoted", "listed"]
  )
  assert.equal(
    found[0].question,
    "How many recursive multiplications does Karatsuba use?"
  )
  assert.deepEqual(findQuizBlocks("No questions here."), [])
})

test("grades exact selections only", () => {
  const single = valid("quiz", quiz()) as QuizBlock
  assert.equal(gradeQuizAnswer(single, ["b"]), true)
  assert.equal(gradeQuizAnswer(single, ["a"]), false)
  assert.equal(gradeQuizAnswer(single, []), false)

  const multiple = valid(
    "quiz",
    quiz({ type: "multiple-answer", options: ["A", "B", "C"], answer: [0, 2] })
  ) as QuizBlock
  assert.equal(gradeQuizAnswer(multiple, ["c", "a"]), true)
  assert.equal(gradeQuizAnswer(multiple, ["a", "a", "c"]), true)
  assert.equal(gradeQuizAnswer(multiple, ["a"]), false)
  assert.equal(gradeQuizAnswer(multiple, ["a", "b", "c"]), false)
})

test("speech text summarizes blocks without revealing quiz answers", () => {
  const choice = valid("quiz", quiz()) as QuizBlock
  const choiceSpeech = interactiveBlockSpeechText(choice)
  assert.equal(
    choiceSpeech,
    "Question: How many recursive multiplications does Karatsuba use? Options: A. 2; B. 3; C. 4."
  )
  assert.doesNotMatch(choiceSpeech, /products|correct|answer/i)

  const multiple = valid(
    "quiz",
    quiz({ type: "multiple-answer", options: ["A", "B", "C"], answer: [0, 1] })
  )
  assert.match(interactiveBlockSpeechText(multiple), /Choose all that apply/)

  const trueFalse = valid(
    "quiz",
    quiz({ type: "true-false", answer: true, explanation: "Secret reason." })
  )
  const trueFalseSpeech = interactiveBlockSpeechText(trueFalse)
  assert.match(trueFalseSpeech, /True or false\.$/)
  assert.doesNotMatch(trueFalseSpeech, /Secret reason/)

  assert.equal(
    interactiveBlockSpeechText(
      valid(
        "steps Long division",
        '{"steps":[{"title":"Divide","body":"7 into 22"},{"body":"Bring down"}]}'
      )
    ),
    "Long division\n\nStep 1: Divide.\n7 into 22\n\nStep 2.\nBring down"
  )
  assert.equal(
    interactiveBlockSpeechText(valid("viz Recursion tree", "<p></p>")),
    "[Interactive visualisation: Recursion tree]"
  )
  assert.equal(
    interactiveBlockSpeechText(valid("viz", "<p></p>")),
    "[Interactive visualisation]"
  )
  assert.equal(
    interactiveBlockSpeechText(
      valid(
        "graph Growth",
        '{"x":{"min":0,"max":1},"functions":[{"label":"n squared","expr":"x^2"}],"points":[{"label":"Measured","data":[[0,0]]}]}'
      )
    ),
    "[Graph: Growth. Plots n squared; Measured.]"
  )
  assert.equal(interactiveBlockSpeechText(valid("followups", '["Why?"]')), "")
})

test("detects closed fences so streaming renderers wait for complete blocks", () => {
  const raws = lexer(
    "```viz\n<p>done</p>\n```\n\n~~~~quiz\n{}\n~~~~\n\n```steps\n{"
  )
    .filter((token): token is Tokens.Code => token.type === "code")
    .map((token) => token.raw)
  assert.deepEqual(raws.map(isClosedCodeFence), [true, true, false])
  assert.equal(isClosedCodeFence("```quiz"), false)
  assert.equal(isClosedCodeFence("    indented code"), false)
  assert.equal(isClosedCodeFence("````quiz\n{}\n```"), false)
})

test("viz documents lock down network access and only expose sanitized theme values", () => {
  const document = buildVizDocument(
    '<meta http-equiv="refresh" content="0;url=https://example.com"><p>Hi</p>',
    {
      dark: true,
      background: "#101010",
      foreground: "</style><script>alert(1)</script>",
      card: "#191919",
      muted: "#242424",
      mutedForeground: "#aaaaaa",
      border: "#303030",
      input: "#3a3a3a",
      ring: "#60a5fa",
      brand: "#ff8065",
      brandForeground: "#1b0d0a",
      primary: "#f7f7f7",
      primaryForeground: "#101010",
      accent: "#152746",
      accentForeground: "#b9d2ff",
      radius: "0.75rem",
      fontFamily: '"Instrument Sans Variable", sans-serif',
    }
  )
  assert.ok(
    document.indexOf(VIZ_CONTENT_SECURITY_POLICY) <
      document.indexOf("<p>Hi</p>")
  )
  assert.match(document, /color-scheme: dark;/)
  assert.match(document, /--foreground: #111111;/)
  assert.match(document, /--accent: #152746;/)
  assert.match(document, /--radius: 0\.75rem;/)
  assert.match(document, /--control: color-mix\(in oklab, var\(--input\) 30%, transparent\);/)
  assert.match(document, /--font-sans: "Instrument Sans Variable", sans-serif;/)
  assert.doesNotMatch(document, /@font-face/)
  assert.doesNotMatch(document, /alert\(1\)/)
  assert.doesNotMatch(document, /refresh/)
})

test("viz documents embed the app font only from a woff2 data URL", () => {
  const theme = {
    dark: false,
    background: "#fafafa",
    foreground: "#111111",
    card: "#ffffff",
    muted: "#f1f1f1",
    mutedForeground: "#666666",
    border: "#dedede",
    input: "#dedede",
    ring: "#3b82f6",
    brand: "#2563eb",
    brandForeground: "#ffffff",
    primary: "#111111",
    primaryForeground: "#ffffff",
    accent: "#e9f1ff",
    accentForeground: "#174ea6",
    radius: "0.75rem",
    fontFamily: '"Instrument Sans Variable", sans-serif',
  }
  const embedded = buildVizDocument("<p>Hi</p>", theme, VIZ_FONT_DATA_URL)
  assert.match(embedded, /@font-face \{ font-family: "Instrument Sans Variable";/)
  assert.ok(embedded.indexOf("@font-face") < embedded.indexOf("<p>Hi</p>"))
  assert.match(embedded, /--control: var\(--background\);/)
  for (const unsafe of [
    "https://example.com/font.woff2",
    'data:font/woff2;base64,AAAA") } </style><script>alert(1)</script>',
  ])
    assert.doesNotMatch(buildVizDocument("<p>Hi</p>", theme, unsafe), /@font-face/)
})

test("the prompt documents every block type a lesson can use, with an example", () => {
  // Lessons can't make labs, so only a chat's own instructions mention them.
  const languages = INTERACTIVE_BLOCK_LANGUAGES.filter((language) => language !== "lab")
  assert.doesNotMatch(INTERACTIVE_BLOCKS_PROMPT, /```lab/)
  for (const language of languages)
    assert.match(INTERACTIVE_BLOCKS_PROMPT, new RegExp("```" + language))
  assert.match(INTERACTIVE_BLOCKS_PROMPT, /raw code/)

  // Every example in the prompt must itself parse, or the model would learn a broken shape.
  const examples = lexer(INTERACTIVE_BLOCKS_PROMPT).filter(
    (token): token is Tokens.Code => token.type === "code"
  )
  // One example per language, plus one for the recall quiz formats.
  assert.equal(examples.length, languages.length + 1)
  for (const example of examples)
    assert.ok(parseInteractiveBlock(example.lang ?? "", example.text).ok)
})
