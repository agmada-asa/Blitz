/** Verifies that exam questions can hold diagrams and graphs, and that one that can't be drawn never reaches a paper as it is. */

import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { buildExamGradingPrompt, buildMockExamPrompt, buildPastPaperPrompt, type ExamQuestion } from "../lib/exam.ts"
import { hasFigure, withoutFigureSource } from "../lib/exam-figures.ts"
import { checkExamFigures } from "../lib/server/exam-figures.ts"

const fence = (language: string, body: string) => `\`\`\`${language}\n${body}\n\`\`\``
const DIAGRAM = fence("mermaid", 'flowchart LR\nA["f(x)"] ---|4| B')
const STATES = fence("mermaid", 'stateDiagram-v2\n[*] --> S0\nS0 --> S1: 1')
const CLASSES = fence("mermaid", "classDiagram\nAnimal <|-- Dog")
const COMMITS = fence("mermaid", "gitGraph\ncommit\nbranch dev\ncommit\ncheckout main\nmerge dev")
const BROKEN_DIAGRAM = fence("mermaid", "flowchart LR\nA[f(x)] --> B")
const GRAPH = fence("graph", '{"x":{"min":0,"max":4},"functions":["x^2"]}')
const BROKEN_GRAPH = fence("graph", '{"x":{"min":0,"max":4},"functions":["2x"]}')

/** Builds a written question around a prompt. */
function question(prompt: string, extra: Partial<ExamQuestion> = {}): ExamQuestion {
  return {
    id: "q1",
    number: "1",
    marks: 2,
    type: "written",
    prompt,
    modelAnswer: "Six.",
    markScheme: [{ point: "Says six", marks: 2 }],
    concept: "Paths",
    ...extra,
  }
}

describe("Figures in exam questions", () => {
  it("keeps every question whose figures can be drawn, unchanged", async () => {
    const questions = [DIAGRAM, STATES, CLASSES, COMMITS, GRAPH, fence("python", "print(1)"), "No figure"].map((figure) =>
      question(`In the figure below, what is the answer?\n\n${figure}`)
    )
    for (const kind of ["mock", "past"] as const)
      assert.deepEqual(await checkExamFigures(questions, kind), { questions, dropped: 0 })
  })

  it("drops a mock question whose figure can't be drawn", async () => {
    const good = question(`What is the cost?\n\n${DIAGRAM}`)
    const bad = [
      BROKEN_DIAGRAM,
      BROKEN_GRAPH,
      fence("viz Page", "<p>hi</p>"),
      // Mermaid words these unlike its other errors.
      fence("mermaid", "sequenceDiagram\nA->>B: hi\ndeactivate B"),
      fence("mermaid", 'pie\n"a" : x'),
      fence("mermaid", "gitGraph\ncommit\nmerge missing"),
      fence("mermaid", "nonsense"),
    ].map((figure) => question(`What is the cost?\n\n${figure}`))
    assert.deepEqual(await checkExamFigures([bad[0]!, good, ...bad.slice(1)], "mock"), {
      questions: [good],
      dropped: 7,
    })
  })

  it("keeps a past paper's question, pointing to the original", async () => {
    const { questions, dropped } = await checkExamFigures(
      [question(`State the cost of the path.\n\n${BROKEN_DIAGRAM}\n\n${GRAPH}`)],
      "past"
    )
    assert.equal(dropped, 0)
    assert.equal(
      questions[0]!.prompt,
      `State the cost of the path.\n\n> A figure here could not be redrawn. Look at it in the original paper.\n\n${GRAPH}`
    )
  })

  it("keeps the question's words out of the note when they touch the figure", async () => {
    const { questions } = await checkExamFigures(
      [question(`Look at this:\n${BROKEN_DIAGRAM}\nState the cost of the path.\n\n    indented`)],
      "past"
    )
    assert.equal(
      questions[0]!.prompt,
      "Look at this:\n\n> A figure here could not be redrawn. Look at it in the original paper.\n\nState the cost of the path.\n\n    indented"
    )
  })

  it("leaves a broken figure out of an answer without losing the question", async () => {
    const { questions, dropped } = await checkExamFigures(
      [question("What is the cost?", { modelAnswer: `Six.\n\n${BROKEN_DIAGRAM}` })],
      "mock"
    )
    assert.equal(dropped, 0)
    assert.equal(questions[0]!.modelAnswer, "Six.\n\n> A diagram here could not be drawn.")
  })

  it("knows a question with a figure from one with code", () => {
    assert.equal(hasFigure(`Look:\n\n${DIAGRAM}`), true)
    assert.equal(hasFigure(GRAPH), true)
    assert.equal(hasFigure(fence("graphql", "query { a }")), false)
    assert.equal(hasFigure("Draw a graph of this."), false)
    assert.equal(withoutFigureSource(`Before\n\n${DIAGRAM}\n\n${GRAPH}\n\nAfter`), "Before\n\n[diagram]\n\n[graph]\n\nAfter")
  })
})

describe("What the model is told about figures", () => {
  const material = { moduleTitle: "Networks", units: [] }

  it("asks a mock for figures, and never for a drawn answer", () => {
    const prompt = buildMockExamPrompt({
      ...material,
      minutes: 30,
      sources: [],
      weakConcepts: [],
      examples: [
        { title: "2024", questions: [{ number: "1", type: "written", marks: 2, prompt: `Cost?\n\n${DIAGRAM}` }] },
      ],
    })
    assert.match(prompt, /wherever a real exam on this topic would print one/)
    assert.match(prompt, /never ask the student to draw/)
    // An example shows that it has a figure, not how it was written.
    assert.match(prompt, /Cost\? \[diagram\]/)
  })

  it("asks a past paper for exact copies only", () => {
    const prompt = buildPastPaperPrompt({ ...material, paper: { filename: "2024.pdf", text: "Q1" } })
    assert.match(prompt, /only if you can see it/)
    assert.match(prompt, /Never guess a part/)
    assert.doesNotMatch(prompt, /never ask the student to draw/)
  })

  it("gives the marker the whole question, past its figure", () => {
    const long = `${fence("mermaid", `flowchart LR\n${"A --> B\n".repeat(300)}`)}\n\nWhat is the cost?`
    const { id, number, marks, modelAnswer, markScheme } = question(long)
    const prompt = buildExamGradingPrompt({
      moduleTitle: "Networks",
      paperTitle: "Mock",
      items: [{ id, number, marks, prompt: long, modelAnswer: modelAnswer!, markScheme: markScheme!, answer: "6" }],
    })
    assert.match(prompt, /What is the cost\?\nMARK SCHEME/)
  })
})
