# Development

How to run Blitz from a checkout, check a change and get it merged. [AGENTS.md](../AGENTS.md) has the conventions for code, copy and commits.

## Setup

You need Git, Node.js 22.13 or newer (CI uses 24), and one agent installed and signed in:

| Agent | Oldest version Blitz runs |
| --- | --- |
| Codex CLI | 0.164.0, within v0 |
| Claude Code | 2.1.248 |
| OpenCode | 2.3.0, within v2 |
| Antigravity CLI | 1.5.0 |

Blitz runs the `claude` on your `PATH`, signed in as you already are. On Windows it runs the copy that comes with the Claude Agent SDK. [Providers](providers.md) covers how each one is run.

```bash
npm ci
npm run dev
```

`npm run dev` starts Next.js in development mode, local Convex, the voice service and the background worker, then opens Blitz in your browser. The first visit to each page is slow, because pages compile when they're first opened. `Ctrl+C` stops everything.

If an installed Blitz is already serving this checkout's database, only Next starts, on port 3009, against that same database. Changes in `convex/` aren't pushed then.

## Which way to run it

| You want to | Run |
| --- | --- |
| Try a change without touching your own study data | [`npm run test:host -- start`](test-host.md) in a worktree |
| Edit with live reload, on your own data | `npm run dev` |
| See all output in the terminal | `npm run dev:verbose` |
| Serve a production build of this checkout | `npm run dev:lan` |
| Use Blitz every day | `npm run desktop:install`, and `npm run server -- install` for phones |

Prefer a test host. It has its own database, ports and a sample module, and several can run at once. [Local server](local-server.md#ways-to-run-blitz) has the ports and logs for the others.

To run one service on its own, for example under a debugger:

```bash
npx convex dev
node scripts/dev.mjs
node --experimental-strip-types scripts/worker.ts
node --experimental-strip-types scripts/voice-service.ts
```

The worker takes `--only ingestion`, `--only research` or `--only threads` to run one loop, and `--once` for a single pass.

## Checks

```bash
npm test
npm run typecheck
npm run lint
npm run build
npm run check:runtimes
```

The tests use fixtures and a fake engine, so they need no database, sign-in or network. To run one file: `node --test --experimental-strip-types tests/teach.test.ts`.

`npm run check:runtimes` reports when OpenCode, Antigravity or Codex's model list no longer matches what Blitz relies on. [Agent-engines](https://www.npmjs.com/package/agent-engines) checks Codex's and Claude Code's versions itself.

## CI

`.github/workflows/provider-runtimes.yml` runs on every pull request and every push to `main`, unless only Markdown, `docs/` or `LICENSE` changed:

| Job | System | What it does |
| --- | --- | --- |
| Test suite | macOS | `npm test`. Transcription tests only run on a Mac |
| Typecheck, lint and build | Linux | The three commands above |
| Starts on | Windows, Linux | Starts a fresh clone, saves a project and makes the test host's sample module (`scripts/smoke-start.mjs`) |
| Desktop app on | macOS, Windows, Linux | Runs `npm run desktop:install`, then opens the app and uses it (`scripts/smoke-desktop.mjs`) |
| check | Linux | `npm run check:runtimes` against the newest OpenCode |

The desktop jobs are the slowest, so a pull request runs them only when it touches the install path: `electron/`, `scripts/`, `convex/`, the workflows, `package.json`, the lockfile, `next.config.ts` or the app icon. Everything also runs each Monday, to catch a new OpenCode release that breaks Blitz.

`BLITZ.md` counts as Markdown, so changing only that skips CI even though `tests/blitz-guide.test.ts` reads it. Run that test yourself.

## The website

`site/` is a [VitePress](https://vitepress.dev) site, published at [blitz.allenasa.com](https://blitz.allenasa.com). It has its own dependencies and its own theme in `site/.vitepress/theme`.

```bash
cd site
npm ci
npm run dev
```

`npm run build` there checks the static output. `.github/workflows/pages.yml` builds it on pull requests and publishes it when a change to `site/`, the app icon or the hero image reaches `main`.

The site links into the repository, so keep these in step: the headings of `BLITZ.md` that `site/index.md` links to, and the `Windows` and `Linux` headings of the README.
