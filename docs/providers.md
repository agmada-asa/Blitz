# Providers

Every model call in Blitz (lessons, chat, question banks, exams, research, lesson updates, podcasts) is one text turn on Codex, Claude Code, OpenCode or Antigravity. They run through [agent-engines](https://www.npmjs.com/package/agent-engines), a shared library with one thread, turn and event API over `codex app-server`, the Claude Agent SDK and ACP agents (`opencode acp` and `agy acp`).

The library owns the mechanics: starting and resuming threads, streaming, approvals, interrupts, process lifetime and version gates. Blitz owns the policy: which model, what access, what counts as a reply, and what to do when one fails.

## Where things live

In `lib/server/providers/`:

| File | Owns |
| --- | --- |
| `run-text-turn.ts` | `runProviderTextTurn`, the entry point. Turns Blitz's access settings into each provider's thread options, checks the model, and drops options a provider lacks (`supportedTurnRequest`) |
| `engine-turn.ts` | One turn on an engine: deadline, cancellation, output limits, which text is the reply and which is thought, failure copy and cleanup |
| `registry.ts` | The list of providers, and each one's install and sign-in check |
| `availability-checks.ts` | The [shared copy of those checks](#shared-setup-checks) that `/api/providers` answers from |
| `command.ts` | Finds each provider's command: `BLITZ_<PROVIDER>_COMMAND`, or the usual one on `PATH` |
| `engines.ts` | Creates each engine, and maps availability and model catalogues into Blitz's shapes |
| `runtime-compat.ts` | Blitz's own version floors for OpenCode and Antigravity |
| `acp-providers.ts`, `opencode.ts`, `antigravity.ts` | What the two ACP providers share, then each one's permissions. ACP has no instruction channel, so Blitz's instructions go ahead of the prompt |
| `open-threads.ts`, `engine-pool.ts` | Threads kept open between turns, and engines prewarmed for a new lesson |
| `auth.ts` | Connect and disconnect, through each CLI's own login commands |

Elsewhere:

| File | Owns |
| --- | --- |
| `lib/provider-thread-features.ts` | Which providers fork, rewind, compact, prewarm, plan and so on: Codex and Claude Code. OpenCode and Antigravity do none of these |
| `lib/server/agent-request.ts`, `lib/server/chat-agent.ts` | Approvals and questions shown in the chat composer, one at a time, and Blitz's own question and checkpoint tools |
| `lib/provider-activity.ts` | The steps shown beside a reply |
| `lib/server/runtime-threads.ts` | Renaming and deleting chats' threads, from the background worker |

## A turn

A turn needs an absolute `workspaceDirectory`. It starts or resumes a thread and streams `turn-started`, `text-delta`, `thought-delta`, `activity`, `completed` and `error`. Its types are in `lib/server/card-chat.ts`, named after the first feature that used them.

- Reply text is capped at 250,000 characters.
- A completed turn with no reply text is an error, so an empty answer never counts as success.
- An abort or a timeout interrupts the turn, closes the runtime and emits one typed error. The default is 60 seconds. Chat turns get ten minutes, or an hour with full access to a project. Other callers set their own.
- Background work uses ephemeral threads. Chats and lessons keep their thread ID, so the next turn resumes it.

`createChatProgress` (`lib/server/chat-progress.ts`) saves a streaming reply at most four times a second, in order, so a reload shows it as far as it had got.

### What counts as the reply

A Codex reply is its answer messages. Its progress notes and reasoning become the thought trace. On the others, the reply is everything streamed in the turn. Subagent text stays out of both, though subagent tool steps still show.

Of the notices a provider sends, `refusal`, `permission-denied` and `moderation` are saved on the reply and shown beside it. `warning`, `config`, `deprecation` and `info` go to the server log. Other event kinds are ignored, so a minor release of the library can add some safely.

### Working folders

| Turn | Folder |
| --- | --- |
| Chat | `~/.local/share/blitz/codex-workspace/<chatId>` (`BLITZ_CODEX_WORKSPACE`), or `chat-<uuid>` when its agent was opened before the first message |
| Chat with a working project | The project's folder |
| Lesson | The project's folder, read-only |
| Research | The shared `codex-workspace` folder itself |
| Exams | An empty temporary folder |

A chat's folder sits outside the repository, and its attached files are copied into `attachments/` there.

## Lifetime

Every turn, sign-in check and catalogue read creates its own engine and closes it afterwards, so nothing outlives the request that started it. There are two exceptions, both on Codex and Claude Code only.

**A chat's thread stays open** for three minutes after a reply (`open-threads.ts`), and `POST /api/chat/open` opens it as the learner starts typing or presses Talk. Starting a runtime and connecting the learner's own tools takes far longer than the model's first sentence: with `gpt-6-luna` on an M3 Pro, that came after 0.9 to 1.7 seconds on an open thread, against 3 to 5.4 seconds without (December 2026).

- The next turn uses the thread only if its provider, thread ID and every option match. Otherwise the open one closes first, so two runtimes never hold one conversation.
- Only one is kept, because a Codex runtime with the learner's tools loaded was measured at about 1 GB.
- A reply the learner stops leaves the thread open. Any other failure closes it. Plan first turns and lessons don't use open threads.

**A new lesson is prewarmed.** Opening one calls `POST /api/teach/prewarm`, which starts the engine with the exact options the first turn will send (`lib/server/teach-turn-settings.ts`). The first turn claims it, or it closes after three minutes. A resumed lesson isn't prewarmed. How much this saves hasn't been measured (see [measuring speed](teach.md#measuring-speed)).

## Access

Saved per provider in **Settings › AI**, and chosen per chat from the model picker's **Access level** menu. Every approval covers one operation or turn. Blitz never saves a permanent rule in a provider's settings.

| Provider | Deny | Ask | Full access |
| --- | --- | --- | --- |
| Codex | Read-only sandbox, approvals `never` | `on-request`, or `untrusted` | `danger-full-access`, approvals `never` |
| Claude Code | Refuses anything that would ask, and read-only turns lose the write tools | Asks through Blitz | `bypassPermissions` |
| OpenCode | `permission["*"] = "deny"` | `"ask"` | `"allow"` |
| Antigravity | `--sandbox`, every request refused | The CLI's own requests, before edits and commands | Every request allowed once |

Only Codex has an operating-system sandbox that can limit writes to the project. On the others, tool rules and folder instructions are the only limit.

**Background work** always runs restricted, whatever is saved. Claude Code loads no settings, skills, plugins, hooks, MCP servers or tools. OpenCode denies every tool, though it still loads the learner's plugins. Antigravity runs sandboxed. Research turns keep only web search and page fetch.

**Codex** gets an explicit approval policy and sandbox on start and resume. Threads that can write also set `sandbox_workspace_write`, so writes stay in the workspace with no network and no shared temporary folders. Project agents send `approvalsReviewer: "user"`, so approvals always reach the learner rather than Codex's own reviewer.

**Claude Code** chats load the learner's own user-level setup, including their MCP servers, with hooks off. Project and local settings aren't loaded, because an agent could have written them.

**OpenCode** takes its permissions from the environment (`OPENCODE_CONFIG_CONTENT`): a `blitz-turn` agent redefined on every turn, with project config off. The name never changes, because OpenCode refuses to resume a session whose agent no longer exists. A resumed session holds back `turn-started` until OpenCode answers, so a refused resume reaches the chat as a failure it can replay.

**Antigravity** takes no mode for one process, so sessions open in the CLI's configured mode, which asks before edits and commands unless changed. Checking its sign-in takes about two seconds, so a turn checks only that it's installed. Signing out is left to Antigravity itself.

**Plan first** (project chats) runs the turn with `mode: "plan"`. Claude Code asks to leave plan mode. Codex ends the turn with its proposal, which Blitz turns into the same approval and then carries out as a second turn. The reply is saved under that second turn, so a branch keeps the work.

## Sign-in

Every engine uses the sign-in already on this computer. An API key works as well as a subscription (`requireSubscription: false`), and turns on [spending limits](ai-model-settings.md#spending-limits) for Claude Code's background work.

## Shared setup checks

A setup check starts every provider's CLI, so `GET /api/providers` answers from one check per provider (`lib/server/providers/availability-checks.ts`). Callers share a check already running. An answer under 30 seconds old is served as it is; up to 10 minutes old it is served at once while one refresh runs; older than that, the caller waits. A failed check is not kept, and connecting or disconnecting from Settings forgets that provider's answer.

A sign-in finished outside Blitz isn't noticed by itself, so:

- `?current=1` waits for an answer under 30 seconds old, and `?fresh=1` always checks again.
- The `x-provider-check` header says where an answer came from (`checked`, `cached` or `stale`). Screens use `readProviders` (`lib/client/read-providers.ts`), which shows the first answer and reads again when it may be wrong.
- **Check again** in Settings always checks, and saving a model checks again before refusing.

## Structured replies

Past papers, mock exams, marking, question banks, cards and audio scripts send a JSON Schema with the turn (`outputSchema`, written with `lib/json-schema.ts` for Codex's strict mode). Blitz's own parsers still check every reply, reading the text first and the provider's parsed object as the fallback. OpenCode and Antigravity get no schema and are parsed from text.

Claude Code reads a past paper as a PDF or text document. Codex gets the extracted text, or a copy of a scan in its folder.

## Thread operations

On Codex and Claude Code, `engine-turn.ts` can also:

- **fork** a saved thread, for branched and edited chats. If it fails, the chat replays its transcript instead;
- **rewind** before a turn, so a lesson section can be redone in place. If it fails, the new reply is added after the old one;
- **compact** before a turn, or outside one with `runEngineCompaction` (**Compact now**, five minute limit);
- **read context usage** after a turn, for the lesson's context meter.

Each chat's thread takes the chat's title and is deleted with it. A branch has its own thread but runs in its source chat's folder. Deleting a chat whose handoff hasn't run also deletes the old provider's thread.

## Moving to another provider

When a turn stops at a usage limit, or on a model the account can't use, the chat or lesson offers to continue on another signed-in provider (`components/chat/provider-handoff-offer.tsx`, `workspaceChats.handOff`).

1. The chat drops its old session and model, keeps the old session in `providerHandoff`, and records `continuedWith` on the stopped reply.
2. The next turn reads the old session with `readThread`. That needs no model turn, so it works at the limit.
3. Trimmed (`lib/server/provider-handoff.ts`), it starts the new session as its `seed`, with the tool calls and shortened output the old provider saw. If it can't be read, the chat replays its saved transcript.

A lesson always replays from its unit, outline and plan. A branch that hasn't run yet drops its pending fork, since the new provider can't copy the old session.

A lesson update is a one-off turn with no history, so it moves on by itself (`lib/server/teach-update-fallback.ts`): first the provider set in Settings, then the other signed-in ones. The lesson stays on its own provider.

## Version checks

The library refuses a Codex or Claude Code older than it supports when a thread starts. The floors are listed in [development](development.md#setup). `npm run check:runtimes` covers what it doesn't: OpenCode's and Antigravity's versions, and Codex's live catalogue against `CODEX_MODEL_OPTIONS`. It runs weekly in CI, without the parts that need a sign-in.

Tests use an in-memory engine (`tests/fixtures/fake-engine.ts`) and never start a model turn. It models only the methods Blitz calls, and the rest throw `UnsupportedFeatureError`.
