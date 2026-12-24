# AI model settings

**Settings › AI** stores one provider, model and reasoning level for each of four tasks, below the accounts they run on. Blitz is a personal local app, so every browser and worker connected to the same Convex database reads the same choices.

| Setting | Used by |
| --- | --- |
| **Lessons and chat** (`reply*`) | Teach, chat, lesson updates, compaction and prewarming |
| **Labs** (`lab*`) | Labs asked for on a project's Labs tab |
| **Practice questions** (`cardGeneration*`) | Question banks, a unit's cards, past paper reading, mock exams and marking |
| **Finding sources** (`research*`) | Find sources planning, podcast and audiobook scripts |

The `lab*` fields are optional. Until a model is picked for labs, they follow the reply choice (`resolveAiTaskSelection`), so settings saved before they existed work as they did. The choice applies when a lab's chat starts. That chat then keeps its model, so **Change this lab** stays on the one that made it, and a lab asked for in an ordinary chat is made by that chat's model.

A chat can override the reply choice for itself from its own model picker (see [workspace chat](workspace-chat.md#providers-and-limits)). Chat titles always use the cheapest available model with the lowest reasoning: on Codex, from the live catalogue, or from `CODEX_MODEL_OPTIONS` if it can't be read.

## The picker

Each task has one combined picker (`components/settings/model-reasoning-picker.tsx`): providers and favourites on the left, models in generations on the right, and a nested reasoning menu limited to what each model supports. A saved model the provider no longer lists stays visible under older models, so it can be replaced without losing it. Every change saves straight away as one complete configuration, so a worker never sees half a change; a turn already running keeps what it started with.

Where a provider publishes a catalogue, the picker uses its model IDs and reasoning levels. Loading them can take a few seconds, since `/api/providers` checks every runtime when it has no [recent answer](providers.md#shared-setup-checks), so each response is cached in the browser's local storage and shown until the next one arrives. Without one, Codex falls back to `CODEX_MODEL_OPTIONS`, which is kept identical to the runtime's catalogue. Convex checks the shape of a setting, and the provider adapter checks the model and reasoning again before a turn starts.

Claude Code offers the `sonnet`, `opus`, `haiku` and `fable` aliases with their reasoning levels. OpenCode and Antigravity only expose the provider's default reasoning.

## Default model tiering

Until a model is picked for a task, the task stores `auto` (`AUTO_AI_MODEL`). That is app behaviour, not a model: the picker never lists it, and instead marks the model it resolves to for the account's current catalogue. Choosing that ticked model changes nothing; picking any other model (or another provider's) stores its ID and stops the tiering for that task. At each turn, `auto` takes the provider's middle-tier model and falls back to a cheaper one when the account's plan doesn't offer it:

| Provider | Tries, in order |
| --- | --- |
| Claude Code | Sonnet, then Haiku |
| Codex | newest Terra, then newest Luna |
| OpenCode | Google's Gemini Neon, then Hydrogen, then Flash or Flash Lite |
| Antigravity | Gemini Neon, then Hydrogen, then Flash |

It takes the newest available version in the first matching family from the signed-in account's catalogue (`AUTO_AI_MODEL_TIERS` and `resolveAutoAiModel` in `lib/ai-model-settings.ts`). If none of those families is available, it uses the catalogue's default. Codex uses the first eligible model if the list has no default. Claude Code and Antigravity catalogues are reused for five minutes. Chat's Codex catalogue and OpenCode's catalogue are reused for 30 seconds.

Codex resolves `auto` during preflight using the same catalogue it validates against. An image attachment limits the choice to models that support images. Other providers resolve it before opening the thread and can fall back to curated choices if the catalogue is unavailable. It keeps the saved reasoning level when the chosen model accepts it, then tries `medium`, `low`, and the model's first supported level. OpenCode and Antigravity use their default reasoning. Chats save `auto` so later turns can pick up plan changes.

## Defaults

Until settings are first saved, workers use `BLITZ_CODEX_MODEL` and `BLITZ_CODEX_EFFORT` if set, then Codex on the default tiering (newest Terra, else Luna) at `medium` for every task. If Convex is briefly unavailable, a worker uses the same fallbacks rather than blocking queued work.

## Spending limits

A subscription has its own usage limits, but an API key bills every token. When Claude Code is signed in with an API key, each background turn (question banks, exams, podcasts, research, never chat or Teach) runs with a dollar cap and a cap on model round trips, which Claude Code enforces itself (`lib/spending-limits.ts`, `components/settings/spending-limit-settings.tsx`). The defaults are $3 and 10 steps per task, adjustable in Settings from $0.10 to $50. Codex and OpenCode have no equivalent control, and a subscription is never capped.

## Runtime checks

`npm run check:runtimes` checks the installed OpenCode and Antigravity against Blitz's requirements, and compares the live Codex catalogue with `CODEX_MODEL_OPTIONS`. Codex and Claude Code versions are checked by agent-engines. See [providers](providers.md#version-checks).
