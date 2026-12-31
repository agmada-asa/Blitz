# Practice, Review and progress

Practice turns what was taught into exam readiness. Every question is an
ordinary learning item, so answers from Teach quizzes, drills, and
the Review feed all update the same per-concept review history.

## Question banks

Each unit has a question bank. `POST /api/practice/generate` records a run in
`questionGenerations`, returns at once and has `lib/server/question-bank.ts` write
the questions after the response. The prompt
(`buildQuestionBankPrompt` in `lib/practice.ts`) carries the unit's material,
the sections taught so far, weak concepts, existing concept names to reuse, and
existing questions to avoid. The reply is JSON in the lesson quiz format plus
one short recap per concept. `parseQuestionBank` validates each question with
the same rules as lesson quizzes; invalid ones are dropped and counted.
`extractJsonObject` repairs LaTeX backslashes the model leaves unescaped, which
would otherwise fail the whole batch.

Questions are saved while the reply is still being written, so they can be
drilled before the turn ends. `lib/question-stream.ts` picks each finished
element of the `questions` array out of the text deltas, and the same collector
as `parseQuestionBank` validates it, so it is the question the finished reply
would give. One write is in flight at a time, and questions completed meanwhile
go in the next, each write with the recaps of its concepts (the reply holds the
recaps first). When the turn ends the whole reply is parsed as above and only
what is not yet saved is written. Claude Code is sent no reply schema for a
bank: it returns a schema-checked reply through a tool call, which would hold
every question back until the end, so it writes the JSON as text instead, as
OpenCode and Antigravity do. If that reply finishes but can't be read (broken
JSON, or no valid question), Claude Code is asked once more in the same run,
with the schema, for the questions still missing; a turn that fails, hits a
limit or is stopped is not repeated. Each ask is a background turn under the
same spending cap, and both share the run's deadline. A reply that arrives with
no text while working saves everything at the end. A turn that drops or times
out keeps the questions already finished: the run is marked failed, Practice
says how many were written, and another run skips them because the prompt lists existing questions. A run never holds more
than 30.

Most questions are single choice or multiple answer, because that is what the
exams ask. About a quarter use the recall formats where they fit: cloze for a
key term or value, ordering for real sequences, matching for paired facts, and
code output for short deterministic programs (see [learning core](learning-core.md#scoring-an-answer) for
how each is scored). Ordering and matching items are shuffled with a stable
seed, so the browser and server always agree on the order shown.

A unit's first bank starts automatically, once, as soon as its Teach session
has an outline (`startFirstQuestionBank` in `lib/server/question-bank.ts`,
called from the Teach turn in `lib/server/chat-turn/teach.ts`), so
Practice and Review have questions by the time the pre-check is done. When the
outline lists concepts, every generated question is tagged with one of them.
Later batches are written on request, by choosing the unit in the practice
quiz's card on the Practice tab.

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

## Practice quizzes

A practice quiz is called a drill in the code and in its address, which keeps
older links working. `/projects/[projectId]/practice/drill` asks ten questions,
or up to 100 with `?count=`, optionally for one unit (`?unit=`), only topics of
some strengths (`?strength=weak,new`), or only chosen concepts
(`?concepts=<id>,<id>`, at most 30). `?focus=weak` is the earlier way to write
`?strength=weak`. `lib/practice-quiz.ts` writes and reads these.

The card on the Practice tab (`components/practice/practice-quiz-panel.tsx`)
counts topics and questions by strength from `practice.overview`, for the
project or the chosen unit. It offers only amounts there are enough questions
for, ending in **All** while one quiz can hold them. A topic only exam papers
cover counts as a topic but has no questions to ask.

A unit's **Practice** tab (`?tab=test`) is the same drill, with ten questions
over that unit. `practice.drill` orders them with `selectDrillQuestions`
(`lib/drill.ts`): questions answered wrongly first, then concepts due for
review, then unanswered questions on weak concepts, then the rest, avoiding the
same concept twice in a row. The deck is fetched once per drill so answering
does not reshuffle it. Answers go to `POST /api/learning/answer`.

A finished drill shows its results (`components/study/study-results.tsx`): the
score, the topics answered incorrectly with a link to each one's place in the
lesson, the XP earned, **Restart**, and **Retry incorrect**.
`progress.sessionSummary` counts the XP from the drill's start, limited to the
module and, when set, the unit.

`conceptStrength` classifies a concept as new, weak, learning, or strong from
its review history.

## The question screen

Practice quizzes, a unit's Practice tab, Review and Questions share one
screen in `components/study/`:

- `StudyScreen` is the frame: one reading column, and a bar at the bottom that
  always holds the next step. `StudyMessage` and `StudyLoading` fill the same
  space when there is no question.
- `QuestionView` draws a question of any type and its answer controls. It holds
  no state.
- `QuestionStep` asks one question and checks it straight away. Choosing an
  option checks it; the other types have **Check answer**. Before the answer it
  offers **Hint**, **Skip** and **Mark as a guess**. Afterwards it says
  **Correct** or **Incorrect** with the explanation, and the bar holds **Ask
  Blitz** beside **Next**, with **View in lesson** as a small link.
- `StudyResults` ends every round.
- `useQuestionAsk` keeps the Ask Blitz message in step with the question.

`lib/study-question.ts` turns each screen's own question into the shape they
share.

## Ask Blitz

Every page of a module offers **Ask Blitz** in its header, and questions, exam
results and cards offer it about themselves. It opens an ordinary chat in the side pane (`LearningSidePane`), with what the
learner is looking at attached and an unsent message in the composer. The page
stays where it was, and nothing is ever added to the unit's lesson.
`useAskBlitz` and `AskBlitzLayout` (`components/projects/ask-blitz-pane.tsx`)
hold the pane for all of them. Once the chat is saved, **Open in Chat** in
its **⋯** menu opens it on the Chat page, with any unsent text (`holdAsk`).

| Asked from | Attached | Message |
| --- | --- | --- |
| A question answered incorrectly | The question, as the chat's card | `missedQuestionPrompt` (`lib/drill.ts`) |
| The results of a practice quiz, test or Review round | The score and the questions answered incorrectly as text, and the project | `roundPrompt` |
| A page with nothing more particular on it | The project and what the page is, as text | None |
| A topic in exam results | The topic, its units, score and questions that lost marks as text, and the project | `topicPrompt` |
| An exam choice question that lost marks | The question, as the chat's card | `examQuestionPrompt` |
| An exam written answer that lost marks | The question, answer, feedback and mark scheme as text, and the project | `examQuestionPrompt` |
| A unit's card | Both sides of the card and the lesson's explanation as text, and the project | `refreshCardPrompt` |

The messages and texts other than the first are written by `lib/ask-blitz.ts`.
A topic, a written exam question and a unit's card have no learning item, so they go as text;
the project goes along so the chat searches its material and can cite it. That
search uses the first few words of the message, so each message names its topic
early. Before a question is answered the message asks for a hint, so it never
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

## Exams

The Practice tab lists past papers and mock exams together under **Your exams**.
Its **Mock exam** box writes one to the learner's request, and **Add past paper**
adds a real one (with optional solutions). The learner takes it against the clock and gets it marked,
with a per-concept breakdown whose weak topics offer Ask Blitz. See [exam mode](exam-mode.md).

Choice questions on a paper are learning items with `origin: "exam"`. Their
answers update concept review, so drills and the feed learn from exams, but
`practice.drill`, `practice.feed`, and the unit question counts leave them out
so a paper's answers are never shown before it is taken.

## Review feed

`GET /api/learning/feed` serves questions and recaps from
units the learner has started (a Teach outline exists or a question was
answered), in drill order, with a recap placed before a question on a concept
that is not strong yet (at most one recap per two questions). Archived modules
are left out of the mixed feed. The cursor holds the latest 300 item IDs
shown and a count of all cards shown, which keys each card so a repeat in a
later round is a new card; when everything has been shown, a new round begins
that still skips the most recent eight. The feed never ends.

A page is read in parts, because every question of a large account is more
than one Convex query may read (16 MB). `lib/server/review-feed.ts` asks
`practice.feedModules` for the started units, `practice.feedCandidates` for
each module's ranking data, ranks them with `planFeedPage`
(`lib/feed-plan.ts`) and reads the chosen cards with `practice.feedCards`. The
ranking reads take no clock or session state, so Convex answers them from its
cache until that module changes. One module is still read whole, which allows
it roughly 12,000 items. `practice.feed` is the earlier single query, kept for
a server from the previous release, and for the moment after an update when the
database has only that release's functions. Other screens show **Finishing an
update…** and try again by themselves in that moment (`app/error.tsx`).

`/review` (`components/feed/feed.tsx`) shows one card at a time on the
[question screen](#the-question-screen). It loads 20 at a time and fetches
the next page as the learner nears the end. Explanation and recap cards show
their body at once; a question's explanation stays hidden until
`POST /api/learning/answer` returns the scored result. **Skip** records a
passive event (`POST /api/learning/event`) and moves on without counting as
incorrect. A picker narrows
the feed to one module; there is no topic filter, and an older `/review` link
with `topicId` opens its module's feed. A load follows at most three pages in
a row that add no new cards before it waits for the learner to move on again.
The screen keeps at most 120 cards (`lib/learning/review-feed.ts`), dropping
ones already passed, and tracks answers and recall grades per card key, so
answering a repeated card records a new answer while retrying a lost request
reuses its event ID.

Each visit to `/review` is a **session** with a target: the number of concepts
due for review, capped at `REVIEW_SESSION_SIZE` (20), or a round of ten when
nothing is due. The header's line fills a segment per answer and shows the current run
of right answers; reaching the target shows the results, and **Review
more** carries on with the feed. The Library offers the same session with its
size and rough time. No screen shows how many concepts are due in total.

About half the single-choice questions that make sense without their options
start as **recall** (`lib/learning/recall.ts`): the learner answers in their
head, taps **Show answer** (`POST /api/learning/recall`, which records
nothing), then marks themselves **Correct** or **Incorrect**, which is recorded
as a self-graded answer. **Show options** turns the card back into a normal
question. Every question, here and in Teach and drills, has a **Mark as a
guess** toggle; a right guess schedules sooner (see
[learning core](learning-core.md#review-scheduling)) and the Teach pre-check treats it as not known.

## XP, goals, and streaks

`lib/progress.ts` defines XP: 10 per correct answer, 4 per wrong answer, 25 per
Teach section reached, and 50 per finished unit. Runs of right answers less
than 30 minutes apart earn a combo bonus (`scoreAnswers`): +2 for the third in
a row, +4 for the fourth, up to +10. The run is scored across every answer,
not per screen, so `progress.today` returns the run still going and Drills and
Review start their run counter from it. Results and session summaries take each
answer's XP from the same scoring, so
their total matches the day's. Sections and units are
logged once each in `learningActivity` by `units.recordTeachProgress`, so
restarting a unit cannot earn them again.

`progress.today` groups XP by the learner's local day (the browser sends its
timezone offset). The **streak** counts consecutive days with any study; the
daily goal (default 50 XP; **Settings › General** offers 30, 50, 100 or 150, and the server accepts 10 to 500) is a separate target. Every
seven streak days earn a **streak freeze** (at most two), and a day with no
study uses one instead of breaking the streak; the week chart marks it with a
snowflake. An unfinished today never breaks the streak. `progress.today` also
returns the last seven days, the Teach session to continue, and the review
session size and time estimate.

So that answering or a new minute does not reread months of history, the app
reads that summary in two queries and joins them (`hooks/use-today.ts`,
`summarizeToday`): `progress.todayHistory` covers the days before today and only
runs again when the day changes or an older answer arrives late, and
`progress.todayLive` covers today, the lesson to continue and the due concepts,
counted up to one review session. The last two answers are saved in the browser
(`lib/client/last-today.ts`), so the Library's Today panel opens on them, brought
up to the current day, until the live ones arrive. `progress.today` returns the whole summary,
with the exact due total, for the MCP server, reminders and older tabs. A unit
header's XP comes from `progress.unitXp`, which reads the unit's own answers and
the few before each sitting that can affect its combo bonus.

**Exam readiness** on the Practice tab (`progress.readiness`) is the share
of the module's concepts the learner would likely recall today: the mean FSRS
recall probability with never-answered concepts counted as zero. It covers the
whole module, whichever unit the practice quiz is set to.

The Today panel (`components/progress/today-panel.tsx`) sits above the projects
in the Library (`/`). It links to the Teach session to continue and to a
Review session, and stays hidden until the learner has studied. Before the
first project, the Library shows the steps to get started instead
(`components/library/get-started.tsx`).

## Daily reminder

The desktop app checks every ten minutes (`electron/reminders.mjs`). At or
after the reminder hour (default 19:00, set or turned off in Settings), if
today's goal is not met and no reminder has been shown today, it shows a
native notification. Clicking it opens the unit in progress, or the Library. Browser
and `dev:lan` sessions do not send reminders.
