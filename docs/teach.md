# Teach

Teach is how Blitz gives a lesson. A module (a project in the app) is split
into **units**, usually a week or a lecture. Opening a unit starts a live
session that teaches the unit's own material straight away, with an outline,
citations, interactive blocks, and quizzes that count as study evidence.

## Flow

1. **Add material.** `Add material` creates a unit (titled by
   `suggestUnitTitle` from the filenames) and uploads each file into it; see
   [adding material](source-import.md). A source is ready as soon as its text
   is extracted; there is no generation step. Sources found with **Find
   sources** are imported into a unit the same way; see [Find
   sources](research.md).
2. **Open the unit.** `/projects/[projectId]/learn/[unitId]` renders
   `components/learn/teach-session.tsx`. `units.startTeach` returns the unit's
   session, a workspace chat with `purpose: "teach"`, creating it on first visit.
   An empty session sends `Teach me this unit.` automatically.
3. **Teach turns.** The Teach screen posts to the ordinary `POST /api/chat`.
   For a Teach chat, the route loads `units.teachContext`, uses the unit's
   project folder as a read-only workspace, and builds the prompt with
   `buildTeachPrompt` (`lib/teach.ts`). The first turn, or any turn whose
   provider session was lost, carries the unit's extracted text (320,000
   characters, shared fairly across files), the agreed outline, and the dialogue
   so far. Later turns send only the learner's message. Citable passages are the
   unit's chunks, ranked by `teachTurnFocus` against the section being taught.
4. **Progress.** When a turn finishes, the route parses the reply's ```outline
   and ```section blocks and calls `units.recordTeachProgress`. The first
   outline is kept, progress only moves forward, and an `auto` unit title takes
   the tutor's topic title (keeping a `Week N` prefix).
5. **Quizzes.** Answers go to `POST /api/teach/answer`, which re-reads the quiz
   from the saved reply, turns it into a learning item under a concept
   (`teach.registerQuiz`), and records the answer with
   `learning.recordAnswerEvent`. Review scheduling, Practice, and the feed read
   these like any other question. `teach.answeredQuizzes` restores answered state.
   The screen keeps it open while replies stream, so it starts from the unit's
   quiz items and reads none of the session's messages.

A lesson that came in a `.blitz` file starts with its outline and quick check in
place, and shows the sections it came with instead of having them written. See
[sharing](sharing.md#a-shared-lesson).

## The Teach screen

A unit is one page with four tabs: **Lesson**, **Practice** (a drill on the
unit), **Cards** (see [cards](cards.md)) and **Listen** (its
[recordings](project-audio.md)). `?tab=` holds the tab (`test` for Practice), so back and reload
work, and a tab stays loaded once opened, so moving between them never loses a
place. Nothing is written until the Lesson tab is opened. `?find=<topic>` opens
the lesson at the section covering a topic, which is how **Go to lesson** and
**View in lesson** work from questions and results.

The header (`components/learn/unit-header.tsx`) carries the unit title, the
tabs, **Ask Blitz**, a thin line with one segment per section, which fills as
the learner scrolls through it, and a three-dot **Unit options** menu. In the lesson the menu holds
**Pause writing** while the tutor is writing, **Voice lesson**, **Read replies
aloud** (with **Stop reading** during playback; see [voice](voice.md)),
**Sources**, **Session context** (on providers that report it), **Restart
lesson** and **End session**. The lesson opens with its contents: every section
and its state, in two columns where there is room. Choosing one scrolls to it,
and its own menu teaches it, or teaches it again.

A sitting starts when the learner opens the lesson and lasts until a three hour
gap (`lib/client/teach-sitting.ts`, kept in session storage so a reload keeps
it). **End session** opens the summary for the sitting
(`components/progress/session-summary.tsx`, backed by
`progress.sessionSummary`): XP, sections, questions, time, each topic answered
and its strength, and today's goal and streak, with **Continue lesson** and
**End session**. A finished lesson ends with links to its Practice, Cards and
Listen tabs, then the next unit.

### The same look elsewhere

The Teach screen's progress visuals live in
`components/progress/progress-path.tsx` and are reused across the app, so
progress always reads the same way:

- **Segmented bar** (`SegmentedBar`): one segment per section or unit, filled
  as far as it has gone. The Library's Continue card and the module page's next
  lesson draw a unit's sections, and Library rows draw one segment per unit.
- **Header line** (`ProgressLine` in `components/page-header.tsx`): the thin
  line along a page's header, one segment per section, question, card or unit.
  Solid (`fill`) is what the learner has been through, pale (`there`) is what
  exists and is waiting, and grey is what doesn't exist yet. A lesson and an
  exam's results fill as they are scrolled: `useReadingProgress`
  (`components/progress/use-reading-progress.ts`) measures the page once a
  frame and `lib/reading-progress.ts` works out the shares, and only the line
  redraws. A reply being written is marked `data-writing`, so its section
  doesn't count as read for being the end of the page. The rest follow
  something scrolling says nothing about: answers, cards passed, time played or
  sections taught.
- **Path** (`PathMarker`, `PathConnector`): numbered markers joined by a line
  that fills as steps are done. A lesson's contents uses it for sections, the
  module page for units (taught, up next, ahead), and the Library's first steps
  for a new learner.

Concept strength is one colour fading out (strong, learning, needs work) with
grey for not practised, so it stays readable in every accent theme.

## Protocol

The tutor's rules live in `TEACH_RULES` in `lib/teach.ts`:

- The first reply opens with ```outline JSON (`title`, 3–8 `sections`, each
  with 2–5 `concepts`: the distinct examinable ideas it teaches). The parser
  keeps at most 12 sections of 6 concepts (`lib/teach-limits.ts`). Quizzes and
  question banks tag questions with these names, so review is scheduled per
  idea rather than per section. Older outlines have no concepts and fall back
  to section titles.
- The first reply then runs a **pre-check** instead of teaching: a ```precheck
  marker and 4–6 quizzes across the sections. The Teach screen shows it as
  "Quick check" with **Skip**, and **Start lesson** once a question is
  answered. Start lesson (sent as `Plan my lesson`) goes with the learner's
  saved answers (`teach.precheckResults`, never trusted
  from the browser) and the tutor replies with a ```plan block marking each
  section `skip`, `skim`, or `teach`, and nothing else. Once the plan is
  saved, the Teach screen sends `Next section` itself, and from then on Blitz
  walks the outline (`teachTurnInstruction`): each turn names the section to
  teach and asks for a shorter one where the plan says skim, so the tutor never
  chooses where the lesson goes next. The plan is saved on the chat (`teachSectionPlan`); the outline
  shows skipped sections as **Known** and skimmed ones as **Shorter**, and a
  skipped section counts as covered in unit progress. Jumping to a skipped
  section teaches it in full. A first message that is a question skips the
  pre-check.
- Every turn that carries the unit material also lists concepts from the
  module's other units that the learner knows well or is still shaky on
  (from their answers), so the tutor builds on them instead of re-teaching.
- Every reply that teaches a section starts with a ```section block holding the
  section id; the recap after the last section uses `done`.
- Quick replies (`TEACH_QUICK_REPLIES`) have fixed meanings: next section,
  deeper, another example, and re-explain. Any other message is a question. The
  dock only sends `Next section` (labelled with the section's title, or
  `Finish lesson` after the last one); the others stay for saved sessions, and for follow-up chips that
  still reach the lesson. Practice, exam results and Review never send anything
  here: [Ask Blitz](practice.md#ask-blitz) opens a chat beside them instead.
- Interactive blocks (quiz, steps, viz, followups) follow
  `INTERACTIVE_BLOCKS_PROMPT` in `lib/interactive-blocks.ts`. Malformed blocks
  fall back to visible code; outline and section markers are hidden everywhere.
- A section shows real data and output as code where the idea is about data or
  code, and never mentions the pre-check, the plan, or the course material
  itself. Extracted slide text loses crosses and highlights, so the tutor
  treats an example that looks wrong as a deliberate wrong example and calls
  the material wrong only when certain, once, never in the recap.

## Asking about the lesson

The dock is one button as wide as the lesson's text: the next section by name,
or the one being written while the tutor works (`Pause writing` is in Unit options). Questions go to a
side chat on the right
(`LearningSidePane`, the same panel as source citations). It is an ordinary
chat in the module, remembered on the session as `teachSideChatId`, and it keeps
its own provider conversation: asking never moves the lesson on or fills its
context, and works while the tutor is writing. Starting the unit over starts a
new side chat, and past ones stay in chat history.

There are three ways in (`teach-ask-overlay.tsx`):

- a faint Blitz mark in the margin beside the line being read, shown while the
  learner scrolls or moves the pointer. Hovering turns it accent and highlights
  what it would quote; pressing opens the chat with that quoted.
- selecting text, which shows an **Ask Blitz** button under the selection. Typing
  does the same as the button and starts the question
  (`hooks/use-typing-on-selection.ts`), except in a voice lesson, which has no box
  to type in.
- **Ask Blitz** in the header, which opens the chat with nothing quoted.

The mark quotes one sentence of prose, or a whole component (table, code,
diagram, displayed maths, quiz, and so on), because part of those means little.
`lib/client/lesson-passage-dom.ts` reads the passage, with maths as TeX and a
diagram as its source, and paints the highlight with the CSS Custom Highlight
API. A quote is sent as an annotation whose note is the question, shown above
the question in the chat. The section it came from goes along once as an
attachment, and the quoted words count towards which source passages are
offered for citation. Sending with no text asks `Explain this.`

## Redoing a section

A taught section's menu in the lesson's contents offers this under **Teach
again**, and a section redone earlier says how it was redone.

Asking to redo a section replaces its reply in place: more simply, from
a worked example, or shorter
(`TEACH_REDO_STYLES` in `lib/teach.ts`). The route rewinds the runtime thread
to before that reply's turn, sends the original request again with the chosen
steer, and deletes the replaced request and reply once the rewind succeeds
(`workspaceChats.dropReplacedMessages`); the new reply is marked with how it
was redone. Quiz answers given in the replaced reply stay in the learner's
study history. It is offered on Codex and Claude Code only, and never on the
opening reply, which Claude Code cannot rewind past. If a rewind fails, the
new reply is added after the old one instead.

## Writing ahead

Once a section is in the lesson, Blitz writes the next one while the learner
reads (`writeAhead` in `lib/server/chat-turn/ahead.ts`), so **Next** shows it
with no wait. It stays one section ahead, starts after any compaction, and only
follows a reply: opening an old lesson writes nothing. It needs a provider that
can copy a session, so OpenCode and Antigravity lessons are written on Next.

- **On a copy.** The section is asked for exactly as Next would, on a fork of
  the lesson's session. The lesson's messages, progress and session don't change
  until Next is pressed, so a section nobody reads is deleted with its copy.
- **Finished.** It waits in `preparedSections`, at most one a lesson. Next puts
  it in the lesson (`preparedSections.take`), which carries on in the copy; the
  old session is deleted. Then the one after it is written.
- **Still being written.** Next starts an ordinary turn that follows the writing
  already under way (`claimAhead`), if its session, model and whole prompt are
  what the turn would send. Otherwise the turn asks for itself.
- **Thrown away** when the lesson goes anywhere else: a jump, a redo, a
  compaction, an update, a move to another provider, or a restart.
- **Never a failure.** If it can't be written, for a usage limit or anything
  else, only the server log says so, and Next asks for it again.
- **Voice lessons** write ahead to be read aloud. Only a voice lesson uses such a
  section; it can also use an ordinary one.
- **A double click moves on once.** The section can land between the two clicks,
  so Next is ignored for 0.7 seconds after it does (`NEXT_AGAIN_MS`).

A restart of Blitz loses only a section still being written, and its copied
session can stay behind in the Codex or Claude app. An update waits for it. A
copy that is made but then fails to open stays behind too, as Blitz never
learns its ID.

The learner's quiz answers don't reach the tutor on Next, so nothing is lost by
writing before they answer. In 54 lessons, the median section took 20 seconds to
write and was read for six and a half minutes (December 2026).

How it arrives is under [motion](motion.md#a-section-that-was-already-written).

## Long sessions

After each turn the route saves the runtime's context usage on the chat
(`contextUsage`). **Session context** in Unit options shows the usage and opens
a details dialog that breaks it down where the runtime does (Claude Code;
Codex reports only the total) and offers
**Compact now** (`POST /api/teach/compact`).

Each message carries only what the session doesn't hold yet. The first one sends
the rules and the unit's material; after that, the passages a section can cite
are listed by how they start, because the material already has their text
(`turnCitations` in `lib/server/chat-turn/citations.ts`). A passage goes in full
when it's from past the part of the material that was sent, or when Blitz can't
be sure the session has it: after a compaction, a reply that failed or was
stopped, a redo, or a restart of Blitz (`held-passages.ts`). In one lesson from
three lecture PDFs that took a message from about 24,000 new tokens to 5,000
(December 2026).

Once the context passes 80% (`AUTO_COMPACT_PERCENT` in `lib/context-usage.ts`),
Blitz compacts the thread when the reply finishes, while the learner reads it
(`compactFullLesson` in `lib/server/teach-compaction.ts`). It's the same as
**Compact now**, so nothing can be sent until it's done. If it couldn't run, the
lesson is in a call, or the reply only planned the lesson, which then goes on by
itself, the next turn compacts before it starts instead. A compacted thread may
lose detail of early sections, so the turn after any compaction, automatic,
requested, or the runtime's own, restates the rules, the unit material, the
outline, the plan, and the position, but not the dialogue, which the runtime's
summary covers. A turn that restated is never followed straight away by another
automatic compaction, so a small context window cannot loop.

A reply that still runs out of room mid-way is finished after compacting: the
end of what it wrote is quoted back and the tutor carries on from there, with
"The session ran out of room. Blitz compacted it and is finishing this reply."
shown meanwhile. Each compaction appears in the lesson as a divider such as
"Session compacted at 84% · sections 1 to 5 summarised · outline and plan
kept". If compacting cannot free enough room, the failure says so instead of a
generic error. OpenCode sessions show no meter and never compact.

## New material in a taught unit

When files are added to a unit that has already been taught, the lesson
doesn't pick them up on its own. The Teach screen shows a notice with
**Update lesson**, which revises the outline and plan to cover the new files
while keeping progress and past answers. See [lesson updates](lesson-updates.md).

## Measuring speed

```bash
node --experimental-strip-types scripts/benchmark-teach.ts "<folder>" --match "Week 1" --title "Algorithms benchmark" --teach
```

The script imports the folder into a new module as one unit and reports time
to ready per file. `--teach` also runs the first Teach turn, on your plan, and
reports time to first words and to the finished first section. `--prewarm` sends
the same [prewarm request](providers.md#lifetime) as opening a lesson does, so
run it with and without to see what that saves.

On 10 October 2026, a week of three transcripts and three slide PDFs was ready
in 1.8 seconds. Without the prewarm, the first words came about 13 seconds after
opening the unit, and the first section finished within a minute.

## Known limits

- Whole textbooks import (up to 3,000 PDF pages or 20 million characters) and
  become module-wide **reference books** when their text exceeds 600,000
  characters. Their sections are written in batches; Teach searches them each
  turn with the unit topic plus the section being taught and adds up to six
  passages, of at most 2,500 characters each, cited at their page even past the
  450 KB excerpt stored on the source row. A book uploaded seconds before
  teaching may not be searchable for the first turn.
- Citations open the cited page, slide, timestamp, or heading as described
  in [chat citations](chat-citations.md). Slides are drawn from the original
  deck and Word documents shown as documents, but charts, SmartArt and some
  effects are left out (see [source extraction](source-extraction.md#showing-the-original)).
- Interactive pages run in a sandbox with no network access or Blitz data
  beyond their own state (see [interactive pages](interactive-blocks.md#the-sandbox)).
  Treat source-driven prompt injection as possible all the same.
