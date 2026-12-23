# Providers through agent-engines

Blitz runs Codex, Claude Code, OpenCode and Antigravity through [agent-engines](https://www.npmjs.com/package/agent-engines), a shared library that puts `codex app-server`, the Claude Agent SDK and ACP agents behind one thread, turn, and event API. The library owns the runtime mechanics: starting and resuming threads, streaming, approvals and questions, interrupts, process lifetime, the pinned Codex protocol, and version gates. Blitz owns the policy around them. OpenCode (`opencode acp`) and Antigravity (`agy acp`) run on the library's ACP engine, so all four providers share one event path.

## Where things live

| File | Owns |
| --- | --- |
| `lib/server/providers/command.ts` | Resolves each provider's command (`BLITZ_CODEX_COMMAND`, `BLITZ_CLAUDE_CODE_COMMAND`, `BLITZ_OPENCODE_COMMAND`, `BLITZ_ANTIGRAVITY_COMMAND`, or the usual command on `PATH`). A leaf module, so the registry and the engine adapters never import each other. |
| `lib/server/providers/registry.ts` | Lists the providers and checks each one's install and sign-in. |
| `lib/server/providers/engines.ts` | Creates each engine on that executable, and maps availability and model catalogues into Blitz's provider shapes. |
| `lib/server/providers/runtime-compat.ts` | Blitz's own version floors for OpenCode (2.3.0, within v2) and Antigravity (1.5.0). |
| `lib/server/providers/run-text-turn.ts` | Turns Blitz's access settings into each runtime's thread options, checks a Codex selection against its catalogue, and checks an ACP provider's install before its turn. |
| `lib/server/providers/acp-providers.ts` | What the two ACP providers share: the engine for one turn, how access maps onto the engine's levels, and application instructions put ahead of the prompt, since ACP has no instruction channel. |
| `lib/server/providers/opencode.ts` | Creates OpenCode's ACP engine with the turn's permission environment (`opencode-policy.ts`). |
| `lib/server/providers/antigravity.ts` | Creates Antigravity's ACP engine, sandboxed for turns that must not change anything. |
| `lib/server/providers/engine-turn.ts` | Runs one turn on an engine: deadline, cancellation, output bounds, which text is the reply and which is thought, failure copy, and cleanup. |
| `lib/server/agent-request.ts` | Turns a runtime's approval, question, or elicitation into a composer interaction, and the learner's reply back into the runtime's answer. |
| `lib/server/chat-agent.ts` | Shows requests in the chat composer one at a time, and supplies the chat agent's Codex policy and Blitz's own question and checkpoint tools. |
| `lib/provider-activity.ts` | Turns tool, tool progress, and file events into the bounded steps shown beside a reply. A running tool's progress message (Codex MCP tools) replaces its detail until it ends. |
| `lib/server/providers/engine-pool.ts` | Holds an engine prewarmed for a new Teach session's first turn until that turn claims it, closing it after three minutes otherwise. |
| `lib/server/providers/open-threads.ts` | Keeps the chat in use open between its turns, and holds a thread opened before one. |
| `lib/provider-thread-features.ts` | Which providers fork, rewind, compact, report context usage, prewarm, take a reply schema, spending caps, plan mode and document files: Codex and Claude Code (caps on Claude Code only); OpenCode and Antigravity none. `supportedTurnRequest` in `run-text-turn.ts` drops whatever a provider lacks before its turn, since the engines throw `UnsupportedFeatureError` rather than ignore an option. |
| `lib/server/runtime-threads.ts` | Carries out the renames and deletions Convex queues for chats' Codex and Claude Code threads (`runtimeThreadJobs`), from the background worker. |

## Lifetime

Every turn, availability check, and catalogue read creates its own engine and closes it afterwards, so no Codex app-server, Claude Code or OpenCode process outlives the request that started it. A chat keeps its runtime thread ID and resumes it on the next message. There are two exceptions, both on Codex and Claude Code only.

**A chat's thread stays open** (`open-threads.ts`). Starting a runtime, reloading the conversation and connecting the learner's own tools takes far longer than the model's first sentence, so an ordinary chat keeps its thread open for three minutes after a reply, and `POST /api/chat/open` opens it as the learner starts typing or presses Talk. The next turn takes the thread only if its provider, thread ID and every thread option match; otherwise the open one is closed first and the turn starts its own, so two runtimes never hold one conversation. A reply the learner stops leaves the thread open once the runtime has stopped; any other failure closes it. Plan first turns and Teach sessions don't share threads. Only one is kept at a time, because a Codex runtime with the learner's plugins and tools loaded was measured holding about 1 GB. With `gpt-6-luna` on an M3 Pro, the first sentence took 0.9–1.7 s on an open thread, against 3–5.4 s when each turn started its own (December 2026).

**Teach prewarms.** Opening a new Teach session calls `POST /api/teach/prewarm`, which creates the reply provider's engine with the exact thread options the first turn will send (`lib/server/teach-turn-settings.ts`) and calls `engine.prewarm()`: Codex starts its app-server, and Claude Code also opens the new thread's process. The first turn claims the engine from the pool and owns it from then on. Only a new thread benefits, so a resumed session is not prewarmed. The saving has not been measured; compare `node --experimental-strip-types scripts/benchmark-teach.ts <folder> --teach` with and without `--prewarm`.

## Sign-in

Every engine runs on the sign-in already on this computer. Blitz allows an API key as well as a subscription (`requireSubscription: false`), since the learner chooses how each runtime is signed in. The settings page's connect and disconnect buttons run the CLIs' own login commands (`lib/server/providers/auth.ts`); the library only reports sign-in state.

## Access

Blitz never sets the library's neutral `access` level on Codex threads, and on Claude Code threads uses `full`, `ask`, and `read-only`, plus `accept-edits` for a Plan first turn in approval mode, so that an approved plan's edits go ahead. The `auto` level is unused, so every other approval still reaches the learner.

Plan first (project agents only) runs the turn with `mode: "plan"`. Claude Code asks to leave plan mode with a `plan` approval; Codex ends the turn with its proposal, which `engine-turn.ts` turns into the same `plan` approval and, once approved, carries out as a second turn in default mode. The reply is saved under that second turn, so a branch forked through it keeps the work. OpenCode turns ignore Plan first; the chat keeps the choice for when it is back on a provider with plan mode.

Codex threads get an explicit approval policy and sandbox on start and resume. Workspace-write threads also set `sandbox_workspace_write` so writes stay in the workspace, with no network and no shared temporary directories. Project agent turns (`projectAgentRuntimePolicy` in `lib/server/project-agent.ts`) send `approvalsReviewer: "user"` so approvals always reach the learner rather than Codex's own reviewer.

Claude Code background turns load no settings, skills, plugins, hooks, MCP servers, or tools. Chat turns load the learner's user-level Claude Code setup with hooks off (and the SDK's hook lifecycle events off, which the library otherwise turns on), and map access onto permission modes: full access bypasses prompts, approval mode routes them to Blitz, and read-only or no-approval modes refuse anything that would need one. Claude approvals are always once only; Blitz never writes a permission rule to Claude's settings.

OpenCode turns get their permissions from the environment Blitz starts OpenCode with: a dedicated `blitz-turn` agent, redefined on every turn with that turn's rules, and project config off. On top of that the engine's access level answers what OpenCode still asks: `full` for full access, `read-only` for background, read-only and no-approval turns, and `ask` for approval mode, which reaches the learner like any other approval. An approval is only reviewed when it offers an allow-once choice. The agent name stays the same across turns because OpenCode refuses to prompt a reloaded session whose agent no longer exists; sessions saved under the per-turn names Blitz used before fail to resume, and the chat replays their history into a new session. Engine turns hold back `turn-started` on a resumed OpenCode session until OpenCode answers (`confirmResume`), so a rejected resume reaches the chat as a transport failure it can replay. OpenCode v2 reads the rules from `OPENCODE_CONFIG_CONTENT` in its own `acp` process; it has no pure mode, so background turns load the learner's plugins with every tool denied.

Antigravity has no per-process rules, and `agy acp` takes no mode flag, so its sessions open in the CLI's configured mode, which out of the box asks before edits and commands. The engine's access level answers those requests exactly as for OpenCode. Background, read-only and no-approval turns also start the CLI with `--sandbox`, which restricts its terminal. Blitz never offers Antigravity's allow-always choice, which it would keep in its own settings. When a declined approval ends an ACP turn with no reply, the chat shows it as stopped rather than failed. Settings checks Antigravity's sign-in with `agy models`, which takes about two seconds, so a turn checks only that the CLI is installed, and a signed-out CLI asks for sign-in when its session opens. Connect opens `agy acp --login` in a terminal window (Terminal on macOS, the desktop's terminal on Linux, Command Prompt on Windows); signing out is left to Antigravity itself.

## Replies

Only text, reasoning, tool, file, request, notice, compaction, and lifecycle events shape a turn. Of the notices, `refusal`, `permission-denied`, and `moderation` are saved on the reply and shown beside it; `warning`, `config`, `deprecation`, and `info` are logged on the server. Every other event the library sends (hooks, goals, MCP status, realtime, prompt suggestions, and any added in a later minor release) is ignored. A `context-window` failure says the conversation ran out of room, an `auth` one that the provider is signed out, a `limit` one which spending cap stopped it, and a failed turn whose error kind Blitz does not map gets the generic failure copy.

## Background work

Past papers, mock exams, marking, question banks, podcast and audiobook scripts send a JSON Schema with the turn (`outputSchema`, written with `lib/json-schema.ts` for Codex's strict mode). Blitz's own parsers still validate every reply, reading the text first and the provider's parsed object as the fallback. A Claude Code background turn with a schema allows only its StructuredOutput tool. When Claude Code is signed in with an API key, background turns also run with `maxBudgetUsd` and `maxTurns` (`lib/server/spending-limits.ts`, $3.00 and 10 steps by default, changed in Settings). Claude Code reads a past paper as a PDF or text document; Codex gets the extracted text, or a copy of a scan in its folder. OpenCode gets none of these and parses text as before.

## Thread operations

Around a turn, `engine-turn.ts` can also:

- fork a saved thread through a turn instead of starting or resuming one (branched and edited chats); a failed fork throws before any turn, and the route replays instead;
- rewind before a turn, so a Teach reply can be redone in place; a failed rewind runs the turn on top of the conversation;
- compact before the turn, sending a different prompt only when compaction ran;
- read context usage after a completed turn, for the Teach context meter.

`runEngineCompaction` compacts a saved thread outside any turn (Compact now). Turn IDs saved under early agent-engines versions may not match what `forkThread` and `rewind` take on Claude Code; both fall back as above. OpenCode supports none of these, so its branches replay and its Teach sessions have no meter, compaction or redo in place.

Each chat's Codex or Claude Code thread takes the chat's title, and is deleted with the chat. A branch's copied thread is its own, named after the branch, and runs in its source chat's folder. Deleting a chat whose handoff has not run yet also deletes the old provider's thread.

A Codex reply is its answer messages; progress notes between tool calls and reasoning become the thought trace. A Claude Code or OpenCode reply is everything it streamed in the turn. Subagent text stays out of both, though subagent tool steps still show.

## Moving to another provider

When a turn stops at a usage limit, or on a model the account can't use, the chat (and Teach) offers to continue on another provider that is installed and signed in (`components/chat/provider-handoff-offer.tsx`). Choosing one runs `workspaceChats.handOff`: the chat drops its old session and model settings and keeps the old session in `providerHandoff`, and the stopped reply records `continuedWith`, so the chat shows which provider took over. The next turn reads the old session back with `readThread` (no model turn, so it works at the limit), trims it (`lib/server/provider-handoff.ts`), and starts the new provider's session with it as `seed`. A seed carries the tool calls and shortened tool output the old provider saw, which Blitz's own replay leaves out. When the old session cannot be read, the chat falls back to that replay. Teach always replays from its unit, outline and plan, since a seed of its first prompt would only repeat the unit text. The handoff ends once the new session binds. A branch that has not run yet drops its pending fork, since the new provider cannot copy the old one's session. Agent settings such as Plan first stay with the chat and apply where the new provider supports them.

A lesson update (`lib/server/teach-update.ts`) runs on the provider teaching the lesson, but it is a one-off turn that carries no conversation, so it does not wait for a handoff. When that provider stops at a usage, quota or rate limit, or can't use the lesson's model, the update moves on by itself (`lib/server/teach-update-fallback.ts`): the reply provider set in Settings first, then each other installed and signed-in provider in settings order, using that provider's Settings model when it is the reply provider and its default otherwise. The Teach session itself stays on its provider. The update reports the limit only when no other provider can do it, and any other failure is reported as it is, without trying elsewhere.

## Checks

The library refuses a runtime below its floor when a thread starts (Codex CLI 0.164.0 within v0, and Claude Code 2.1.248, at the time of writing; the library's `compat` module has the current values). Its own weekly check watches the latest Codex and Claude Code. `npm run check:runtimes` covers the rest: OpenCode's and Antigravity's versions, and the live Codex catalogue against `CODEX_MODEL_OPTIONS`. Tests use an in-memory engine (`tests/fixtures/fake-engine.ts`) and never start a model turn. It models only the methods Blitz calls; the rest of the engine and thread surface throws `UnsupportedFeatureError`.
