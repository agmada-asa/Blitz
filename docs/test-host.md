# Test host

A test host is a separate Blitz for trying out a change and taking screenshots of it. It has its own database, ports and file folders, and a made-up module to test on, so it never touches your own Blitz or study data. macOS and Linux only.

Each worktree gets its own host, because each branch can change the code and the database functions. Several can run at once.

```bash
git worktree add ../Blitz-my-change -b feat/my-change origin/main
cd ../Blitz-my-change
npm run test:host -- start
```

You don't need `npm ci` first. `start` clones dependencies from your installed Blitz or main checkout when the versions match, and installs them otherwise. It prints the address and a list of named pages. Run it again to reuse the running host. Edits to the app and to `convex/` show up straight away, as in `npm run dev`.

| Command | What it does |
| --- | --- |
| `start` | Starts the host, or reuses it. `--production` serves a production build, `--lan` lets a phone on the same Wi-Fi open it and prints the address, and `--hours` changes when it stops by itself (24 at most). To change `--production` or `--lan` on a running host, stop it first |
| `shot <page…> --out <folder>` | Saves a screenshot of each page at Mac and phone size. `--prefix before` names them, `--size` and `--theme light` narrow or change them, and `--size tour` is a small window for the [What's new tour](releasing.md#the-whats-new-tour) |
| `status` | Prints the address and pages |
| `stop` | Stops it and keeps its data |
| `reset` | Stops it and deletes its data, so the next `start` makes the sample again |
| `list` | Shows every running host |

A host stops by itself 3 hours after it was last started, reused or photographed with `shot`, and within a minute of its worktree being removed. Run `stop` first if you want to use the same folder again straight away. If one is killed, the next `start`, `stop` or `reset` ends what it left running.

## The sample module

"Sample module: Computer Networks" has a lesson two sections into three with cards, a unit with material but no lesson, an empty unit, a finished unit with cards, a lesson part way through without any, weak and strong topics, reviews due, a marked mock exam, a chat and a long chat. A second module is empty. `scripts/test-host/sample-module.mjs` makes them with the app's own Convex functions. If a change adds a state worth testing, add it there. CI makes the module on every pull request, so a change that breaks it fails the Starts on Linux and Windows checks.

The AI providers are your real ones:

- Opening `untaught`, pressing **Next section** or sending a message uses your plan. Sample chats start on Codex.
- Settings shows your real accounts, and **Disconnect** there signs them out. Leave it out of public screenshots.

## Evidence for a pull request

```bash
npm run test:host -- shot practice results --prefix after --out ~/evidence
```

Pages can be names from the list, a name with more path (`module/listen`), or a path. Names work on every host, so take the "before" shots by running the same command in a worktree of the base commit. `shot` also prints page errors, failed requests and pages that never finish loading, and exits with an error if there were any.

To test and record a flow, use the same browser from a script:

```js
import { openTestHost } from "/path/to/worktree/scripts/test-host/browser.mjs"

const host = await openTestHost({ size: "phone", out: "evidence", record: "quiz" })
await host.go("practice")
await host.page.getByRole("link", { name: /^Start/ }).click()
await host.settle()
await host.shot("quiz")
console.log(await host.close(), host.errors)
```

`page` is a [Playwright](https://playwright.dev/docs/api/class-page) page. `close` saves the recording as a GIF, which GitHub shows inline, and an MP4. That needs `ffmpeg`; without it you get a WebM. If there's no browser to use, run `npx playwright-core install chromium-headless-shell ffmpeg`.

## How it stays separate

- It refuses to run in the main checkout, in an installed release, in a worktree whose database it didn't make, or with a Convex cloud deployment in `.env.local`.
- The database is in the worktree's `.convex`, marked by `.convex/test-host.json`. Uploads, chat folders, the voice log, state and `host.log` are in `~/.blitz/test-hosts/<worktree>/`.
- Speech is the exception: a host speaks and listens with your own Blitz's speech software, so it can't set speech up or replace it. To try the setup, or a branch that needs other speech packages, start the host with `BLITZ_TEST_SPEECH_DIR` set to an empty folder.
- Its pages never hand themselves to the desktop app (`BLITZ_DESKTOP_HANDOFF=0`), which would open your own Blitz instead of the test host.
- Ports are 3400–3499 for the app, 3500–3599 for voice and 3600–3799 for Convex. A worktree keeps the same ones each time.
- Settings such as `BLITZ_CONVEX_URL` and `BLITZ_PORT` are not inherited from your shell.
- Next builds into `.next-test-host`, so `npm run build` in the same worktree doesn't disturb a running host. Each start begins with a clean one.

`scripts/test-host.mjs` has the commands and runs the services, with the supervisor `npm run dev` uses. `scripts/test-host/checkout.mjs` has the safety checks, ports and dependencies.
