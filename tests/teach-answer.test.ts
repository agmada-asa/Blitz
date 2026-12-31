/** Answering a quiz in a lesson: what is sent to be scored, and what the learner is told when it can't be saved. */
import assert from "node:assert/strict"
import test, { type TestContext } from "node:test"

import { answerTeachQuiz } from "../lib/client/teach-turn.ts"

const ANSWER = {
  chatId: "chat-1",
  messageId: "message-1",
  quizId: "quiz-1",
  selectedOptionIds: ["b"],
}

/**
 * Answers every request with one response, and records what was sent.
 * @returns The request bodies, in order.
 */
function respondWith(t: TestContext, respond: () => Response): Record<string, unknown>[] {
  const sent: Record<string, unknown>[] = []
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "/api/teach/answer")
    assert.equal(init.method, "POST")
    sent.push(JSON.parse(String(init.body)))
    return respond()
  })
  return sent
}

test("sends the choice to be scored, each time under a new ID", async (t) => {
  const sent = respondWith(t, () => Response.json({ correct: false, explanation: "unused" }))
  assert.deepEqual(await answerTeachQuiz(ANSWER), { correct: false })
  assert.deepEqual(await answerTeachQuiz({ ...ANSWER, confidence: "guess" }), { correct: false })

  const [plain, guess] = sent.map(({ clientEventId, ...rest }) => {
    assert.equal(typeof clientEventId, "string")
    return rest
  })
  assert.deepEqual(plain, ANSWER)
  assert.deepEqual(guess, { ...ANSWER, confidence: "guess" })
  assert.notEqual(sent[0].clientEventId, sent[1].clientEventId)
})

test("says why an answer was not saved", async (t) => {
  respondWith(t, () => Response.json({ error: "That quiz has gone." }, { status: 404 }))
  await assert.rejects(answerTeachQuiz(ANSWER), { message: "That quiz has gone." })
})

test("never takes an unreadable reply for a mark", async (t) => {
  let respond = () => new Response("<html>", { status: 200 })
  respondWith(t, () => respond())
  await assert.rejects(answerTeachQuiz(ANSWER), { message: "Your answer could not be saved." })
  respond = () => Response.json({ correct: "yes" })
  await assert.rejects(answerTeachQuiz(ANSWER), { message: "Your answer could not be saved." })
  respond = () => Response.json({ correct: true }, { status: 500 })
  await assert.rejects(answerTeachQuiz(ANSWER), { message: "Your answer could not be saved." })
})
