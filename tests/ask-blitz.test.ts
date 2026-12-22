/**
 * Verifies what Ask Blitz drafts and attaches for weak topics, exam questions,
 * Review cards and Refresh cards: that messages stay short and name their topic
 * early, that attached text fits a chat attachment, and that an unanswered
 * card's message never gives its answer away.
 */

import assert from "node:assert/strict"
import test from "node:test"

import {
  examQuestionContext,
  examQuestionPrompt,
  lostMarks,
  refreshCardContext,
  refreshCardPrompt,
  reviewCardPrompt,
  topicContext,
  topicPrompt,
  type AskExamQuestion,
} from "../lib/ask-blitz.ts"
import { conceptBreakdown, sameConcept } from "../lib/exam-scoring.ts"
import type { QuestionFeedCard } from "../lib/learning/client-contracts.ts"
import type { RefreshCard } from "../lib/refresh.ts"

/** Characters a chat message may hold. */
const MESSAGE_LIMIT = 4_000

/** Characters a chat turn reads of one attachment. */
const ATTACHMENT_LIMIT = 24_000

/** Builds a reviewed single-choice exam question that was answered wrongly. */
function examQuestion(overrides: Partial<AskExamQuestion> = {}): AskExamQuestion {
  return {
    number: "3",
    type: "single-choice",
    concept: "Mutation testing",
    prompt: "What does a surviving mutant show?",
    marks: 2,
    awardedMarks: 0,
    outcome: "incorrect",
    options: [
      { id: "a", text: "The suite is weak there" },
      { id: "b", text: "The code is correct" },
    ],
    selectedOptionIds: ["b"],
    correctOptionIds: ["a"],
    explanation: "No test noticed the change.",
    text: "",
    feedback: null,
    modelAnswer: null,
    markScheme: [],
    answerSource: "solutions",
    ...overrides,
  }
}

/** Builds a marked written exam question that lost marks. */
function writtenQuestion(overrides: Partial<AskExamQuestion> = {}): AskExamQuestion {
  return examQuestion({
    number: "4b",
    type: "written",
    prompt: "Explain why mutation testing is costly.",
    marks: 6,
    awardedMarks: 2,
    outcome: "marked",
    options: [],
    selectedOptionIds: [],
    correctOptionIds: [],
    explanation: null,
    text: "It takes a long time.",
    feedback: "Say what is repeated.",
    modelAnswer: "The whole suite runs once per mutant.",
    markScheme: [{ point: "Runs the suite per mutant", marks: 3 }],
    ...overrides,
  })
}

/** Builds a single-choice Review card. */
function card(overrides: Partial<QuestionFeedCard> = {}): QuestionFeedCard {
  return {
    id: "item",
    projectId: "project",
    conceptId: "concept",
    title: "Heaps",
    sourceLabel: "Week 4",
    sourceIds: [],
    type: "single-choice",
    question: "How long does insert take?",
    options: [
      { id: "a", text: "O(log n)" },
      { id: "b", text: "O(n)" },
    ],
    ...overrides,
  }
}

/** Builds a Refresh card whose passage cites one source. */
function refreshCard(overrides: Partial<RefreshCard> = {}): RefreshCard {
  return {
    sectionId: "s1",
    concept: "Substitution method",
    front: "Substitution method",
    idea: "It proves a guessed bound by induction.",
    example: "Guess $T(n) \\le cn$.",
    watchOut: "A guess proves nothing until it is checked.",
    passage: "Plug the guess back in. [Page 4](citation:c1)",
    citations: [
      { id: "c1", filename: "notes.pdf", label: "Page 4", text: "Substitute the guess.", startOffset: 0, endOffset: 21, page: 4 },
    ],
    ...overrides,
  }
}

test("a topic's message names the topic first and every unit it spans", () => {
  assert.equal(
    topicPrompt({ title: "Path  coverage", unitTitles: ["Week 5"] }),
    `I'm not getting "Path coverage" (Week 5). Explain it a different way with a fresh example, then check me with a new question.`
  )
  assert.match(topicPrompt({ title: "Heaps", unitTitles: ["A", "B", "C"] }), /\(A; B; C\)/)
  assert.match(topicPrompt({ title: "Heaps", unitTitles: ["A", "B", "C", "D"] }), /\(A; B; C; and 1 more unit\)/)
  assert.match(topicPrompt({ title: "Heaps", unitTitles: ["A", "B", "C", "D", "E"] }), /and 2 more units\)/)
  // A topic no unit matched still reads as a sentence.
  assert.match(topicPrompt({ title: "Heaps", unitTitles: [] }), /^I'm not getting "Heaps"\. Explain/)
})

test("a topic's text says where it is taught and how it has gone", () => {
  assert.equal(
    topicContext({
      title: "Path coverage",
      projectTitle: "Testing",
      unitTitles: ["Week 5", "Week 6"],
      score: "2 of 5 answers right",
    }),
    "Topic: Path coverage\nProject: Testing\nTaught in: Week 5; Week 6\nResult so far: 2 of 5 answers right"
  )
})

test("a topic from an exam attaches as many of its missed questions as fit", () => {
  const topic = {
    title: "Mutation testing",
    projectTitle: "Testing",
    unitTitles: [],
    score: "0 of 4 marks",
    examTitle: "2024 paper",
  }
  const short = topicContext({ ...topic, questions: [examQuestion(), writtenQuestion()] })
  assert.match(short, /Exam: 2024 paper/)
  assert.match(short, /Question 3 \(0 of 2 marks/)
  assert.match(short, /Question 4b \(2 of 6 marks/)

  const long = Array.from({ length: 4 }, (_, index) =>
    writtenQuestion({ number: String(index + 1), text: "x".repeat(9_000) })
  )
  const text = topicContext({ ...topic, questions: long })
  assert.ok(text.length <= ATTACHMENT_LIMIT)
  assert.match(text, /Question 2 /)
  assert.doesNotMatch(text, /Question 3 /)
  assert.match(text, /2 more questions on this topic lost marks\.$/)
})

test("drafted messages fit the composer whatever the topic or answer holds", () => {
  const huge = "word ".repeat(5_000)
  const drafts = [
    topicPrompt({ title: huge, unitTitles: Array.from({ length: 30 }, () => huge) }),
    examQuestionPrompt(writtenQuestion({ concept: huge, number: huge, text: huge })),
    examQuestionPrompt(examQuestion({ options: [{ id: "a", text: huge }, { id: "b", text: huge }] })),
    reviewCardPrompt(card({ type: "code-output", options: undefined }), {
      step: "answered",
      answer: [huge],
      correct: false,
      feedback: { body: "", acceptedAnswers: [[huge]] },
    }),
    reviewCardPrompt(card(), { step: "recalled", answer: huge, knewIt: false }),
  ]
  for (const draft of drafts) assert.ok(draft.length < MESSAGE_LIMIT / 2, `${draft.length} characters`)
})

test("exam messages fit how the question went", () => {
  assert.equal(
    examQuestionPrompt(examQuestion()),
    `I answered "The code is correct". The right answer is "The suite is weak there". Explain why, and how I could have worked it out.`
  )
  assert.match(
    examQuestionPrompt(examQuestion({ outcome: "unanswered", selectedOptionIds: [] })),
    /^I left this question blank\. The right answer is/
  )
  assert.match(
    examQuestionPrompt(writtenQuestion()),
    /^On "Mutation testing" I got 2 of 6 marks for question 4b\. Show me what my answer was missing/
  )
  assert.match(
    examQuestionPrompt(writtenQuestion({ outcome: "unanswered", awardedMarks: 0, text: " " })),
    /^On "Mutation testing" I left question 4b blank\./
  )
})

test("an exam question's text holds the answer, the marking and where the answer came from", () => {
  const written = examQuestionContext(writtenQuestion({ answerSource: "inferred" }))
  assert.match(written, /Learner's answer: It takes a long time\./)
  assert.match(written, /Marker's feedback: Say what is repeated\./)
  assert.match(written, /Mark scheme:\n- Runs the suite per mutant \(3\)/)
  assert.match(written, /Model answer: The whole suite runs once per mutant\./)
  assert.match(written, /could be wrong\.$/)

  const choice = examQuestionContext(examQuestion({ outcome: "unanswered", selectedOptionIds: [] }))
  assert.match(choice, /Options:\n- The suite is weak there\n- The code is correct/)
  assert.match(choice, /Learner's answer: left blank/)
  assert.match(choice, /Correct answer: The suite is weak there/)
})

test("only questions that scored less than full marks count as lost", () => {
  assert.equal(lostMarks({ outcome: "incorrect", awardedMarks: 0, marks: 1 }), true)
  assert.equal(lostMarks({ outcome: "unanswered", awardedMarks: 0, marks: 1 }), true)
  assert.equal(lostMarks({ outcome: "marked", awardedMarks: 2, marks: 3 }), true)
  assert.equal(lostMarks({ outcome: "marked", awardedMarks: 3, marks: 3 }), false)
  assert.equal(lostMarks({ outcome: "correct", awardedMarks: 1, marks: 1 }), false)
  // A written answer still waiting to be marked hasn't lost anything yet.
  assert.equal(lostMarks({ outcome: "pending", awardedMarks: null, marks: 3 }), false)
})

test("a topic row finds its questions however their concept was typed", () => {
  const questions = [
    { id: "1", marks: 1, concept: "Path  coverage" },
    { id: "2", marks: 1, concept: "path coverage " },
    { id: "3", marks: 1, concept: " " },
  ]
  const rows = conceptBreakdown(
    questions,
    questions.map(({ id }) => ({ questionId: id, outcome: "incorrect" as const, awardedMarks: 0 }))
  )
  assert.deepEqual(
    rows.map((row) => questions.filter((question) => sameConcept(question.concept, row.concept)).map(({ id }) => id)).sort(),
    [["1", "2"], ["3"]]
  )
})

test("asking about a Review card before answering never gives the answer away", () => {
  assert.equal(
    reviewCardPrompt(card(), { step: "open" }),
    "Give me a hint for this question without telling me the answer."
  )
})

test("a Review card's message quotes the learner's answer and the right one", () => {
  assert.match(
    reviewCardPrompt(card(), {
      step: "answered",
      answer: "b",
      correct: false,
      feedback: { body: "", correctOptionId: "a" },
    }),
    /^I answered "O\(n\)"\. The right answer is "O\(log n\)"\./
  )
  assert.match(
    reviewCardPrompt(card(), {
      step: "answered",
      answer: "a",
      correct: true,
      feedback: { body: "", correctOptionId: "a" },
    }),
    /^I answered "O\(log n\)", which is right\./
  )
  assert.match(
    reviewCardPrompt(card({ type: "true-false", options: undefined }), {
      step: "answered",
      answer: false,
      correct: false,
      feedback: { body: "", correctAnswer: true },
    }),
    /^I answered "False"\. The right answer is "True"\./
  )
  assert.match(
    reviewCardPrompt(
      card({
        type: "ordering",
        options: [
          { id: "x", text: "Plan" },
          { id: "y", text: "Build" },
        ],
      }),
      {
        step: "answered",
        answer: ["y", "x"],
        correct: false,
        feedback: { body: "", correctOptionIds: ["x", "y"] },
      }
    ),
    /^I answered "Build → Plan"\. The right answer is "Plan → Build"\./
  )
})

test("a Refresh card's message names its front in plain text and the unit", () => {
  assert.equal(
    refreshCardPrompt({ card: refreshCard({ front: "What is $\\Theta(n)$?" }), unitTitle: "Unit 2" }),
    'Remind me about "What is Θ(n)?" (Unit 2). Explain it a different way with a fresh example, then check me with a new question.'
  )
  const huge = "word ".repeat(5_000)
  assert.ok(refreshCardPrompt({ card: refreshCard({ front: huge }), unitTitle: huge }).length < MESSAGE_LIMIT / 2)
})

test("a Refresh card's text holds both sides, the lesson's explanation and what it cited", () => {
  const about = { projectTitle: "DSA", unitTitle: "Unit 2", partTitle: "Recurrences" }
  const text = refreshCardContext({ ...about, card: refreshCard() })
  assert.match(text, /^Flashcard: Substitution method/)
  assert.match(text, /Project: DSA\nUnit: Unit 2\nPart: Recurrences/)
  assert.match(text, /Answer on the back: It proves a guessed bound by induction\./)
  assert.match(text, /Common mistake: A guess proves nothing until it is checked\./)
  assert.match(text, /explained it:\nPlug the guess back in\./)
  // Citation links mean nothing outside the lesson, so the source is named instead.
  assert.doesNotMatch(text, /citation:/)
  assert.match(text, /The lesson cited: notes\.pdf, Page 4$/)

  const bare = refreshCardContext({
    ...about,
    card: refreshCard({ example: undefined, watchOut: undefined, citations: [], passage: "Plug it in." }),
  })
  assert.doesNotMatch(bare, /Example:|Common mistake:|The lesson cited:/)
})

test("the longest Refresh card still fits a chat attachment", () => {
  // The caps in lib/refresh.ts: three whole 4,000 character paragraphs, and each short field.
  const card = refreshCard({
    front: "f".repeat(120),
    idea: "i".repeat(400),
    example: "e".repeat(600),
    watchOut: "w".repeat(400),
    passage: Array.from({ length: 3 }, () => "p".repeat(4_000)).join("\n\n"),
  })
  const long = "t".repeat(500)
  assert.ok(refreshCardContext({ card, projectTitle: long, unitTitle: long, partTitle: long }).length <= ATTACHMENT_LIMIT)
})

test("recalled answers and recaps get their own messages", () => {
  assert.match(reviewCardPrompt(card(), { step: "recalled", answer: "O(log n)" }), /^The answer is "O\(log n\)"\./)
  assert.match(
    reviewCardPrompt(card(), { step: "recalled", answer: "O(log n)", knewIt: false }),
    /^I couldn't remember the answer/
  )
  assert.match(
    reviewCardPrompt(card(), { step: "recalled", answer: "O(log n)", knewIt: true }),
    /^I remembered the answer/
  )
  const recap = { ...card(), type: "explain", body: "…", question: undefined, options: undefined, prompts: undefined }
  assert.equal(
    reviewCardPrompt(recap as never, { step: "open" }),
    'Explain "Heaps" another way, with a fresh example.'
  )
})
