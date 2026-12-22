# Refresh

Refresh replays a unit the learner has already been taught as flashcards, for going back over it before an exam. The cards come from the learner's own Teach lesson, not the source files, so they say things the way the learner first learnt them.

## The screen

`/projects/[projectId]/refresh/[unitId]` renders `RefreshSession` (`components/refresh/refresh-session.tsx`), which loads `refresh.forUnit` and hands a ready deck to `RefreshPlayer` (`components/refresh/refresh-player.tsx`).

- The deck is an intro card (what the unit covers and the thread through it), then for each part a divider card (its title and why it comes there) followed by that part's cards.
- A card shows a term on the front. **Flip** (or a tap) shows the idea, an optional example, an optional line from the lesson, and an optional **Watch out**. **Got it** moves on.
- **Ask Blitz** turns the card over, marks it, and opens a chat about it in the side pane (see [Ask Blitz](practice.md#ask-blitz)). The chat gets both sides of the card, the lesson passage the card points at and the names of the sources that passage cites (`refreshCardContext` in `lib/ask-blitz.ts`), along with the module. Moving to another card closes the pane, and asking about the same card again reopens its chat. The done screen lists marked cards and links **Practise these** to `practice/drill?unit=…&concepts=…`, with only concepts that have practice questions. When none do, it drills the whole unit.
- **Missed in practice** is live: a card is tagged when its concept's strength (`conceptStrength` in `lib/drill.ts`) is `weak`. Cards match practice concepts by name, normalised by `refreshConceptKey`.
- Keys: Space or Enter does the main action when no button has focus, A opens **Ask Blitz**, and the arrow keys go back and forward. They do nothing while the chat is open. On touch, swiping left does the main action and swiping right goes back. With reduced motion, the flip and card entrances are instant.
- Only the chats are saved while playing. Refreshing isn't scored and doesn't move Teach progress.

Entry points are the unit menu on the project page (for any unit with a taught section) and the **Every unit is taught** card, which offers the most recently studied unit.

## Writing a deck

Runs are rows in `refreshDecks`. `refresh.start` holds a ten-minute lease per unit, like question banks. `POST /api/refresh/generate` starts a run and writes it with `after()`. `finishTeachTurn` also starts one, when the tutor's `done` marker finishes a unit and the unit has never had a deck. The Refresh screen starts one by itself the first time a taught unit without a deck is opened.

`runRefreshDeck` (`lib/server/refresh-deck.ts`):

1. Loads the Teach session through `refresh.lessonContext`.
2. Reads the lesson with `readTaughtLesson` (`lib/refresh.ts`), which takes its replies from `taughtReplies`. Replies still being written, and redos that stopped part way while their original is still there, are dropped first, so a section keeps its earlier version until a redo finishes. A stopped reply with nothing to fall back on (a first explanation, or a redo whose original was rewound away) stays. The rest are arranged with `arrangeTeachReplacements`, so a section taught again in place replaces its earlier version, and a redo that taught another section stays out, as Teach leaves it uncounted. Each reply with a ```` ```section ```` marker starts that section, and unmarked replies (answers and extra examples) belong to the section being taught. A section opened again later, as a lesson update does for a changed section, starts over without its superseded version. The outline and pre-check reply, the unit recap and anything after it are left out. Each reply is split into top-level Markdown blocks, with headings joined to the next block and quick checks and follow-up chips dropped. Blocks are numbered across the lesson, up to `REFRESH_LESSON_BUDGET` characters.
3. Sends `buildRefreshPrompt` with the numbered blocks, with citation chips removed and prose wrapped in a citation link kept. The reply is checked against `refreshDeckSchema` with the **Practice questions** model setting.
4. Checks the reply with `parseRefreshDeck` before saving. A card must name a taught section, have a front and an idea, not repeat an earlier front, and cite at least one block from its own section. Its passage comes from one tutor reply: whole blocks from the first cited block to the last, so a formula or example between them stays in, plus the next block when the last ends in a colon. Cited blocks are always kept whole; when the run is longer than the passage cap, only the cited blocks (and the colon's block, if it fits) are used. It keeps just the citations it links to. A "from your lesson" line is kept only if the passage contains it, ignoring Markdown, case and typographic quotes; code keeps its characters, and a `*` or `_` between letters counts. There are at most 6 cards per part and 30 in all, and parts and cards keep the lesson's order.
5. Saves the deck with `refresh.save`, which also deletes the unit's older runs. A failed run stores a learner-facing reason through `refresh.fail`, which deletes the unit's older failed runs.

A unit counts as taught once a section has been taught (`teachTaughtSectionIds`). A unit finished with every section skipped by the pre-check has nothing to replay, so it offers no refresher.

Only lesson text goes to the provider, never the source files.

## Out of date decks

A deck records its Teach session and `lessonKey`, a hash of the lesson replies `taughtReplies` picked when the run began, with their lengths (`refreshLessonKey`). `refresh.forUnit` reports it `outdated` when the unit has a different Teach session or the lesson's key has changed: a section taught, taught again, updated or continued. Comparing the replies rather than times catches a redo that finishes with its original creation time. The screen keeps showing the old deck with **Write new cards**. `forUnit` looks up the latest ready deck on its own (`by_unit_status_startedAt`), so failed or running attempts since never hide it.

`forUnit` takes no clock, so it reruns only when its data changes and the player is never unmounted by a new argument. It returns a running run's `staleAt`; the screen compares it with its minute clock and shows a run still running past it as failed, with **Try again**.

Removing a unit deletes its decks, and deleting a project deletes all of its decks.
