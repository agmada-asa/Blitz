# Blitz MCP server

Lets agents outside Blitz, such as Codex and Claude, work with your Library over MCP: add course material, read lessons, make practice, and organise or delete things. You study in the app itself.

```bash
claude mcp add blitz -s user -- node /path/to/Blitz/mcp/server.mjs
codex mcp add blitz -- node /path/to/Blitz/mcp/server.mjs
```

Blitz has to be running on the same computer.

## Tools

Each tool describes its own parameters to the agent, from `mcp/server.mjs`.

**See where you are**

| Tool | What it does |
| --- | --- |
| `today` | Streak, XP against the daily goal, concepts due by module, and the lesson to continue |
| `list_modules` | Every module with its progress, the next unit, concepts due and whether it's archived |
| `read_module` | One module's units, sources and progress, with week gaps and what's unsorted |
| `recent_material` | Units that got new files lately, and whether they've been taught or need `update_unit` |
| `weak_concepts` | What you get wrong most often, across every module or one |
| `exams` | A module's readiness estimate, and its papers with their best scores |
| `list_made` | A module's practice questions, cards, recordings, labs and Find sources results, with how each is getting on |

**Read the content**

| Tool | What it does |
| --- | --- |
| `read_lesson` | A unit's lesson, or one section of it |
| `read_cards` | A unit's cards |
| `read_exam` | An exam you've sat: each question with your answer, its marking and the right answer. One you haven't sat isn't shown |
| `search_material` | Passages from your own files, with the page, slide or time |
| `list_chats`, `read_chat` | Your chats in Blitz, and what one says |
| `how_blitz_works` | The learner's guide, [BLITZ.md](../BLITZ.md). Works without Blitz running |

**Add and make**

| Tool | What it does |
| --- | --- |
| `create_module` | An empty module |
| `add_material` | Files in [any format Blitz reads](../docs/source-extraction.md#formats) up to 100 MB each, public links and notes, in a new or existing unit |
| `update_unit` | Brings a unit's lesson up to date with files added after it was planned |
| `make_questions`, `make_cards` | Practice questions or cards for a unit |
| `make_mock_exam`, `add_past_paper` | An exam paper, written from your units or read from a file |
| `make_recording` | A podcast on a module or unit, or a source read aloud |
| `find_sources`, `import_sources` | A web search for sources, then the results you choose |
| `retry` | Another go at a source, paper, recording or search that failed |
| `share`, `open_shared` | Saves a [`.blitz` file](../docs/sharing.md), or adds one |

**Change and delete**

| Tool | What it does |
| --- | --- |
| `organise` | Renames, archives or restores a module; creates, renames or moves a unit; moves, shares or renames a source, or makes it a reference book |
| `organise_chat` | Renames, pins, archives or restores a chat, or files it under a module |
| `set_goal` | The daily goal and the reminder |
| `restart_lesson` | Starts a unit's lesson over |
| `delete` | Deletes a module, unit, source, exam paper, recording, lab, failed search or chat |

`make_questions`, `make_cards`, `make_mock_exam`, `add_past_paper`, `update_unit`, `find_sources` and podcasts use your AI plan. They return at once and carry on in the background.

## What stays in the app

- **Studying**: lessons, answering questions and sitting exams. An agent answering for you would spoil what Blitz knows about your weak topics.
- **Making or changing a lab.** It gives an agent full access to your computer, so Blitz asks you first.
- **Accounts, models and spending limits**, in **Settings › AI**.
- **Editing one question of an exam paper.**

## Names

A module, unit, source or chat can be given by id, by its whole title, or by part of a title when only one matches. If several match, nothing changes and the error lists them with their ids.

Some tools are stricter:

- `delete` and `restart_lesson` need the whole title or the id, and deleting a chat needs its id.
- Those two and `make_cards`, which replaces the cards a unit has, are marked `destructiveHint`, so a client can ask you before each call.
- `add_material` needs a unit's whole title or id. Any other title makes a new unit.

For example:

```jsonl
{ "tool": "add_material", "module": "Databases", "unit": "Week 4: Normalisation", "files": ["~/Downloads/week4.pdf"], "update_lesson": true }
{ "tool": "organise", "action": "move_unit", "module": "Databases", "unit": "Week 4", "position": 2 }
{ "tool": "make_mock_exam", "module": "Databases", "units": ["Week 3", "Week 4"], "minutes": 60 }
{ "tool": "delete", "kind": "unit", "module": "Databases", "name": "Week 9: Draft", "move_to": "Week 9: Transactions" }
```

## How it works

`server.mjs` declares the tools. The work is in `blitz.mjs` (progress, material and organising), `read.mjs`, `make.mjs` and `remove.mjs`. They call the same Convex functions and `/api` routes as the app, so its checks and limits apply, and they keep no state.

- **Finding Blitz**: port `3007` (the background server or `npm run dev:lan`), then `3008` (the desktop app's own copy). A `npm run dev` checkout on `3009` needs `BLITZ_URL`. The Convex address comes from `.convex/local/default/config.json`, or `BLITZ_CONVEX_URL`.
- **Links** use the computer's Tailscale name when it has one, so they open on a phone. `BLITZ_PUBLIC_URL` overrides that.
- **Week gaps** come from the numbers in unit titles ("Week 4", "Wk 4", "W4"): weeks with no unit, and weeks not taught although a later one has been.
- **Files still being read** by another upload are waited for, up to 30 seconds, then reported as pending. A unit that `add_material` created is removed again if nothing could be added to it.
- **Structured results**: the tools under "See where you are", apart from `list_made`, also return their data as `structuredContent`, for clients with a UI.

An optional local module, `mcp/host-plugin.mjs`, can add tools for one host's own UI. It isn't in this repository, and only clients that can show MCP Apps are offered its tools.
