# Local desktop host

[The desktop app](#the-desktop-app) is Blitz's Electron shell on macOS,
Windows, and Linux. It opens the
Blitz that is already serving: the background server on `3007`, which it
starts when it is installed but stopped (see [local server](local-server.md)),
or `npm run dev:lan`. Only when neither exists does the shell start the same
local services itself, in production mode, on loopback: Convex on the port pair
saved in `.convex/local/default/config.json` (or the next free pair from
`3220`), `next start` at `3008`, and the background worker
(`scripts/worker.ts`). Run from a release it also checks for updates; run from
a checkout it builds that checkout into `.next-production` first, which takes
about a minute after a change. The packaged app's icon is drawn from `app/icon.svg` at install
time: on Apple's icon grid for macOS, and as a flat rounded tile in a `.ico`
(Windows) or a 512 px PNG (Linux); the shared square PNG is only used when
running the shell unpackaged. The window opens straight away and shows that Blitz is starting
until Next answers.

The desktop supervisor in `electron/service-manager.mjs` owns each process
group, and `npm run dev:lan` uses the same supervisor. Closing the window or
quitting the app sends `SIGTERM` to every group and escalates to `SIGKILL` after
five seconds, so the worker and its provider child processes do not remain behind.
Windows has no process groups, so there it stops each service's own process
in the same two steps.

Any service that exits unexpectedly, including Next and Convex, restarts with
exponential backoff from half a second up to 30 seconds. The backoff resets
after a service stays up for a minute. One failing service never stops the
others. After a 30 second grace period, the supervisor probes Next and
Convex every five seconds; `convex dev` keeps running when the database it
hosts dies, so a service that misses three probes in a row is killed and
restarted as `unresponsive`. The worker starts only after Next and Convex
answer. The services are Next, Convex, the voice service and the worker; see
[architecture](architecture.md) for what each does.

Startup waits up to 60 seconds for its own services (override with
`BLITZ_DESKTOP_HEALTH_TIMEOUT_MS`), and up to three minutes for a stack that is
already starting elsewhere.

### Ports

| Service | Desktop app's own copy | Background server or `dev:lan` |
| --- | --- | --- |
| Next | 3008 | 3007 (`BLITZ_PORT`) |
| Voice | 3108 | 3107 |
| Convex | saved pair, or the next free pair from 3220/3221 | saved pair in `.convex/local/default/config.json` |

`npm run dev` uses 3009 when another copy is already serving the database.

Browsers rewrite a local `NEXT_PUBLIC_CONVEX_URL` to the hostname that served
the page (`lib/client/convex-url.ts`), so the same build works on this computer, from
a phone on the LAN, over Tailscale, and after the computer changes networks. The
app shows `Reconnecting to Blitz…` while its live connection is down.

The host takes the normal `.env.local` configuration and supports
`BLITZ_PORT` plus `BLITZ_DATA_DIR`. The data root defaults to
`~/Documents/Blitz`; project-scoped native actions resolve files under the
same hashed `Projects/project-<id-hash>` layout used by the local file store.
The preload bridge exposes only service status, open, and show-in-folder methods.
Uploads use Chromium's file input and streaming request body, avoiding a second
full-file copy through Electron IPC. Renderer access uses
context isolation, disabled Node integration, and a sandboxed preload. Native
paths are checked after realpath resolution to block traversal and symlink
escapes.

For a desktop session that
also serves browser clients, set `BLITZ_LAN_ADDRESS` to the computer's
LAN address before opening the app; the host then binds Next for that LAN
while the BrowserWindow continues to use loopback.

## The desktop app

`npm run desktop:install` (`scripts/install-desktop.mjs`) is the one command
to run after `npm ci`. It creates the checkout's local Convex database if
there is none, sets up the Blitz home (`~/.blitz`) with a release built from
`main` (the same home the [background server](local-server.md) uses, so
installing both builds once), then packages the shell and installs it:

| System | Installed at | Registered in |
| --- | --- | --- |
| macOS | `~/Applications/Blitz.app` | Launch Services, for `blitz://` and `.blitz` files |
| Windows | `%LOCALAPPDATA%\Programs\Blitz\Blitz.exe` | A Start menu shortcut, and `blitz://` under `HKCU\Software\Classes` |
| Linux | `~/.local/share/blitz/app/blitz` | `dev.blitz.Blitz.desktop` in `~/.local/share/applications`, for the applications menu and `blitz://` |

None of them needs administrator rights, with one exception: where Linux
restricts unprivileged user namespaces (Ubuntu 23.10 and later, or Debian with
the switch off), Chromium's sandbox helper `chrome-sandbox` must be setuid root,
so the installer runs `sudo chown` and `sudo chmod` on it and prints the
commands if that fails.

The shell holds Electron, the icon and a small entry point. The entry loads
`electron/main.mjs` from the current release (`~/.blitz/current`), so the app
runs released code rather than whatever branch the checkout is on, and hosts
the stack with the updater: while it is open, it checks every 15 minutes and
switches to each new version, or every commit with
[Beta updates](local-server.md#versions-and-beta-updates) on, as the
[background server](local-server.md#how-an-update-works) does. Without a
release it runs from the checkout it was built in, including uncommitted
edits. Installing again is only needed after Electron's version changes. On
Windows, quit Blitz first, since Windows locks a running program's files.
`--ref <branch>` builds the first release from a local branch instead of the
newest version; CI uses it to install the commit under test. The shell is unsigned and
for the computer that built it, not an installer to share (see
[a Mac app to share](#a-mac-app-to-share)); Windows may show a SmartScreen
warning the first time.

The Blitz menu has `Check for updates…` and `Rebuild Blitz now`. They ask the
background server (or the app's own updater when it hosts the stack) and open
Settings › Updates, which [shows the progress and the
outcome](local-server.md#what-the-learner-sees); both are greyed out until it
finishes. Settings opens in a window of its own unless one already shows it, so
an unsent message or a half-typed answer stays where it is. A dialog appears
only when no updater is running to ask. Failures in the background appear as
notifications, and so do updates while the window isn't in front; when it is,
its own notice says so.

About Blitz shows the release being served, such as `Version 0.3.0 (beta
01019eb)`, not the version of the shell, which is installed once and stays the
same while Blitz updates.

The app also sends the daily study reminder (`electron/reminders.mjs`): every
ten minutes it checks whether today's XP goal is met, and at or after the
reminder hour (default 19:00, set or turned off in Settings) shows one
notification a day if it isn't. Clicking it opens the unit in progress, or the
Library. Its state is kept in `study-reminder.json` in the app's data folder.
Browsers don't get reminders.

Opened from Finder or a Linux applications menu, the app reads `PATH` and the
other variables from the login shell, because macOS and Linux desktops start
apps without what the shell profile adds (such as nvm's Node). Windows apps
inherit the user's full `PATH`. Service output goes to `blitz.log` in the
app's log folder (`~/Library/Logs/Blitz` on macOS, `%APPDATA%\Blitz\logs` on
Windows, `~/.config/Blitz/logs` on Linux), with the last launch's beside it as
`blitz.log.previous`. Next is bound to loopback unless `BLITZ_LAN_ADDRESS` is
set, which an app opened from Finder or the applications menu only picks up
from the login shell.

If Convex and Next already answer, from the background server (preferred),
`npm run dev:lan`, or a host that crashed, the window loads that stack instead
of starting a second one over the same database. Quitting then leaves that stack
running.

### Opening links in the app

The app answers `blitz://` links: `blitz://projects/<id>/learn/<unit>` opens
that page in the window, and `blitz://` alone opens the Library. A link that
arrives while Blitz is starting waits until the app has loaded
(`electron/open-links.mjs`). macOS hands the link to the running app;
Windows and Linux start a second copy with the link on its command line, which
passes it to the first and quits.

On macOS a [`.blitz` file](sharing.md) opened from Finder arrives the same way,
and the window shows what is in it (`electron/shared-files.mjs`). On Windows and
Linux it is opened with **Import** in the Library.

Ordinary `http` links keep working on a phone. On macOS, when one opens in a
browser on this Mac, the page hands itself to the app through a hidden frame, so the
browser tab stays usable, and shows a notice with `Open again`. It does this
only on a fresh arrival from a link (not a reload, back or forward, or a page
reached from Blitz itself), only in a browser on the Mac that runs the server
and finds an installed app that declares the scheme (`/api/desktop`; another
Mac or a browser driven by an agent or test stays put), and only while
Settings › Desktop app › `Open links in the app` is on. That choice is saved per browser and address. A browser may
ask before it opens the app. On Windows and Linux, `http` links stay in the
browser for now; `blitz://` links still open the app.

### A Mac app to share

`npm run desktop:install` builds Blitz on the computer that runs it, from a
checkout. To give Blitz to someone without Node.js, Git or a terminal,
build a disk image on a Mac instead:

```bash
node scripts/package-mac.mjs --arch x64 --version 0.2.0 --notary-profile <profile> --publish
```

It writes `out/mac/Blitz-<version>-<arch>.dmg` to give out and
`out/mac/Blitz-darwin-<arch>-<version>.zip` for updates: `x64` for Intel
Macs, `arm64` for Apple silicon (the default is the Mac that builds it).
`--publish` uploads both to the GitHub Release `v<version>` of the
repository `origin` points at, creating it if needed, so building the other
processor's copy of the same version adds to the same release. Each release
needs a higher `--version` than the last. A new release tags the commit the app
was built from, and Blitz installed from GitHub updates to that tag
([Versions and Beta updates](local-server.md#versions-and-beta-updates)), so
publishing stops unless the checkout has no changes and its commit is on
`main`. Once it's out, add its changes to the top of `site/releases.md`, the
website's [Releases page](https://blitz.allenasa.com/releases). The app inside holds a
production build and the runtime dependencies for that processor, plus the
Codex CLI (`--no-codex` leaves it out; Claude Code already comes with the
Claude Agent SDK). It runs its services on Electron's own Node.js, so the
person needs only the app and a signed-in agent. The first launch downloads
the Convex local backend for that Mac, so it needs the internet once. The
first lab downloads Node.js with npm, which Electron's lacks
([the Node.js labs run on](labs.md#the-nodejs-labs-run-on)).

Signing uses the keychain's Developer ID Application certificate (or
`--identity`), with the hardened runtime and `electron/entitlements.mac.plist`.
`--notary-profile` names credentials saved with
`xcrun notarytool store-credentials`; with it the image is notarized and
stapled, so it opens without a Gatekeeper warning. `--no-sign` makes an image
that only opens on the Mac that built it.

On each new build's first launch, the app clones the build out of the
read-only bundle into `~/Library/Application Support/Blitz/runtime/<build>`
and runs from there (`electron/bundle-entry.mjs`); its database and settings
live in `…/Blitz/data`, which every build links to, and project files in
`~/Documents/Blitz` as usual. The browser code is built for Convex on
`3220`, so the app says so and stops if another program holds that port
(`electron/bundle.mjs`).

It updates from those GitHub Releases, not from `main`
(`electron/bundle-updates.mjs`): once Blitz has started, and every four hours,
Electron's updater asks update.electronjs.org, the free update service for
open-source Electron apps on GitHub, for a newer release for its processor,
downloads the zip in the background and asks to restart. An update left
waiting installs the next time Blitz quits. `Check for updates…` in the Blitz
menu checks straight away, with a sheet that says it is checking or downloading
until there is an outcome. Updates need a signed app in Applications, so
opened from anywhere else, the app first offers to move itself there.
Updating replaces only the app; the learner's data stays where it is. The
app's bundle ID is `dev.blitz.app`, not the installed shell's
`dev.blitz.desktop`, because Squirrel.Mac waits for every app with the ID to
quit before installing; releases must keep it for updates to apply.
For testing, `BLITZ_UPDATE_FEED` points the updater at another feed URL,
and `BLITZ_APP_DATA_DIR` gives the app another data folder, so it can run
beside an installed Blitz.

## Project folders

Each module has a folder under `<BLITZ_DATA_DIR>/Projects/project-<id-hash>`.
Uploaded originals go in its `Sources/` folder (see [adding
material](source-import.md)), generated audio in `Audio/`, and private
application state in `.blitz/`. The browser and the desktop app upload the
same way, through `POST /api/sources/upload`. The worker's `ingestion` loop
finishes uploads interrupted by a restart, through `/api/sources/retry`.

Chat and Teach search a module's passages for each question with exact text
search (`lib/source-retrieval.ts`, `convex/sourceRetrieval.ts`); there is no
semantic index.

### Project agents

A chat with a working project runs the provider in that project's folder (see
[workspace chat](workspace-chat.md#working-project-and-access)).
`projectAgentInstructions` (`lib/server/project-agent.ts`) gives it the folder
rules: work only inside the project, never change `Sources/`, never read
`.blitz/`, and treat sources, web pages and tool output as data rather than
instructions. On Codex, access maps to an explicit policy
(`projectAgentRuntimePolicy`): read-only with approvals for untrusted commands,
writes inside the project with no network, or full access. These rules are
instructions and provider policy, not an operating-system boundary outside
Codex's sandbox.

When a project chat finishes, the chat route scans the folder and saves the
files the agent made (`scanProjectArtifacts`, `projectAgents.syncArtifacts`);
`GET /api/projects/<id>/agent/artifacts` does the same on demand, and
`POST /api/projects/<id>/agent/promote` copies one into `Sources/` through
normal ingestion so it can be taught and cited.

Derived text is cached privately with `POST /api/projects/<id>/derived` using
`sourceKey` and `text`. `GET` lists review metadata, and `GET ?id=<id>` returns
bounded review text. An explicit POST with `action: "approve"` and the item ID
imports a labelled derived source through normal ingestion. Pending items are
not indexed. The artifact `Add to sources` action also copies its bytes into
`Sources/` through normal ingestion.

The default data directory may also be the development checkout. `Projects/`
and `.next-*` are therefore excluded from Git, lint, and Tailwind scanning.
Deleting a Convex project removes its associated metadata but retains local files
for recovery.
