# Questions and the timed test

Two deliberate question sessions sit beside drills (see [practice](practice.md)). Both show one question at a time on the shared [question screen](practice.md#the-question-screen).

- **Questions** (`/projects/[projectId]/practice/questions`, `components/study-session/practice-questions.tsx`) checks each answer as it's given and shows the explanation straight after.
- **Timed test** (`/projects/[projectId]/test`, `components/study-session/timed-test.tsx`) gives ten minutes, keeps answers until **Finish test** or the end of the time, and only then shows results.

Both are linked from the Practice tab and take an optional `topicId`. `/projects/[projectId]/study` is an old link and redirects to the Practice tab.

## The deck

`GET /api/learning/session` builds the deck from `study.listStudyQuestions`. The query reads `learningItems` in order (`by_project_order`), 20 per page, and keeps single-choice, multiple-answer and true/false questions. It skips explanations, archived questions (whose last source was removed), exam paper questions, malformed items and items outside the requested topic, using the same availability rule as drills and Review (`isPracticeQuestion` in `convex/practice.ts`), and includes concepts already reviewed, because deliberate practice should revisit known material. It returns questions and choices without answer keys or explanations.

The route follows up to ten pages to fill a sparse deck and stops once it has `limit` questions (default 20). A cursor in the response means there are more. `useSessionDeck` (`components/study-session/use-session-deck.ts`) follows that cursor for up to three requests (`collectSessionDeck` in `lib/learning/session-contracts.ts`). If it still has no questions and the scan isn't done, **Keep looking** carries on from the cursor rather than starting again. When Questions ends before the scan is done, **More questions** starts a new round from the same cursor. A short timed test whose scan isn't done offers **Find more questions** before it starts: each press makes up to three more requests from the cursor and adds what it finds after the questions already loaded, without repeats, until the deck has 20 or the scan is done. If a request fails, **Try again** repeats it and keeps the loaded questions. Once started, a test keeps its deck. Changing the project or topic starts a fresh session.

## Answers

Questions posts each answer to `POST /api/learning/answer` straight away; the server scores it, updates the concept's review and returns the explanation. Skipping moves on locally and sends nothing, so it can't count as incorrect.

The timed test holds answers in memory, and they can be changed until the end. Finishing submits the answered questions one by one and hides them while it does. Unanswered questions are listed as **Not answered**, not incorrect. Each answer's idempotency key comes from `createAttemptId(sessionId, itemId, answer)` and the sitting keeps one timestamp, so retrying a failed finish repeats the same requests safely; a changed answer gets a new key. If some answers fail to save, **Try again** sends the rest. Ask Blitz stays out of the way until the results.

Both end with the score, the topics answered incorrectly, **Restart** and **Retry incorrect**. The timed test also lists every question with the learner's answer and the right one.

Every valid answer, right or wrong, counts toward the concept's answered-question total. That's separate from the review schedule; see [learning core](learning-core.md).
