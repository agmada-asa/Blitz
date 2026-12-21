/** Verifies drill ordering, concept strength, and question-bank prompting and validation. */

import assert from "node:assert/strict"
import test from "node:test"

import {
  conceptStrength,
  mergeWeakTopics,
  missedQuestionPrompt,
  selectDrillQuestions,
  type DrillCandidate,
} from "../lib/drill.ts"
import type { QuizBlock } from "../lib/interactive-blocks.ts"
import {
  buildQuestionBankPrompt,
  extractJsonObject,
  parseQuestionBank,
  repairJsonEscapes,
} from "../lib/practice.ts"
import { relearnMessage } from "../lib/teach.ts"

const now = 1_000_000

/** Builds a drill candidate with sensible defaults. */
function candidate(itemId: string, overrides: Partial<DrillCandidate> = {}): DrillCandidate {
  return { itemId, conceptId: `c-${itemId}`, createdAt: 0, strength: "new", ...overrides }
}

test("classifies concept strength from answer history", () => {
  assert.equal(conceptStrength({ attempts: 0, correct: 0, consecutiveCorrect: 0 }), "new")
  assert.equal(
    conceptStrength({ attempts: 5, correct: 4, consecutiveCorrect: 0, lastOutcome: "incorrect" }),
    "weak"
  )
  assert.equal(conceptStrength({ attempts: 4, correct: 2, consecutiveCorrect: 1, lastOutcome: "correct" }), "weak")
  assert.equal(conceptStrength({ attempts: 1, correct: 1, consecutiveCorrect: 1, lastOutcome: "correct" }), "learning")
  assert.equal(conceptStrength({ attempts: 5, correct: 5, consecutiveCorrect: 3, lastOutcome: "correct" }), "strong")
  assert.equal(conceptStrength({ attempts: 10, correct: 7, consecutiveCorrect: 4, lastOutcome: "correct" }), "learning")
})

test("asks missed, then due, then new weak, then new, then the rest", () => {
  const order = selectDrillQuestions(
    [
      candidate("done", { lastOutcome: "correct", lastAnsweredAt: 10, conceptDueAt: now + 1, strength: "strong" }),
      candidate("new", { strength: "new" }),
      candidate("missed", { lastOutcome: "incorrect", lastAnsweredAt: 50, strength: "weak" }),
      candidate("due", { lastOutcome: "correct", lastAnsweredAt: 20, conceptDueAt: now - 1, strength: "learning" }),
      candidate("new-weak", { strength: "weak" }),
    ],
    now,
    5
  )
  assert.deepEqual(order, ["missed", "due", "new-weak", "new", "done"])
})

test("avoids asking the same concept twice in a row when it can", () => {
  const order = selectDrillQuestions(
    [
      candidate("a1", { conceptId: "a", createdAt: 1 }),
      candidate("a2", { conceptId: "a", createdAt: 2 }),
      candidate("b1", { conceptId: "b", createdAt: 3 }),
    ],
    now,
    3
  )
  assert.deepEqual(order, ["a1", "b1", "a2"])
})

test("concept spacing never pulls a question ahead of a higher-priority bucket", () => {
  const order = selectDrillQuestions(
    [
      candidate("a1", { conceptId: "a", lastOutcome: "incorrect", lastAnsweredAt: 1, strength: "weak" }),
      candidate("a2", { conceptId: "a", lastOutcome: "incorrect", lastAnsweredAt: 2, strength: "weak" }),
      candidate("b1", { conceptId: "b", strength: "new" }),
    ],
    now,
    3
  )
  assert.deepEqual(order, ["a1", "a2", "b1"])
})

test("equal-ranked questions keep a stable, repeatable order", () => {
  const candidates = [
    candidate("q1", { conceptId: "a" }),
    candidate("q2", { conceptId: "b" }),
    candidate("q3", { conceptId: "c" }),
  ]
  const first = selectDrillQuestions(candidates, now, 3)
  assert.deepEqual(first, ["q1", "q2", "q3"])
  assert.deepEqual(selectDrillQuestions(candidates, now, 3), first)
})

test("respects the limit and handles empty input", () => {
  assert.deepEqual(selectDrillQuestions([], now, 5), [])
  assert.deepEqual(selectDrillQuestions([candidate("x")], now, 0), [])
  assert.equal(
    selectDrillQuestions(
      Array.from({ length: 20 }, (_, index) => candidate(`q${index}`)),
      now,
      10
    ).length,
    10
  )
})

test("the bank prompt carries material, weak concepts, and questions to avoid", () => {
  const prompt = buildQuestionBankPrompt({
    moduleTitle: "Algorithms",
    unitTitle: "Week 1",
    sources: [{ filename: "slides.pdf", text: "Karatsuba uses three multiplications." }],
    taughtSections: ["Divide and conquer"],
    weakConcepts: ["Total correctness"],
    existingQuestions: ["What is a loop invariant?"],
    existingConcepts: ["Loop invariants"],
    count: 99,
  })
  assert.match(prompt, /Write exactly 30 new questions/)
  assert.match(prompt, /Karatsuba uses three multiplications\./)
  assert.match(prompt, /Total correctness/)
  assert.match(prompt, /- What is a loop invariant\?/)
  assert.match(prompt, /Reuse these existing concept names exactly.*Loop invariants/)
})

test("parses a fenced reply, drops invalid and duplicate questions, and renumbers ids", () => {
  const reply = [
    "Here you go:",
    "```json",
    JSON.stringify({
      questions: [
        { id: "x", concept: "Recursion", type: "single-choice", question: "Base case?", options: ["Stops", "Loops"], answer: 0, explanation: "It stops." },
        { id: "x", concept: "Recursion", type: "single-choice", question: "base  case?", options: ["A", "B"], answer: 1, explanation: "Dup." },
        { concept: "Bad", type: "single-choice", question: "No answer", options: ["A", "B"], explanation: "Missing answer." },
        { concept: "Facts", type: "true-false", question: "2 + 2 = 4", answer: true, explanation: "Arithmetic." },
      ],
    }),
    "```",
  ].join("\n")
  const parsed = parseQuestionBank(reply)
  assert.equal(parsed.rejected, 2)
  assert.deepEqual(
    parsed.questions.map((question) => [question.id, question.type, question.correctOptionIds]),
    [
      ["b1", "single-choice", ["a"]],
      ["b4", "true-false", ["true"]],
    ]
  )
})

test("rejects replies without a questions list", () => {
  assert.throws(() => parseQuestionBank("No JSON here"), /no JSON object/)
  assert.throws(() => parseQuestionBank('{"items": []}'), /no questions list/)
})

test("missed question prompts quote the learner's answer and the right one", () => {
  const options = [
    { id: "a", text: "Stack" },
    { id: "b", text: "Priority\n  queue" },
    { id: "c", text: "Hash map" },
  ]
  /** Builds a quiz of one type with its answer key. */
  const quiz = (overrides: Partial<QuizBlock>): QuizBlock => ({
    kind: "quiz",
    id: "q",
    concept: "Heaps",
    type: "single-choice",
    question: "Which one?",
    options,
    correctOptionIds: ["b"],
    explanation: "",
    ...overrides,
  })
  const ask = "Explain why, and how I could have worked it out."
  assert.equal(
    missedQuestionPrompt(quiz({}), ["a"]),
    `I answered "Stack". The right answer is "Priority queue". ${ask}`
  )
  assert.equal(
    missedQuestionPrompt(quiz({ type: "ordering", correctOptionIds: ["c", "a"] }), ["a", "c"]),
    `I answered "Stack → Hash map". The right answer is "Hash map → Stack". ${ask}`
  )
  assert.equal(
    missedQuestionPrompt(
      quiz({ type: "matching", prompts: ["LIFO", "Lookup"], correctOptionIds: ["a", "c"] }),
      ["c", "a"]
    ),
    `I answered "LIFO: Hash map; Lookup: Stack". The right answer is "LIFO: Stack; Lookup: Hash map". ${ask}`
  )
  assert.equal(
    missedQuestionPrompt(
      quiz({ type: "cloze", options: [], correctOptionIds: [], acceptedAnswers: [["log n", "lg n"], ["n"]] }),
      ["n", "1"]
    ),
    `I answered "n; 1". The right answer is "log n; n". ${ask}`
  )
  assert.equal(
    missedQuestionPrompt(
      quiz({ type: "code-output", options: [], correctOptionIds: [], acceptedAnswers: [["3", "3.0"]] }),
      ["4"]
    ),
    `I answered "4". The right answer is "3". ${ask}`
  )
  // Output split over lines must not read the same as output on one line.
  assert.equal(
    missedQuestionPrompt(
      quiz({ type: "code-output", options: [], correctOptionIds: [], acceptedAnswers: [["1\n2"]] }),
      ["1 2"]
    ),
    `I answered "1 2". The right answer is "1\n2". ${ask}`
  )
  // Without a recorded answer it still says what is being asked.
  assert.match(missedQuestionPrompt(quiz({}), []), /^I got this question wrong\. The right answer is/)
  assert.ok(missedQuestionPrompt(quiz({}), ["x".repeat(900)]).length < 450)
})

test("relearn messages name the concept and the missed question", () => {
  const message = relearnMessage("Total correctness", "An algorithm is   totally correct when…")
  assert.match(message, /"Total correctness"/)
  assert.match(message, /"An algorithm is totally correct when…"/)
  assert.match(relearnMessage("Recursion"), /^I'm not getting "Recursion"\. Re-teach/)
})

test("repairs LaTeX backslashes that models leave unescaped in JSON", () => {
  // \( and \Theta are not JSON escapes; \theta and \frac look like tab and form feed.
  const raw = String.raw`{"a":"\(4n+3\\\) is \\(\Theta(n)\\)","b":"$\theta$ and $\frac{1}{2}$ and $\neq$","c":"line\nbreak \"quoted\" \\ \u00e9"}`
  const value = JSON.parse(repairJsonEscapes(raw)) as Record<string, string>
  assert.equal(value.a, String.raw`\(4n+3\\) is \(\Theta(n)\)`)
  assert.equal(value.b, String.raw`$\theta$ and $\frac{1}{2}$ and $\neq$`)
  assert.equal(value.c, 'line\nbreak "quoted" \\ é')
  assert.deepEqual(extractJsonObject('```json\n{"q":"$O(\\log n)$"}\n```'), { q: "$O(\\log n)$" })
})

test("keeps real newlines and tabs before words that start like LaTeX commands", () => {
  const raw = String.raw`{"a":"line one\nother line","b":"first\nequal","c":"x\ttop","d":"$\tan x \to \infty$ and $a \notin B$","e":"$\textbf{v}$ and $\rightarrow$"}`
  const value = JSON.parse(repairJsonEscapes(raw)) as Record<string, string>
  assert.equal(value.a, "line one\nother line")
  assert.equal(value.b, "first\nequal")
  assert.equal(value.c, "x\ttop")
  assert.equal(value.d, String.raw`$\tan x \to \infty$ and $a \notin B$`)
  assert.equal(value.e, String.raw`$\textbf{v}$ and $\rightarrow$`)
})

test("mergeWeakTopics merges a concept repeated across units and puts the weakest first", () => {
  const topics = mergeWeakTopics([
    { title: "Path coverage", unitId: "u5", unitTitle: "Week 5", accuracy: 2 / 3, attempts: 3, drillable: true },
    { title: "Random weighted sampling", unitId: "u4", unitTitle: "Week 4", accuracy: 0, attempts: 1, drillable: true },
    { title: "random weighted sampling ", unitId: "u5", unitTitle: "Week 5", accuracy: 0.5, attempts: 2, drillable: true },
  ])
  assert.deepEqual(
    topics.map((topic) => [topic.title, topic.units.map((unit) => unit.id), topic.right, topic.answers]),
    [
      ["Random weighted sampling", ["u4", "u5"], 1, 3],
      ["Path coverage", ["u5"], 2, 3],
    ]
  )
})

test("mergeWeakTopics sends Relearn to the unit where the topic is weakest", () => {
  const [topic] = mergeWeakTopics([
    { title: "wc chunks", unitId: "u6", unitTitle: "Week 6", accuracy: 0.5, attempts: 2, drillable: true },
    { title: "wc chunks", unitId: "u5", unitTitle: "Week 5", accuracy: 0, attempts: 1, drillable: true },
  ])
  assert.deepEqual(topic.units.map((unit) => unit.id), ["u5", "u6"])
})

test("mergeWeakTopics keeps a topic drillable when any of its units has practice questions", () => {
  const topics = mergeWeakTopics([
    { title: "Mutation testing", unitId: "u7", unitTitle: "Week 7", accuracy: 0, attempts: 2, drillable: false },
    { title: "Mutation testing", unitId: "u8", unitTitle: "Week 8", accuracy: 0.5, attempts: 2, drillable: true },
    { title: "Exam only", unitId: "u8", unitTitle: "Week 8", accuracy: 0, attempts: 1, drillable: false },
  ])
  assert.deepEqual(
    topics.map((topic) => [topic.title, topic.drillable]),
    [
      ["Exam only", false],
      ["Mutation testing", true],
    ]
  )
})
