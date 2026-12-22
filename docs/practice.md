# Practice, the feed, and progress

Practice turns what was taught into exam readiness. Every question is an
ordinary learning item, so answers from Teach quizzes, drills, timed tests, and
the Review feed all update the same per-concept review history.

## Question banks

Each unit has a question bank. `POST /api/practice/generate` records a run in
`questionGenerations` and returns at once; `lib/server/question-bank.ts` writes
the questions after the response with `after()`. The prompt
(`buildQuestionBankPrompt` in `lib/practice.ts`) carries the unit's material,
the sections taught so far, weak concepts, existing concept names to reuse, and
existing questions to avoid. The reply is JSON in the lesson quiz format plus
one short recap per concept. `parseQuestionBank` validates each question with
the same rules as lesson quizzes; invalid ones are dropped and counted.
`extractJsonObject` repairs LaTeX backslashes the model leaves unescaped, which
used to fail whole batches.

Most questions are single choice or multiple answer, because that is what the
exams ask. About a quarter use the recall formats where they fit: cloze for a
key term or value, ordering for real sequences, matching for paired facts, and
code output for short deterministic programs (see `docs/learning-core.md` for
how each is scored). Ordering and matching items are shuffled with a stable
seed, so the browser and server always agree on the order shown.

A unit's first bank starts automatically, once, as soon as its Teach session
has an outline (`startFirstQuestionBank` in `lib/server/question-bank.ts`,
called from the Teach turn in `lib/server/chat-turn/teach.ts`), so
Practice and Review have questions by the time the pre-check is done. When the
outline lists concepts, every generated question is tagged with one of them.
Later batches are written on request from the Practice screen.

## Saving chat quizzes

A quiz in a chat reply can join a unit's question bank. When the chat belongs
to a module, each finished quiz offers **Save to practice** with the module's
units (the chat's own unit, or the one studied most recently, first).
`POST /api/practice/save-quiz` re-reads the quiz from the saved reply, so the
browser only chooses which quiz and which unit, and `practice.saveChatQuiz`
stores it as a learning item with `origin: "chat"` under a concept of that
unit. Its `teachKey` (`<messageId>:<quizId>`) makes saving twice return the
same question, and `practice.chatQuizTargets` tells the chat which quizzes are
already saved. Saved questions are drilled and shown in the feed like
generated ones.

## Drills

`/projects/[projectId]/practice/drill` asks ten questions, optionally for one
unit (`?unit=`), only weak topics (`?focus=weak`), or only chosen concepts
(`?concepts=<id>,<id>`, at most 30, as [Refresh](refresh.md) links to). `practice.drill` orders them with `selectDrillQuestions`
(`lib/drill.ts`): questions answered wrongly first, then concepts due for
review, then unanswered questions on weak concepts, then the rest, avoiding the
same concept twice in a row. The deck is fetched once per drill so answering
does not reshuffle it. Answers go to `POST /api/learning/answer`.

A finished drill shows the session summary (`components/progress/session-summary.tsx`):
XP earned, accuracy, and time; each concept answered with its current strength;
today's goal and streak; then the missed questions with Ask Blitz.
`progress.sessionSummary` counts answers and Teach milestones from the drill's
start, limited to the module and, when set, the unit.

`conceptStrength` classifies a concept as new, weak, learning, or strong from
its review history.

## Ask Blitz

Drills, weak topics, exam results, the Review feed and Refresh cards all offer **Ask Blitz**. It
opens an ordinary chat in the side pane (`LearningSidePane`), with what the
learner is looking at attached and an unsent message in the composer. The page
stays where it was, and nothing is ever added to the unit's lesson.
`useAskBlitz` and `AskBlitzLayout` (`components/projects/ask-blitz-pane.tsx`)
hold the pane for all of them.

| Asked from | Attached | Message |
| --- | --- | --- |
| A drill question that was missed | The question, as the chat's card | `missedQuestionPrompt` (`lib/drill.ts`) |
| A weak topic | The topic, its units and score as text, and the project | `topicPrompt` |
| A topic in exam results | The same, with its questions that lost marks | `topicPrompt` |
| An exam choice question that lost marks | The question, as the chat's card | `examQuestionPrompt` |
| An exam written answer that lost marks | The question, answer, feedback and mark scheme as text, and the project | `examQuestionPrompt` |
| A Review card | The card | `reviewCardPrompt` |
| A Refresh card | Both sides of the card and the lesson's explanation as text, and the project | `refreshCardPrompt` |

The messages and texts other than the drill's are written by `lib/ask-blitz.ts`.
A topic, a written exam question and a Refresh card have no learning item, so they go as text;
the project goes along so the chat searches its material and can cite it. That
search uses the first few words of the message, so each message names its topic
early. Before a Review card is answered the message asks for a hint, so it never
gives the answer away.

- Asking about the same thing again on that page reopens its chat. If the
  question was answered since the chat's last message, the composer starts with a
  new unsent message about the latest answer. While the first message is still
  being sent, a reopened pane waits for it rather than starting a second chat.
  Leaving the page forgets which chats it started, and so does drilling again;
  they stay in **Chat**.
- Moving to another question or card closes the pane, and so does answering one
  while the drafted message is untouched, because it no longer fits. In a chat
  already sent, the next drafted message takes an untouched one's place instead.
  The chat carries on replying after its pane closes, and words typed but not
  sent, before or after the first message, are there again when the learner asks
  about the same thing.
- A drafted message stays with its subject: it doesn't follow the learner into
  another chat opened from the pane's history. A first message spoken with
  **Talk** takes the attached content with it, as a typed one does.
- Keys pressed in the pane never answer or move past the question beside it
  (`hooks/use-quiz-shortcuts.ts`).

## Exam prep

The Practice screen's Exam prep section holds past papers and mock exams:
upload a paper (with optional solutions) or write a mock from chosen units,
then sit it against the clock and get it marked, with a per-concept breakdown
whose weak topics offer Ask Blitz. See `docs/exam-mode.md`.

Choice questions on a paper are learning items with `origin: "exam"`. Their
answers update concept review, so drills and the feed learn from exams, but
`practice.drill`, `practice.feed`, and the unit question counts leave them out
so a paper's answers are never shown before it is taken.

## Review feed

`GET /api/learning/feed` serves `practice.feed`: questions and recaps from
units the learner has started (a Teach outline exists or a question was
answered), in drill order, with a recap placed before a question on a concept
that is not strong yet (at most one recap per two questions). Archived modules
are left out of the mixed feed. The cursor holds the latest 300 item IDs
shown and a count of all cards shown, which keys each card so a repeat in a
later round is a new card; when everything has been shown, a new round begins
that still skips the most recent eight. The feed never ends.

`/review` (`components/feed/feed.tsx`) loads 20 cards at a time and fetches
the next page as the learner nears the end. Explanation and recap cards show
their body at once; a question's explanation stays hidden until
`POST /api/learning/answer` returns the scored result. Multiple-answer cards
submit with **Check answers**. **Skip** records a passive event
(`POST /api/learning/event`) and moves on without counting as wrong. **Ask
Blitz** opens a chat about the card beside the feed. A picker narrows
the feed to one module; there is no topic filter, and an older `/review` link
with `topicId` opens its module's feed. A load follows at most three pages in
a row that add no new cards before it waits for the learner to scroll again.
The screen keeps at most 120 cards (`lib/learning/review-feed.ts`), dropping
ones already passed, and tracks answers and recall grades per card key, so
answering a repeated card records a new answer while retrying a lost request
reuses its event ID.

Each visit to `/review` is a **session** with a target: the number of concepts
due for review, capped at `REVIEW_SESSION_SIZE` (20), or a round of ten when
nothing is due. The header counts answers against the target and shows the current run
of right answers; reaching the target opens the session summary, and **Keep
going** carries on with the feed. The Today panel offers the same session as
"Review 20 questions, about 7 min", with what is left after it.

About half the single-choice questions that make sense without their options
start as **recall** (`lib/learning/recall.ts`): the learner answers in their
head, taps **Show answer** (`POST /api/learning/recall`, which records
nothing), then says **I knew it** or **I didn't**, which is recorded as a
self-graded answer. **Show options** turns the card back into a normal
question. Every question, here and in Teach and drills, has an **I'm
guessing** toggle; a right guess schedules sooner (see
`docs/learning-core.md`) and the Teach pre-check treats it as not known.

## XP, goals, and streaks

`lib/progress.ts` defines XP: 10 per correct answer, 4 per wrong answer, 25 per
Teach section reached, and 50 per finished unit. Runs of right answers less
than 30 minutes apart earn a combo bonus (`scoreAnswers`): +2 for the third in
a row, +4 for the fourth, up to +10. The run is scored across every answer,
not per screen, so `progress.today` returns the run still going and Drills and
Review start their run counter from it. Review floats the XP each answer
earned, and session summaries take each answer's XP from the same scoring, so
their total matches the day's. Sections and units are
logged once each in `learningActivity` by `units.recordTeachProgress`, so
restarting a unit cannot earn them again.

`progress.today` groups XP by the learner's local day (the browser sends its
timezone offset). The **streak** counts consecutive days with any study; the
daily goal (default 50 XP, set under Settings) is a separate target. Every
seven streak days earn a **streak freeze** (at most two), and a day with no
study uses one instead of breaking the streak; the week chart marks it with a
snowflake. An unfinished today never breaks the streak. `progress.today` also
returns the last seven days, the Teach session to continue, and the review
session size and time estimate.

Session summaries add the best run and name up to two concepts that one to
three more right answers in a row would make strong (`answersToStrong` in
`lib/drill.ts`).

**Exam readiness** on the Practice screen (`progress.readiness`) is the share
of the module's concepts the learner would likely recall today: the mean FSRS
recall probability with never-answered concepts counted as zero, shown with
how many concepts are practised and the recall on those.

The Today panel (`components/progress/today-panel.tsx`) sits above the Library
on the start page (`/`). It links to the Teach session to continue and to a
Review session, and stays hidden until the learner has studied.

## Daily reminder

The desktop app checks every ten minutes (`electron/reminders.mjs`). At or
after the reminder hour (default 19:00, set or turned off in Settings), if
today's goal is not met and no reminder has been shown today, it shows a
native notification. Clicking it opens the unit in progress, or the Library. Browser
and `dev:lan` sessions do not send reminders.
