# Blitz docs

How Blitz works, for anyone changing it. Start with [architecture](architecture.md), then [development](development.md). The [README](../README.md) covers installing it, and the [guide](../BLITZ.md) covers using it.

**Words that mean the same thing.** The app says *project*, *lesson*, *cards* and *Finding sources*. The code, and so some of these docs, say *module* (`projects`), *Teach* (`teach`), *refresher* (`refresh`) and *research*.

## Working on Blitz

- [Architecture](architecture.md): processes, the background worker, code layout and data model
- [Development](development.md): running a checkout, tests, CI and the website
- [Test host](test-host.md): an isolated Blitz with sample data, for trying a change and taking screenshots
- [Motion](motion.md): how screens move, and the shared pieces to use
- [Configuration](configuration.md): the environment variables you can set
- [Releasing](releasing.md): publishing a version

## Running Blitz

- [Local server and updates](local-server.md): the background server, releases and how an update works
- [Desktop app](desktop-app.md): the app, its services and ports, links and project folders
- [MCP server](../mcp/README.md): letting other agents read, add to and organise the Library

## AI

- [Providers](providers.md): running a turn on Codex, Claude Code, OpenCode or Antigravity, and what each may do
- [AI model settings](ai-model-settings.md): which model each task uses, and spending limits
- [Prompts](prompts.md): every prompt and where its parser lives

## Material

- [Adding material](source-import.md): files, notes, links and the Sources page
- [Source extraction](source-extraction.md): formats, limits and how originals are shown
- [Source ingestion](source-ingestion.md): normalizing, passages and fetching public URLs
- [Find sources](research.md): research proposals and approved imports
- [Generation evals](generation-evals.md): measuring what extraction keeps
- [Sharing](sharing.md): what's in a `.blitz` file and what happens when one is added

## Teaching

- [Teach](teach.md): lessons, their screen, asking about them and long sessions
- [Lesson updates](lesson-updates.md): teaching new files in a unit already taught
- [Cards](cards.md): flashcards written from the lesson
- [Interactive blocks](interactive-blocks.md): quizzes, worked steps, graphs and visualisations in replies

## Practice

- [Practice, Review and progress](practice.md): question banks, practice quizzes, Ask Blitz, Review, XP and streaks
- [Questions](study-sessions.md)
- [Exam mode](exam-mode.md): past papers, mock exams and marking
- [Learning core](learning-core.md): scoring answers and scheduling reviews
- [Learning HTTP API](learning-api.md)
- [Labs](labs.md): apps an agent builds for a project, and how Blitz runs them

## Chat

- [Workspace chat](workspace-chat.md): context, access, requests, branching and handoff
- [Chat citations](chat-citations.md): how a citation finds and shows its passage
- [Markdown display](markdown.md): maths, diagrams and safe rendering
- [Notifications](notifications.md)

## Audio

- [Local speech](local-speech.md): the speech models, their setup and workers
- [Voice](voice.md): dictation, voice mode and the microphone on a phone
- [Podcasts and audiobooks](project-audio.md)
