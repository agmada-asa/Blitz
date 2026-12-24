# Labs

A lab is an interactive app made for one project: a real tool to practise with, a simulator, a game or a marked exercise. The learner asks for it in a sentence, a coding agent builds it in the project's folder with whatever tools suit it, and it stays in the project to open again. Blitz starts labs, shows them and otherwise stays out of the way.

## The screens

- `/projects/[projectId]/labs` renders `LabsHub`, the project's **Labs** tab: the request box (`LabRequest`), built from the same parts as the chat's composer (`components/chat/composer-attachments.tsx`), and a tile for each of the project's labs with its cover and what is happening to it (`LabTile`).
- `/projects/[projectId]/labs/[labId]` renders `LabScreen`: the shared `PageHeader` over the lab, which fills the rest of the screen. It counts as a study page (`lib/study-routes.ts`), so on phones the bottom navigation is hidden, as in Teach.

**Ask Blitz** opens a chat beside the lab with the text on the lab's screen attached (`labContext` in `lib/ask-blitz.ts`). A lab can also offer its own question, which opens the same chat with the question typed and not sent. Answers never go inside a lab.

## How a lab works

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

Art that is missing or can't be shown falls back to the preview (`lib/server/labs/app-cover.ts`), and with no preview the page picks an icon from the title (`defaultLabCover`). `GET /api/labs/apps/cover` serves the pictures. It lets an SVG do nothing but draw, because one opened as a page would otherwise run as part of Blitz. A new cover, title or summary doesn't restart the lab.

To add an icon, name it in `LAB_ICONS` and give it a glyph in `components/labs/lab-cover.tsx`.

### From a chat

`labInstructions` is part of every chat's instructions, but not a lesson's. A lab is for something the learner calls one, or that needs a server, a database, packages, files or real programs. Anything else interactive is an [interactive page](interactive-blocks.md#interactive-pages) in the reply. A chat with full access to a project builds the lab itself. Any other chat replies with a `lab` block, shown as a card with **Make lab**. The button is the learner's consent: it gives that chat full access to the chosen project and sends the go-ahead.

### From the Labs page

`POST /api/labs/apps` picks a folder name, adds the lab and sends the request to `POST /api/chat` as a new chat's first message with full access, on the [model chosen for labs](ai-model-settings.md) (`lab: true`). **Change this lab**, **Fix it** and **Try again** go through `POST /api/labs/apps/change` to the same chat. A chat keeps its model, so when the account no longer has it (`modelGone` in `labAppState`), the next try starts a new chat on the model labs use by then.

Files, images and other projects attached to the request go with that message, as in any chat. They are also kept on the lab (`attached` in `convex/labFields.ts`), so **Try again** always sends them again.

Work on a lab begins by claiming it (`claim`, or `create` for a new one), so two presses, two windows or a delete can't overlap. The claim (`work` in `labAppFields`) counts as working until the chat's reply has begun and is noted on it. The page waits up to a minute for that; a slower start carries on without it (`startLabWork`). After that, a lab's progress is its chat's: `labAppState` reads whether that chat is running. A lab with no `lab.json` yet shows the agent's last four steps where its cover will be (`LabTrail`). `labTrail` (`lib/labs/steps.ts`) puts the reply's tools into words from their command or file, such as "Drawing the cover" for writing `cover.svg`, and leaves out what it can't say plainly. Any reply with full access in that chat counts, even an ordinary question, because the agent could be changing the lab.

A lab whose chat ended without a `lab.json` says so and links to it. What went wrong with a ready lab is shown above it until **Dismiss** (`dismissError`) or more work. While an agent is said to be working, the Labs page and the lab's own page have the server check every 15 seconds (`hooks/use-labs-sync.ts`), so work cut off by closing Blitz is shown as stopped within about a minute (`endStrandedLabWork`).

### Opening it first

An agent can call a lab finished without having run it. So before a turn's reply finishes, Blitz starts each lab the turn made or changed, or was asked about from its page, on a copy (`watchLabs` and `tryLab` in `lib/server/labs/app-watch.ts`). If one doesn't start and answer, `openTurnLabs` (`lib/server/chat-turn/labs.ts`) sends the agent the error and the end of the output in the same thread, and what it writes goes on the end of the same reply. Until then the lab counts as being worked on, and pages with it open keep the version they have. After two goes (`MAX_LAB_RETRIES`), the reply ends by saying which labs still don't open, and the Labs page says so under each (`LAB_NOT_OPENING`). Opening one shows its error and **Fix it**.

An agent can also stop without making the lab it was asked for from the Labs page. Unless its reply ends with a question, it is sent back once to make it (`labUnmadeMessage`).

Opening a lab first only shows that it starts and its page answers. What the page looks like and whether the lab is right are for the agent to check. A turn that is stopped or fails is not checked. What the Labs page says about not opening goes when the lab does open.

The first time in each browser that a button would give an agent full access, it shows a warning (`components/labs/lab-warning.tsx`, `hooks/use-lab-consent.ts`). **Change this lab** has it in its own dialog.

### The Node.js labs run on

Labs are installed, and mostly started, with npm. Someone running Blitz from source has it. The Mac app is for people who may not, and its own Node.js is Electron's, which has no npm and can't load every package with compiled parts. So `lib/server/labs/app-node.ts` downloads the official Node.js (about 53 MB, 200 MB unpacked) to `~/Library/Application Support/Blitz/node`, for the Mac app always and for any other Mac without npm. It checks the SHA-256 written in the code and runs it once before moving it into place. Nothing else on the computer changes.

- `startLabWork` and `openLabApp` make sure it is there first (`ensureLabNode`), and show why when it can't be.
- Where labs use the copy, the guide tells the agent to run `scripts/setup-lab-node.ts` first. A lab asked for in a chat is built part way through a turn, before Blitz could have set it up. It also keeps the agent on the same version as Blitz when its shell has another one, such as nvm's.
- The guide names the Node.js that runs Blitz's own scripts in full (`scriptCommand`), because the agent's shell may have none, or one too old for them.
- `withLabNode` puts it first on the `PATH` of agents and labs, and of nothing else.

To move to a newer version, change `NODE_VERSION` and both SHA-256 values, from `https://nodejs.org/dist/<version>/SHASUMS256.txt`. The old copy is deleted once the new one is in place. On Windows and Linux Blitz only says that Node.js is needed. `BLITZ_LAB_NODE_DIR` puts the copy in another folder, for testing.

### Opening one

`POST /api/labs/apps/open` starts the lab (`app-server.ts`) and returns a port and a key. The lab listens on this computer only. `openLabGateway` (`app-gateway.ts`) gives it a port of its own from 43000 to 43999, the same one each time when it is free, and passes requests and web sockets on. So the lab is an ordinary site at `/` with its own origin: any framework works, and it can't read Blitz's page. The gateway listens on the network only when Blitz does (`BLITZ_LAN_ADDRESS`), and passes nothing on without the key, which it keeps in a cookie. Cookies ignore ports, so it also refuses requests that a browser says come from another site's page, other than following a link. Only a Blitz page that opened the lab can show it in a frame or hear from it. The browser sends no cookie from an iframe with `sandbox`, so one inside a lab has to carry everything it needs.

The gateway adds a small script to the lab's pages (`labBridge`). It sets the theme (`dark` and `data-accent` on `<html>`), tells Ask Blitz what is on screen, offers `window.blitz.ask(question)`, and reports the lab as in use while it can be seen. A lab nobody has used for 20 minutes is stopped, and at most four run at once. The page starts it again when the learner comes back. Until it has, what was on screen stays, because a phone that was locked may only have lost its network for a moment.

`scripts/run-lab.mjs` runs the start command and stops everything it started when Blitz stops the lab, quits or crashes. It ends once all of that has, and starting, stopping and deleting a lab take turns (`app-server.ts`), so two copies never use the same files. A program that turns itself into a daemon can't be found, so the guide tells agents not to use one.

### Shared labs

A lab that came in a [`.blitz` file](sharing.md) doesn't start until the learner agrees. Its folder has a `.shared.json` marker (`app-shared.ts`), and while that says it hasn't been agreed to, opening it, watching it and changing it are all refused, and its page shows `components/labs/shared-lab-warning.tsx` instead of the lab. **Run lab** posts to `/api/labs/apps/accept`. The marker is in the folder, not only the database, so moving the folder can't lose it.

The packages a lab installed aren't shared. The first start puts them back with `npm ci`, or `npm install` without a lockfile, and runs its build script if it has one.

### Renaming and deleting

The folder is the record of what a lab is called, so **Edit name and description** (`POST /api/labs/apps/edit`) writes the title and summary into `lab.json` first (`writeLabDetails`) and then onto the lab's row (`describe`). The rest of the file, the folder's name and an open lab are left alone. It is refused while an agent works on the lab, because the agent could write over it, and the guide tells agents to keep a title and summary they weren't asked to change.

Deleting a lab (`removeLab` in `lib/server/labs/app-remove.ts`) goes in this order:

1. Stop the reply its chat is working on it in, if there is one, and claim the lab. An agent left running would write the folder again. Work that is still being started is waited for, and after 15 seconds nothing is deleted and the learner is asked to try again.
2. Stop the lab if it is running, so nobody can open it while it goes.
3. Delete its folder with the learner's work, then its row. Pages that have it open say it was deleted.

The chat that made it is kept. Deleting a whole project stops its running labs first (`stopProjectLabs`), and leaves their folders on disk with the project's other files.

### What this trusts

A lab's code runs with the learner's permissions, as anything their coding agent makes does. That is a decision, not an oversight: a sandbox would limit what agents can build and differs on each system. What Blitz does do:

- Asks first, and says what full access means.
- Leaves its own settings and anything that looks like a secret, by its name or as an address with a password in it, out of the lab's environment. The lab can still read the learner's files, so this only stops secrets being passed on by accident.
- Keeps the lab's port closed to anyone without the key.

### Limits

- On Windows and Linux the learner needs Node.js and npm. A Mac without them needs the internet for its first lab.
- There is no undo for a change to a lab.
- When two agents work in one project at once, a lab asked for in a chat can be linked to the other's chat.
- Blitz only knows that a lab is being worked on from the chat that made it. An agent changing it from another chat isn't stopped when the lab is deleted, so it can write the folder again, and it can write over a new name.
- The lab is served over HTTP, so a Blitz page opened over HTTPS can't show it.
