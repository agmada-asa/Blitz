# Labs

A lab is an interactive app made for one project: a real tool to practise with, a simulator, a game or a marked exercise. The learner asks for it in a sentence, an agent makes it, and it stays in the project to open again.

There are two kinds, listed together:

- **App labs** are what Blitz makes now: whole apps a coding agent builds in the project's folder with whatever tools suit them. Blitz starts them, shows them and otherwise stays out of the way.
- **Single-file labs** are the ten examples and labs made before app labs. An agent wrote one file against a kit, and it runs in a sandbox in the page. They can still be used, changed and fixed.

## The screens

- `/projects/[projectId]/labs` renders `LabsHub`, the project's **Labs** tab: the request box (`LabRequest`), which works like the chat's, and a tile for each of the project's labs with its cover and what is happening to it (`LabTile`).
- `/projects/[projectId]/labs/[labId]` renders `LabScreen`, which picks `LabAppView` or `LabView` by kind: the shared `PageHeader` over the lab, which fills the rest of the screen. It counts as a study page (`lib/study-routes.ts`), so on phones the bottom navigation is hidden, as in Teach.
- `/projects/[projectId]/labs/examples/[slug]` renders `ExampleView`. Nothing is saved until **Add to project** copies the example into the project as an ordinary lab. The Labs page doesn't link to these.

**Ask Blitz** opens a chat beside the lab with the text on the lab's screen attached (`labContext` in `lib/ask-blitz.ts`). A lab can also offer its own question, which opens the same chat with the question typed and not sent. Answers never go inside a lab.

## App labs

Each folder in a project's `Labs/` folder with a readable `lab.json` is a lab, whoever made it. The folder is the record: `syncLabApps` (`lib/server/labs/app-folders.ts`) copies what it finds to the `labs` table (`convex/labApps.ts`), where the screens read it. It runs every 15 seconds while an agent with full access works in the project, when that turn ends, and when the Labs page opens or gets focus. A lab leaves the page only when its folder has gone, not when its `lab.json` can't be read, because an agent may be part way through writing it, and not while an agent is working on it. `material/` and `look/` are Blitz's own and never labs.

When a turn ends, `fingerprint` sums up each lab's code by its content. If that has changed, the lab is stopped and its `revision` goes up, which has an open page start the new one. `data/` at the top of its folder, databases and logs anywhere, installed packages, `lab.json` and pictures at the top don't count, so using a lab or changing its cover never restarts it.

`lab.json` has a `title`, a `summary`, a `start` command and a `cover`. `start` serves the app at `/` on `$HOST:$PORT`. The agent writes it last, because it is what puts the lab in front of the learner.

### What the agent gets

A turn with full access to a project's folder may build labs. Before it starts, `prepareLabsFolder` writes into `Labs/`:

- `AGENTS.md`, the guide (`lib/server/labs/app-guide.ts`), and a `CLAUDE.md` that points to it. A coding agent opened in the folder by hand gets the same instructions.
- `material/`, the text of the project's material with a file per unit. Blitz writes it again when it is over five minutes old.
- `look/`, Blitz's colours and font.

The guide says what makes a good lab, how it has to run, and to check it with `scripts/check-lab.ts`, which starts it the way Blitz does, photographs it at phone and computer size, and reports errors, sideways scrolling, anything loaded from the internet and a server open to the network. It checks a copy (`app-copy.ts`), so it never runs beside the lab the learner has open or answers tasks in their saved work, and `--serve` leaves a copy running for the agent to use. A copy shares the computer's ports, so the guide has anything besides the app take a free one each time: a database on a fixed port would be the learner's own. It sets no stack and no list of components. To change how labs turn out, change the guide.

### Its cover

The agent chooses what its lab is shown with (`lib/labs/cover.ts`):

- `"cover.svg"`: art it drew, or any SVG, PNG, JPEG or WebP beside `lab.json`.
- `{ "icon": "database", "color": "yellow", "background": "violet" }`: one of Blitz's icons on one of eight colours. Every light colour can be read on every background, which a test checks.
- `"preview"`: a picture of the lab, which `scripts/check-lab.ts` leaves in `.check/`.

Art that is missing or can't be shown falls back to the preview (`lib/server/labs/app-cover.ts`), and with no preview the page picks an icon from the title (`defaultLabCover`), as it does for single-file labs. `GET /api/labs/apps/cover` serves the pictures. It lets an SVG do nothing but draw, because one opened as a page would otherwise run as part of Blitz. A new cover, title or summary doesn't restart the lab.

To add an icon, name it in `LAB_ICONS` and give it a glyph in `components/labs/lab-cover.tsx`.

### From a chat

`labInstructions` is part of every chat's instructions, but not a lesson's. A chat with full access to a project builds the lab itself. Any other chat replies with a `lab` block, shown as a card with **Make lab**. The button is the learner's consent: it gives that chat full access to the chosen project and sends the go-ahead.

### From the Labs page

`POST /api/labs/apps` picks a folder name, adds the lab and sends the request to `POST /api/chat` as a new chat's first message with full access. **Change this lab**, **Fix it** and **Try again** go through `POST /api/labs/apps/change` to the same chat.

Work on a lab begins by claiming it (`claim`, or `create` for a new one), so two presses, two windows or a delete can't overlap. The claim (`work` in `labAppFields`) counts as working until the chat's reply has begun and is noted on it. The page waits up to a minute for that; a slower start carries on without it (`startLabWork`). After that, a lab's progress is its chat's: `labAppState` reads whether that chat is running. Any reply with full access in that chat counts, even an ordinary question, because the agent could be changing the lab.

A lab whose chat ended without a `lab.json` says so and links to it. What went wrong with a ready lab is shown above it until **Dismiss** (`dismissError`) or more work. While an agent is said to be working, the Labs page and the lab's own page have the server check every 15 seconds (`hooks/use-labs-sync.ts`), so work cut off by closing Blitz is shown as stopped within about a minute (`endStrandedLabWork`).

The first time in each browser that a button would give an agent full access, it shows a warning (`components/labs/lab-warning.tsx`, `hooks/use-lab-consent.ts`). **Change this lab** has it in its own dialog.

### The Node.js labs run on

Labs are installed, and mostly started, with npm. Someone running Blitz from source has it. The Mac app is for people who may not, and its own Node.js is Electron's, which has no npm and doesn't fit packages with compiled parts. So `lib/server/labs/app-node.ts` downloads the official Node.js (about 53 MB, 200 MB unpacked) to `~/Library/Application Support/Blitz/node`, for the Mac app always and for any other Mac without npm. It checks the SHA-256 written in the code and runs it once before moving it into place. Nothing else on the computer changes.

- `startLabWork` and `openLabApp` make sure it is there first (`ensureLabNode`), and show why when it can't be.
- Where labs use the copy, the guide tells the agent to run `scripts/setup-lab-node.ts` first. A lab asked for in a chat is built part way through a turn, before Blitz could have set it up. It also keeps the agent on the same version as Blitz when its shell has another one, such as nvm's.
- `withLabNode` puts it first on the `PATH` of agents and labs, and of nothing else.

To move to a newer version, change `NODE_VERSION` and both SHA-256 values, from `https://nodejs.org/dist/<version>/SHASUMS256.txt`. The old copy is deleted once the new one is in place. On Windows and Linux Blitz only says that Node.js is needed. `BLITZ_LAB_NODE_DIR` puts the copy in another folder, for testing.

### Opening one

`POST /api/labs/apps/open` starts the lab (`app-server.ts`) and returns a port and a key. The lab listens on this computer only. `openLabGateway` (`app-gateway.ts`) gives it a port of its own from 43000 to 43999, the same one each time when it is free, and passes requests and web sockets on. So the lab is an ordinary site at `/` with its own origin: any framework works, and it can't read Blitz's page. The gateway listens on the network only when Blitz does (`BLITZ_LAN_ADDRESS`), and passes nothing on without the key, which it keeps in a cookie. Cookies ignore ports, so it also refuses requests that a browser says come from another site's page, other than following a link. Only a Blitz page that opened the lab can show it in a frame or hear from it. The browser sends no cookie from an iframe with `sandbox`, so one inside a lab has to carry everything it needs.

The gateway adds a small script to the lab's pages (`labBridge`). It sets the theme (`dark` and `data-accent` on `<html>`), tells Ask Blitz what is on screen, offers `window.blitz.ask(question)`, and reports the lab as in use while it can be seen. A lab nobody has used for 20 minutes is stopped, and at most four run at once. The page starts it again when the learner comes back. Until it has, what was on screen stays, because a phone that was locked may only have lost its network for a moment.

`scripts/run-lab.mjs` runs the start command and stops everything it started when Blitz stops the lab, quits or crashes. It ends once all of that has, and starting, stopping and deleting a lab take turns (`app-server.ts`), so two copies never use the same files. A program that turns itself into a daemon can't be found, so the guide tells agents not to use one.

### What this trusts

An app lab's code runs with the learner's permissions, as anything their coding agent makes does. That is a decision, not an oversight: a sandbox would limit what agents can build and differs on each system. What Blitz does do:

- Asks first, and says what full access means.
- Leaves its own settings and anything that looks like a secret, by its name or as an address with a password in it, out of the lab's environment. The lab can still read the learner's files, so this only stops secrets being passed on by accident.
- Keeps the lab's port closed to anyone without the key.

### Limits

- On Windows and Linux the learner needs Node.js and npm. A Mac without them needs the internet for its first lab.
- There is no undo for a change to an app lab.
- When two agents work in one project at once, a lab asked for in a chat can be linked to the other's chat.
- The lab is served over HTTP, so a Blitz page opened over HTTPS can't show it.

## Single-file labs

The rest of this page is about single-file labs.

## The kit

Single-file labs are written in JSX against a fixed set of components, not raw HTML and CSS. `lib/labs/api.d.ts` is the whole of what a lab can import from `"blitz"`, and it does three jobs: it is what the agent reads in its prompt, what the agent's code is type-checked against, and the type `components/labs/kit/index.tsx` must satisfy. Change it and all three follow.

The kit's components are built from Blitz's own (`components/ui`) and tokens (`app/theme.css`), so labs follow the theme, the accent and any later change to those components. `Stage` is an SVG surface for whatever the kit can't draw. `className` does nothing in a lab.

A lab's frame can load nothing, so `node scripts/build-lab-kit.mjs` bundles the kit with React into `public/labs/kit.js` and `kit.css`. Run it after changing the kit, the tokens or an app component the kit uses. The output is committed, and a test fails when it is out of date. SQLite (`sql.js`) is added only to labs that use `useDatabase` or `openDatabase`, and is read from the installed package by `GET /api/labs/sqlite`.

Labs already made carry their own compiled code and run against the current kit, so don't remove or rename anything in `api.d.ts`; add to it.

## The sandbox

A model wrote the code, possibly after reading a document someone else wrote, so it is treated as untrusted. It never runs on the server or with the learner's permissions. `lib/labs/document.ts` puts it in two nested iframes with `sandbox="allow-scripts"`:

- The lab has an origin of its own, so it can't reach Blitz's page, cookies, storage or data.
- The policy allows inline code and `data:` or `blob:` media, and no address at all. `frame-src 'none'` on the outer frame also stops the lab navigating itself to an address, which a single sandboxed frame can still do and which would carry data out in the URL.
- The one way out is a message, and `parseLabMessage` (`lib/labs/protocol.ts`) checks each one's shape and size. A lab can save a value, record a score, ask to open a chat, and report a crash.

What this doesn't cover: WebRTC isn't governed by the policy. The compiler refuses `RTCPeerConnection`, but that is a check on names, not a boundary. Neither are hints to look up an address's name (`dns-prefetch`), which the document asks the browser not to follow. The frame holds only the lab's own code, its saved progress and its scores. A frame also shares a process with Blitz, so a lab stuck in a loop would freeze the page; `compileLab` puts a limit of two seconds in every loop, after which the lab stops with an error.

Anything that needs real Python, MySQL or a compiler doesn't fit here. An app lab can use them.

## Making one

Runs are kept on the lab (`run` in `convex/labs.ts`). `POST /api/labs` creates a lab, which no screen does now, and `POST /api/labs/run` starts a change, a fix or a retry; both return at once and run `runLabBuild` (`lib/server/labs/build.ts`) with `after()`.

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
