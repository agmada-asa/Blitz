/** Checks what agents are told about exams: only ones the learner has submitted, from the latest attempt. */
import assert from "node:assert/strict"
import test from "node:test"

import { satExamContext } from "../lib/ask-blitz.ts"

/** One stored row, by its ID. */
type Row = { _id: string; [key: string]: unknown }
/** A paper as `exam.satPapers` writes it out. */
type SatPaper = { id: string; awarded: number; available: number; marked: boolean; about: string; questions: { number: string; text: string }[] }

/** Loads the real query, resolving Convex's extensionless imports. */
async function satPapers(): Promise<(ctx: unknown, args: { projectId: string }) => Promise<SatPaper[]>> {
  type Next = (specifier: string, context: unknown) => unknown
  // The installed Node types predate this function.
  const { registerHooks } = (await import("node:module")) as unknown as {
    registerHooks: (hooks: { resolve: (specifier: string, context: unknown, next: Next) => unknown }) => {
      deregister: () => void
    }
  }
  const hook = registerHooks({
    resolve(specifier, context, next) {
      try {
        return next(specifier, context)
      } catch (error) {
        if (!specifier.startsWith(".")) throw error
        try {
          return next(`${specifier}.ts`, context)
        } catch {
          return next(`${specifier}.js`, context)
        }
      }
    },
  })
  try {
    return ((await import("../convex/exam.ts")).satPapers as unknown as { _handler: Awaited<ReturnType<typeof satPapers>> })
      ._handler
  } finally {
    hook.deregister()
  }
}

/** A database whose tables are read newest first by one equal field, as the query does. */
function database(tables: Record<string, Row[]>) {
  return {
    get: async (id: string) => Object.values(tables).flat().find((row) => row._id === id) ?? null,
    query: (table: string) => {
      let rows = tables[table]
      const chain = {
        withIndex: (_: string, by: (q: { eq: (field: string, value: unknown) => void }) => void) => {
          by({ eq: (field, value) => void (rows = rows.filter((row) => row[field] === value)) })
          return chain
        },
        order: () => chain,
        take: async (limit: number) => rows.slice(0, limit),
      }
      return chain
    },
  }
}

test("agents read the latest submitted attempt of each exam, and never one still to be sat", async () => {
  const questions = [
    { id: "q1", number: "1", marks: 2, type: "single-choice", concept: "Trees", prompt: "Pick one", options: [{ id: "a", text: "Leaf" }, { id: "b", text: "Root" }], correctOptionIds: ["a"] },
    { id: "q2", number: "2", marks: 4, type: "written", concept: "Heaps", prompt: "Explain", modelAnswer: "In full", markScheme: [] },
  ]
  const paper = (id: string, extra = {}): Row => ({ _id: id, projectId: "p", title: id, kind: "mock", status: "ready", totalMarks: 6, questions, ...extra })
  const submitted = (id: string, paperId: string, picked: string, extra = {}): Row => ({
    _id: id,
    paperId,
    status: "submitted",
    updatedAt: 1,
    gradingStatus: "running",
    gradingStartedAt: Date.now(),
    answers: [{ questionId: "q1", selectedOptionIds: [picked] }, { questionId: "q2", text: "My words" }],
    results: [
      { questionId: "q1", outcome: picked === "a" ? "correct" : "incorrect", awardedMarks: picked === "a" ? 2 : 0 },
      { questionId: "q2", outcome: "pending" },
    ],
    ...extra,
  })
  const db = database({
    projects: [{ _id: "p", title: "Data structures" }],
    examPapers: [paper("sat"), paper("unsat"), paper("half done"), paper("gone", { deletedAt: 1 }), paper("elsewhere", { projectId: "other" })],
    examAttempts: [
      { _id: "now", paperId: "sat", status: "in_progress", answers: [{ questionId: "q1", selectedOptionIds: ["a"] }] },
      submitted("second", "sat", "b"),
      submitted("first", "sat", "a", { awardedMarks: 5, availableMarks: 6, gradingStatus: "completed" }),
      submitted("zeroth", "sat", "a", { awardedMarks: 2, availableMarks: 6, gradingStatus: "failed" }),
      { _id: "open", paperId: "half done", status: "in_progress", answers: [] },
      submitted("old", "gone", "a"),
      submitted("other", "elsewhere", "a"),
    ],
  })
  const papers = await (await satPapers())({ db }, { projectId: "p" })
  assert.deepEqual(papers.map(({ id }) => id), ["sat"])
  const [{ about, marked, questions: read }] = papers
  assert.equal(marked, false)
  assert.match(about, /Result: 0 of 6 marks on attempt 3/)
  assert.match(about, /Earlier attempts: 2 of 6 marks \(not all marked\); 5 of 6 marks\n/)
  assert.match(about, /still being marked/)
  assert.match(read[0].text, /^Question 1 \(0 of 2 marks, on Trees\)[\s\S]*Learner's answer: Root[\s\S]*Correct answer: Leaf/)
  assert.match(read[1].text, /^Question 2 \(not marked yet, out of 4, on Heaps\)[\s\S]*Learner's answer: My words/)
})

test("an exam marked in full on its first attempt says only its marks and topics", () => {
  assert.equal(
    satExamContext({
      title: "2025 paper",
      kind: "past",
      awarded: 1,
      available: 1,
      gradingStatus: "completed",
      earlier: [],
      topics: [{ concept: "Trees", awarded: 1, available: 1 }],
    }),
    "Exam: 2025 paper (past paper)\nResult: 1 of 1 mark\nTopics, weakest first:\n- Trees: 1 of 1 mark"
  )
})
