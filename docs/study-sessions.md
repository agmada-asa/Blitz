# Study and test sessions

Two deliberate question sessions sit beside drills (see [practice](practice.md)). Both are `StudySession` (`components/study-session/study-session.tsx`) and show one question at a time.

- **Study** (`/projects/[projectId]/practice/questions`) scores each answer as it's given and shows the explanation straight after.
- **Test** (`/projects/[projectId]/test`), linked from the Practice screen as `Timed test`, keeps answers until **Finish** and only then shows results.

Both take an optional `topicId`. `/projects/[projectId]/study` is an old link and redirects to the Practice screen.

## The deck

`GET /api/learning/session` builds the deck from `study.listStudyQuestions`. The query reads `learningItems` in order (`by_project_order`), 20 per page, and keeps single-choice, multiple-answer and true/false questions. It skips explanations, archived questions (whose last source was removed), exam paper questions, malformed items and items outside the requested topic, using the same availability rule as drills and Review (`isPracticeQuestion` in `convex/practice.ts`), and includes concepts already reviewed, because deliberate practice should revisit known material. It returns questions and choices without answer keys or explanations.

The route follows up to ten pages to fill a sparse deck and stops once it has `limit` questions (default 20). A cursor in the response means there are more. `StudySession` follows that cursor for up to three requests (`collectSessionDeck` in `lib/learning/session-contracts.ts`). If it still has no questions and the scan isn't done, **Keep looking** carries on from the cursor rather than starting again. When a Study session ends before the scan is done, **Keep going** starts a new round from the same cursor. A short Test whose scan isn't done says how many questions it has found "so far" and offers **Keep looking** before it starts: each press makes up to three more requests from the cursor and adds what it finds after the questions already loaded, without repeats, until the deck has 20 or the scan is done. If a request fails, **Try again** repeats it and keeps the loaded questions. Once started, a Test keeps its deck. Changing the project or topic starts a fresh session.

## Answers

Study posts each answer to `POST /api/learning/answer` straight away; the server scores it, updates the concept's review and returns the explanation. Skipping moves on locally and sends nothing, so it can't count as wrong.

Test holds selections in memory. **Finish** submits answered questions one by one and locks the session while it does. Unanswered questions are reported as unanswered, not wrong. Each answer's idempotency key comes from `createAttemptId(sessionId, itemId, answer)` and the session keeps one timestamp, so retrying a failed Finish repeats the same requests safely; a changed answer gets a new key. If some answers fail to save, `Finish again` retries the rest.

After scoring, correct options turn green and a wrong choice red, with icons and matching accessible labels. Test shows these only on the results screen.

Every valid answer, right or wrong, counts toward the concept's answered-question total. That's separate from the review schedule; see [learning core](learning-core.md).
