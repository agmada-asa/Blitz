# Questions

**Questions** (`/projects/[projectId]/practice/questions`, `components/study-session/practice-questions.tsx`) is a deliberate session beside drills (see [practice](practice.md)). It shows one question at a time on the shared [question screen](practice.md#the-question-screen), checks each answer as it's given and shows the explanation straight after. It takes an optional `topicId`.

The timed test and written answers were formats of their own. They are now kinds of [mock exam](exam-mode.md), and their old links, `/projects/[projectId]/test` and `/projects/[projectId]/write`, redirect to the Practice tab. `/projects/[projectId]/study` is an old link and redirects to the Practice tab.

## The deck

`GET /api/learning/session` builds the deck from `study.listStudyQuestions`. The query reads `learningItems` in order (`by_project_order`), 20 per page, and keeps single-choice, multiple-answer and true/false questions. It skips explanations, archived questions (whose last source was removed), exam paper questions, malformed items and items outside the requested topic, using the same availability rule as drills and Review (`isPracticeQuestion` in `convex/practice.ts`), and includes concepts already reviewed, because deliberate practice should revisit known material. It returns questions and choices without answer keys or explanations.

The route follows up to ten pages to fill a sparse deck and stops once it has `limit` questions (default 20). A cursor in the response means there are more. `useSessionDeck` (`components/study-session/use-session-deck.ts`) follows that cursor for up to three requests (`collectSessionDeck` in `lib/learning/session-contracts.ts`). If it still has no questions and the scan isn't done, **Keep looking** carries on from the cursor rather than starting again. When Questions ends before the scan is done, **More questions** starts a new round from the same cursor. If a request fails, **Try again** repeats it and keeps the loaded questions. Changing the project or topic starts a fresh session.

## Answers

It posts each answer to `POST /api/learning/answer` straight away; the server scores it, updates the concept's review and returns the explanation. Skipping moves on locally and sends nothing, so it can't count as incorrect.

It ends with the score, the topics answered incorrectly, **Restart** and **Retry incorrect**.

Every valid answer, right or wrong, counts toward the concept's answered-question total. That's separate from the review schedule; see [learning core](learning-core.md).
