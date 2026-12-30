# Local server and automatic updates

Blitz runs as a production server (`next start`) for everyday use, and keeps
`next dev` for coding. A development server holds every compiled route, source
map, and hot reload state in memory, and recompiles each time the checkout
changes branch or commit, so a day of use can grow it to many gigabytes. A
production server does not compile anything while it runs and stays at a few
hundred megabytes.

## Ways to run Blitz

| Command | What runs | Port |
| --- | --- | --- |
| `npm run server -- install` | The background server: a launchd agent (macOS) or systemd user service (Linux) serving the newest version, updated automatically | 3007 |
| `npm run dev:lan` | Points at the background server when it is installed; otherwise builds this checkout into `.next-production` (again only after the code changes) and serves it | 3007 |
| `npm run dev` | `next dev` from this checkout, for coding | 3007, or 3009 beside a running server |
| The desktop app (`npm run desktop:install`) | Opens the running server, starting the background server if it is installed; otherwise hosts the newest release itself and updates it while open | 3007, else 3008 |

`npm run dev` checks whether another Blitz already serves the database. If one
does, it starts only Next, on port 3009, against that database, and does not
push this checkout's Convex functions or start workers. To work on Convex
functions, stop the server first with `npm run server -- stop`. The server
doesn't know what `npm run dev` ran, so if that was newer than the installed
version and changed the schema, turn on
[Beta updates](#versions-and-beta-updates) when you go back to the server, or
use a [test host](test-host.md), which has a database of its own.

`npm run dev` keeps the terminal short. Next, Convex and worker output goes to
`~/.blitz/logs/dev.log`. The terminal prints "Blitz has started" with the
address. It also shows problem lines from the log, such as errors, failed
Convex pushes and requests that answered 5xx, and service restarts. When
started from a terminal, it opens Blitz in the default browser. If startup
fails, the last lines of the log are printed above the error. Pass
`-- --no-open` or set `BLITZ_OPEN=0` to keep the browser closed.

To see the full output, run `npm run dev:verbose` (the same as
`npm run dev -- --verbose`). Everything streams to the terminal with the QR
code, and the browser does not open. To make that the default for
`npm run dev`, set `BLITZ_VERBOSE=1`, for example in your shell profile.

## The background server

`npm run server -- install` and `npm run desktop:install` both set up the Blitz
home, `~/.blitz` (or `BLITZ_HOME`):

- `config.json`: the repository to fetch, the branch to follow (`main`),
  `beta` when Beta updates has been changed in Settings, and `sharedRoot`, the
  checkout whose `.env.local` and local Convex database the server uses. Each
  check rereads it.
- `repo.git`: a bare clone that releases are checked out from.
- `releases/<commit>-<time>`: one detached worktree per build, with its own
  `node_modules` and `.next`. The newest three are kept.
- `current`: a link to the release being served.
- `logs/`: `server.log` (the server's own messages), `services.log` (Next,
  Convex, and the worker; trimmed above 20 MB), `dev.log` (the same output
  from `npm run dev`, also trimmed above 20 MB), and one `build-*.log` per build.
- `run/state.json`: the release, the last check, and the last failure, read by
  the desktop app and `npm run server -- status`.

The service `dev.blitz.server` runs `scripts/dev-lan.mjs --service` from
`current`, restarts it after a crash, and starts it at login. On macOS it is a
launchd agent in `~/Library/LaunchAgents`; on Linux it is a systemd user unit in
`~/.config/systemd/user`, so it needs `systemctl --user` (most desktop
distributions have it; WSL needs systemd turned on). A Linux user service stops
when you log out unless you run `loginctl enable-linger` once. Installing
creates the checkout's local Convex database first if it has none
(`scripts/install-home.mjs`, shared with `npm run desktop:install`). A home
that already has a release built for that database keeps it, and keeps its
`config.json`, so installing the server after the desktop app (or again)
builds nothing; `--repository` and `--branch` change what it follows. `--ref
<branch>` builds a local branch that is not on GitHub yet; the server switches
to the first version newer than where that branch left `main`. The service file records the Node binary that ran the install, so run
`install` again after changing Node versions.

On Linux, a new release's dependencies are copied from the previous release
with `cp --reflink=auto`, which is instant on Btrfs and XFS and a full copy on
ext4, so keep a few gigabytes free in `~/.blitz` for the three kept releases.
Windows, where only the desktop app updates Blitz, always makes a full copy.

Other commands: `status`, `check` (check for updates now), `rebuild` (build
the newest release again, even after a failure), `stop`, `start`, and
`uninstall` (keeps `~/.blitz`). The desktop app has `Check for updates…` and
`Rebuild Blitz now` in its Blitz menu.

## Versions and Beta updates

A Blitz installed from GitHub updates to the newest version: a tag like
`v0.3.0` on a commit that is on `main`. Tags on other branches and tags such as
`v0.3.0-beta.1` don't count. Merging to `main` therefore reaches nobody until a
version is tagged, and tagging one releases it to everyone within 15 minutes.
Publishing the Mac app (`scripts/package-mac.mjs --publish`) makes the tag, so
one version covers the Mac download and installs from GitHub. See
[releasing](releasing.md).

**Settings › General › Beta updates** (off by default) makes Blitz take every
commit on `main` instead. Turning it on checks for updates straight away.
Turning it off installs nothing: Blitz stays on the commit it has until there
is a version that contains it. A beta build still being made is dropped.

Blitz never goes back to an older version, because it can refuse study data
that a newer one saved. A version is installed only when it contains everything
from `main` that is already running, which also covers a Blitz installed before
updates followed versions. Deleting a tag withdraws a version from anyone who
hasn't installed it yet; those who have it stay on it.

The first install picks the newest version too. If the database was already
there, it installs nothing older than the release `~/.blitz` last ran, and when
there is no record of one, such as after `npm run dev` or after deleting
`~/.blitz`, it builds the newest commit of `main` and waits there for the next
version.

The setting is `beta` in `config.json` (`lib/server/update-settings.ts`). It
only shows in a Blitz installed from GitHub that follows `main`. One set to
follow another branch takes every commit there, the downloaded Mac app updates
from published releases, and a checkout doesn't update itself.

## How an update works

On launch and every 15 minutes the server fetches the repository. The desktop
app does the same while it is open and hosting Blitz itself. When there is
something newer to install:

1. The new commit is checked out into a fresh release. Dependencies are cloned
   from a kept release with the same `package-lock.json` (APFS copy on write,
   seconds and almost no disk) or installed with `npm ci`. `next build` runs at
   low CPU priority. A failure here changes nothing.
2. The new Next server starts on a spare port and must serve `/`.
3. The server waits until no chat reply is streaming, no chat is compacting after
   one and no lab is being made (`activeChatRuns` in `/api/health`), for at most
   65 minutes.
4. The new Convex functions are pushed to the running backend. The push is
   atomic: if the schema does not match the stored data, nothing changes.
5. Every service restarts from the new release, so Blitz is offline for a few
   seconds.
6. `current` is pointed at the new release.

Steps 4 to 6 succeed or are undone together. If any of them fails, including a
push that times out after the backend may already have taken the new
functions, the previous release's functions are pushed back and its services
run again; if that push fails too, the previous release restarts, which pushes
them as Convex starts. If the previous release will not start again either,
the new one keeps running and is recorded as the release being served. A crash
during these steps needs no recovery: the next launch serves `current`, still
the previous release, and Convex pushes its functions as it starts.

An update that fails is tried again once a day, not every 15 minutes; a newer
one, `rebuild`, `Try again` in Settings, or `Rebuild Blitz now` tries sooner. The desktop app shows a
notification with the build log. When an update changes the server code itself
(`RUNNER_FILES` in `electron/auto-update.mjs`), the server exits after
switching and launchd or systemd starts it again from the new release.

`check` and `rebuild` write a request file to `run/requests/` and signal the
server, which answers each request by ID in `run/state.json`. A request sent
while the server is starting waits until it is serving, and one sent while a
launch is waiting to retry makes it retry now. A rebuild asked for during a
plain check runs after that check, instead of being answered by it.

A commit that does not contain `electron/release-manager.mjs` is never served,
since it could not update itself again.

## What the learner sees

Settings › General › Updates shows the release being served, the last check and
each step of an update as it happens, on a phone too. `GET /api/updates`
(`lib/server/update-status.ts`) reads it from `run/state.json`, leaving out
paths and error output, and `lib/update-status.ts` picks the one thing to say.
`POST /api/updates/check` writes the same request as `check`, or `rebuild` to
try again when the last check failed. A request nothing answers within a minute
says so rather than showing as a check for ever. Windows can't signal the
updater, so there Settings has no button and the Blitz menu does it. The
section only shows in a Blitz that updates itself this way, like Beta updates.

A page keeps running the build it was loaded from. `UpdateNotice`
(`components/update-notice.tsx`) compares that with the installed one every
minute and offers a reload, and Settings has its own button for it. Neither
does while the services restart, since the update can still be undone.

A release is named by its version, or by the version it follows and its commit
(`0.3.0 beta 01019eb`) when it has no tag of its own (`describe` in
`electron/release-manager.mjs`), so every check fetches the version tags, also
with Beta updates on.

## Convex

The local database stays in the shared checkout (`.convex/local/default`), and
every release links to it. Convex runs as `convex dev` from the current
release without type checks or code generation; because a release never
changes, the functions it pushes always match the code being served. Each
update pushes the new release's functions just before switching (step 4).

Every production launcher starts that `convex dev` with
`CHOKIDAR_USEPOLLING=false`, unless you have set the variable yourself. The
CLI would otherwise stat each file it watches 10 times a second for as long as
Blitz runs on macOS. Without polling, a production server run from a checkout
can miss a second edit to a file outside `convex/`; restarting Blitz pushes it.
`npm run dev` keeps polling.

Only one Convex backend may open the database. Every launcher checks the saved
port's `/instance_name` first and refuses to start a second backend, and each
records its process groups in `~/.blitz/run/*-services.json` so the next launch
stops any it left behind after being killed. That includes release builds and
trial servers, and `next dev`, which the supervisor runs directly rather than
through `scripts/dev.mjs`. Each group is recorded with its leader's start time,
so a process that later reuses the ID is never stopped. Stopping a service
waits until every process in its group is gone, killing survivors after five
seconds, so nothing keeps a port or the database open into the next start.

## Phone access

This needs Blitz installed from GitHub. The downloaded Mac app has its own
database and doesn't serve other devices.

The server listens on every interface at port 3007. Over Tailscale, open
`http://<this computer's full Tailscale DNS name>:3007`; Convex must be reachable on its
own port too (the one saved in `.convex/local/default/config.json`, 3220 for a
new database). A page served over HTTPS (for example through `tailscale
serve`, which the microphone needs) can't open a plain `ws://` connection, so
it reaches Convex through `/convex` on its own origin; proxy that path to
Convex as shown in [voice](voice.md#phone-access).
