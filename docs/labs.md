# Labs

A lab is a small interactive app made for one project: a simulator, a game, a marked exercise or a tool. The learner asks for it in a sentence, an agent writes it, Blitz tries it out, and it stays in the project to open again.

## The screens

- `/projects/[projectId]/labs` renders `LabsHub`, the project's **Labs** tab: the request box, the project's labs with their best score or what is happening to them, and the examples.
- `/projects/[projectId]/labs/[labId]` renders `LabView`: the shared `PageHeader` over the lab, which fills the rest of the screen. It counts as a study page (`lib/study-routes.ts`), so on phones the bottom navigation is hidden, as in Teach.
- `/projects/[projectId]/labs/examples/[slug]` renders `ExampleView`. Nothing is saved until **Add to project** copies the example into the project as an ordinary lab.

**Ask Blitz** opens a chat beside the lab with the text on the lab's screen attached (`labContext` in `lib/ask-blitz.ts`). A lab can also offer its own question through `askBlitz`, which opens the same chat with the question typed and not sent. Answers never go inside a lab.

## The kit

Labs are written in JSX against a fixed set of components, not raw HTML and CSS. `lib/labs/api.d.ts` is the whole of what a lab can import from `"blitz"`, and it does three jobs: it is what the agent reads in its prompt, what the agent's code is type-checked against, and the type `components/labs/kit/index.tsx` must satisfy. Change it and all three follow.

The kit's components are built from Blitz's own (`components/ui`) and tokens (`app/theme.css`), so labs follow the theme, the accent and any later change to those components. `Stage` is an SVG surface for whatever the kit can't draw. `className` does nothing in a lab.

A lab's frame can load nothing, so `node scripts/build-lab-kit.mjs` bundles the kit with React into `public/labs/kit.js` and `kit.css`. Run it after changing the kit, the tokens or an app component the kit uses. The output is committed, and a test fails when it is out of date. SQLite (`sql.js`) is added only to labs that use `useDatabase` or `openDatabase`, and is read from the installed package by `GET /api/labs/sqlite`.

Labs already made carry their own compiled code and run against the current kit, so don't remove or rename anything in `api.d.ts`; add to it.

## The sandbox

A model wrote the code, possibly after reading a document someone else wrote, so it is treated as untrusted. It never runs on the server or with the learner's permissions. `lib/labs/document.ts` puts it in two nested iframes with `sandbox="allow-scripts"`:

- The lab has an origin of its own, so it can't reach Blitz's page, cookies, storage or data.
- The policy allows inline code and `data:` or `blob:` media, and no address at all. `frame-src 'none'` on the outer frame also stops the lab navigating itself to an address, which a single sandboxed frame can still do and which would carry data out in the URL.
- The one way out is a message, and `parseLabMessage` (`lib/labs/protocol.ts`) checks each one's shape and size. A lab can save a value, record a score, ask to open a chat, and report a crash.

What this doesn't cover: WebRTC isn't governed by the policy. The compiler refuses `RTCPeerConnection`, but that is a check on names, not a boundary. Neither are hints to look up an address's name (`dns-prefetch`), which the document asks the browser not to follow. The frame holds only the lab's own code, its saved progress and its scores. A frame also shares a process with Blitz, so a lab stuck in a loop would freeze the page; `compileLab` puts a limit of two seconds in every loop, after which the lab stops with an error.

Anything that needs real Python, MySQL or a compiler doesn't fit here and isn't supported. It needs a disposable virtual machine.

## Making one

Runs are kept on the lab (`run` in `convex/labs.ts`). `POST /api/labs` creates a lab and `POST /api/labs/run` starts a change, a fix or a retry; both return at once and run `runLabBuild` (`lib/server/labs/build.ts`) with `after()`.

1. The agent gets the rules, the kit's API, the module's name and units, the chosen unit's material (up to `MAX_LAB_MATERIAL_CHARACTERS`) and the request. It uses the **Teaching and chat** model with reasoning raised to at least high. It is only asked for text, and replies with a title, a summary and one file. Claude Code gets no tools; Codex runs in a read-only sandbox with no network, as Blitz's other background work does.
2. `compileLab` (`lib/server/labs/compile.ts`) type-checks the file against the kit, refuses imports and globals a lab can't use, requires exported `checks`, and adds the loop limits. Problems go back to the agent with their lines, up to twice.
3. The draft waits as `checking`. `LabChecker`, in the app shell, runs it unseen in any open Blitz window, in the same sandbox at phone width: it must open without errors, fit the screen, pass its own checks and survive every button being pressed (`checkLab` in `components/labs/kit/runtime.tsx`). With no window open, it waits for one. A window claims a draft first (`claimCheck`), and one started `MAX_LAB_CHECK_TRIES` times without a report fails, because it has probably frozen Blitz.
4. `POST /api/labs/checked` takes the report. A draft that passed becomes the lab. One that didn't goes back to the agent with what broke, up to twice, and then the run fails with a reason.

The checks are the agent's own, so passing shows the lab is consistent with itself: a model answer is accepted, typical mistakes are not, a simulation gives known results. It doesn't prove the subject content is right.

A change never touches the version in use until the new one has passed. The version before it is kept, and **Undo last change** swaps them. A run with no news for `LAB_RUN_LEASE_MS` is shown as stopped, with **Try again**.

## Progress

A lab's code starts fresh every time. What the learner did is kept apart from it: `labProgress` holds the values saved with `useSaved` as one JSON object, and `labAttempts` holds scores. A lab is used on one page at a time, so an old copy can't write over newer work: starting it (`openProgress`) puts that page's ID on the row, `saveProgress` ignores any other page, and a page that has lost the lab says so with **Carry on here**. Coming back to that page carries on by itself. Work done on a page with no connection is lost if the lab is opened somewhere else before it reconnects. Both survive closing the lab, changing it and undoing a change. **Start over** clears progress and keeps scores; deleting a lab deletes everything. Scores don't count towards XP, reviews or weak topics.

## Examples

`lib/labs/examples.ts` lists the examples and `lib/labs/examples/<slug>.tsx` holds their code. Each was made by Blitz from the request shown with it. To add one, ask for a lab, check its facts and use it yourself, then copy its code and add an entry with the exact request. They are type-checked with the kit by `tests/labs.test.ts`, and left out of the app's own type check and lint because they import `"blitz"`.

Ten subjects are there now. They are as Blitz wrote them, apart from small fixes made by hand after review: wording in `july-crisis.tsx`, `ear-trainer.tsx` and `mutate-a-gene.tsx`, how `stroop-test.tsx` reads a written conclusion, which small words count in `mark-up-a-sonnet.tsx`, what `mutate-a-gene.tsx` says when a stop comes before a later change, two hidden rows in `sql-exam.tsx`, a button in `who-pays-a-tax.tsx`, and the gap between two sounds in `ear-trainer.tsx`. Their facts were checked by hand or against a source: the gene against NCBI's NM_000518.5, the sonnets against Project Gutenberg's text.
