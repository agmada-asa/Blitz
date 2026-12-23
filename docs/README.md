# Blitz docs

How Blitz works, for anyone changing it. Start with [architecture](architecture.md). The [README](../README.md) covers installing and running it.

## Public site

The [VitePress site](../site/index.md) has its own theme in `site/.vitepress/theme`, with the app's Instrument Sans font and logo. Run `npm ci` and `npm run dev` from `site/` to preview it. Run `npm run build` there to check the static output. It's published at [blitz.allenasa.com](https://blitz.allenasa.com), a custom domain set in the repository's Pages settings, whose DNS is a CNAME to `agmada-asa.github.io`.

To publish, set **Settings › Pages › Source** to **GitHub Actions**, then run the **GitHub Pages** workflow on `main`.

## Running Blitz

- [Architecture](architecture.md): processes, the background worker, code layout and data model
- [Local server and updates](local-server.md): the background server, releases and how an update works
- [Test host](test-host.md): an isolated Blitz with sample data, for testing a change and taking screenshots
- [Local desktop host](local-desktop-host.md): the desktop app, ports, project folders and project agents
- [Providers through agent-engines](agent-engines.md): how Codex, Claude Code, OpenCode and Antigravity are run
- [Provider text turns](provider-turns.md): one model turn, working folders and streamed replies
- [AI model settings](ai-model-settings.md): which model each task uses, and spending limits
- [MCP server](../mcp/README.md): letting other agents read and add material

## Material

- [Adding material](source-import.md): files, notes, links and the Sources page
- [Source extraction](source-extraction.md): formats, limits and how originals are shown
- [Source ingestion](source-ingestion.md): normalizing, passages and public URL fetching
- [Find sources](research.md): research proposals and approved imports
- [Generation evals](generation-evals.md): measuring what extraction keeps
- [Sharing](sharing.md): `.blitz` files, what goes in one and what happens when it is added

## Teaching

- [Teach](teach.md): live lessons, the Teach screen, side chat and long sessions
- [Lesson updates](lesson-updates.md): teaching new files in a unit already taught
- [Interactive blocks](interactive-blocks.md): quizzes, worked steps, graphs and visualisations in replies
- [Prompts](prompts.md): every prompt and where its parser lives

## Practice

- [Practice, the feed and progress](practice.md): question banks, drills, Review, XP and streaks
- [Cards](refresh.md): flashcards replaying a taught unit, and how they are written from the lesson
- [Questions and the timed test](study-sessions.md)
- [Written practice](written-practice.md)
- [Labs](labs.md): apps an agent builds for a project, and how Blitz runs them
- [Exam mode](exam-mode.md): past papers, mock exams and marking
- [Learning core](learning-core.md): scoring answers and scheduling reviews
- [Learning HTTP API](learning-api.md)

## Chat

- [Workspace chat](workspace-chat.md): context, access, requests, branching and handoff
- [Chat citations](chat-citations.md): how a citation finds and shows its passage
- [Markdown display](markdown.md): maths, diagrams and safe rendering
- [Notifications](notifications.md)

## Audio

- [Voice](voice.md): dictation, voice mode and phone access
- [Local speech](local-kokoro.md): the local speech models, their setup and workers
- [Podcasts and audiobooks](project-audio.md)
