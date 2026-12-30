# Blitz

Blitz teaches you your own course material. Drop in a week's lecture slides, transcripts and notes, and it teaches them back in short lessons, quizzes you, and keeps returning to what hasn't stuck. In exam season, add past papers and sit mock exams marked against the mark scheme.

It runs on your computer and uses the AI coding agent you already have (Codex, Claude Code, OpenCode or Antigravity) instead of an API key. Your projects and progress stay in a local database.

<img src="docs/images/blitz-hero.png" alt="A Blitz lesson on hash tables, open on a laptop and on a phone" width="100%">

[Download for Mac](https://blitz.allenasa.com/download) · [Guide](BLITZ.md) · [What's new](https://blitz.allenasa.com/releases) · [Docs](docs/README.md)

## Install

You need one supported agent installed and signed in. Codex and Claude Code work with a ChatGPT or Claude subscription. The Mac download comes with Codex, so there you only sign in. To use another agent, install it first.

### Mac

[Download the app](https://blitz.allenasa.com/download) for Apple silicon or Intel, drag it into **Applications** and open it. It doesn't need Node.js, Git or a terminal, and it updates itself.

### From source

This is how you install Blitz on Windows and Linux, and on a Mac if you want to change the code. You need Git and Node.js 22.13 or newer.

```bash
git clone https://github.com/agmada-asa/Blitz.git
cd Blitz
npm ci
npm run desktop:install
```

That creates the local database, builds Blitz (a few minutes the first time) and installs the app: in `~/Applications` on macOS, the Start menu on Windows, and the applications menu on Linux. While it's open it checks for a new version every 15 minutes and switches to it on its own. To get every change as it's merged instead, turn on **Beta updates** in **Settings › General**.

Then connect your agent in **Settings › AI**, create a project, add a week's material and open its unit. The [guide](BLITZ.md) covers the rest.

### Windows

- Blitz installs for your user only, with no administrator prompt. It isn't signed, so SmartScreen may warn you the first time: choose `More info`, then `Run anyway`.
- Quit Blitz before installing again.
- Reading aloud, podcasts, audiobooks and voice don't work yet, so Blitz leaves them out.
- There's no background server, so Blitz runs and updates only while the app is open.
- If Blitz crashes and a later start says a port is taken, end the leftover `node` processes in Task Manager.

### Linux

- On Ubuntu 23.10 and later the installer runs `sudo` once, because the app's sandbox helper has to be owned by root.
- Reading aloud, podcasts and audiobooks work. Dictation and voice lessons need an Apple silicon Mac.
- On a machine without a desktop, sign in to an agent with `opencode auth login` or `agy acp --login`.

Blitz is built on a Mac, so Windows and Linux have had less real use.

## What it does

- **Lessons**: each unit (a week or a lecture) is taught section by section, with quick questions along the way and citations back to your own slides.
- **Practice**: quizzes that favour what you get wrong, mock exams written to your own request, and cards made from the lesson you were taught.
- **Review**: a short round of questions from all your projects, picked by what you're likely to forget next.
- **Exams**: sit past papers or mock exams against the clock and get written answers marked.
- **Ask Blitz**: ask about whatever is on screen in a chat beside it. The lesson keeps its place.
- **Labs**: ask for a study app, such as an SQL editor or a simulator, and your agent builds it from your material.
- **Listen**: turn material into audiobooks and two-host podcasts, made on your computer.
- **Sharing**: send a project, unit, exam, lab or recording to someone else as one `.blitz` file.

It reads PDFs with selectable text, PowerPoint (`.pptx`), Word (`.docx`), Markdown, plain text, subtitles, HTML, CSV, JSON, code files and public links.

<img src="docs/images/blitz-project.png" alt="A Blitz project page with tabs for its units, practice, cards, labs, sources and recordings, the lesson to continue, and its list of units" width="100%">

## On your phone

Blitz works in a phone's browser over the same Wi-Fi or Tailscale, with the same projects and lessons. The computer does the work, so it has to be on. This needs Blitz [installed from source](#from-source) on macOS or Linux.

<img src="docs/images/blitz-phones.png" alt="Blitz on a phone: the Library, a lesson, and a project's units" width="100%">

Run this once in the cloned folder to keep Blitz running in the background, starting when you log in:

```bash
npm run server -- install
```

It serves Blitz on port 3007 and keeps itself updated. The app you installed from source then opens that server instead of running its own copy. The downloaded Mac app doesn't: it only serves its own Mac and has a separate database, so projects made in one don't show in the other. See [the background server](docs/local-server.md), and [voice](docs/voice.md#phone-access) for using the microphone on a phone.

## Your data

- Projects, answers and chats are in a database on your computer. Uploaded files are in `~/Documents/Blitz`.
- The material behind each lesson, question or chat goes to the agent you chose, under that provider's own terms. Speech is made and recognised on your computer.
- Blitz has no accounts or sign-in. Anyone who can reach its port can use it, so keep it on a network you trust and don't put it on the public internet.
- To build a lab, your agent gets full access to your computer. Blitz says so before the first one.

## Known limits

- Scanned PDFs have no text to read. Run OCR on them first.
- Voice needs an Apple silicon Mac.
- Nothing syncs between computers. A phone is a window onto the one running Blitz.

## Working on the code

```bash
npm ci
npm run dev
```

This runs Blitz from your checkout and reloads as you edit. [Development](docs/development.md) covers the other ways to run it, the checks and CI, and [the docs](docs/README.md) explain how each part works, starting with [architecture](docs/architecture.md). Coding agents can also use Blitz through its [MCP server](mcp/README.md).

## Credits

- Speech: [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) (Apache 2.0) and [Chatterbox Turbo](https://huggingface.co/ResembleAI/chatterbox-turbo) (MIT). The previews in `public/audio/voices/` were made with them.
- Speech recognition: [Parakeet Ultra](https://huggingface.co/FluidInference/parakeet-ultra-coreml) by FluidInference and Moondream (CC BY 4.0) and [Whisper large-v3-turbo](https://huggingface.co/openai/whisper-large-v3-turbo) (MIT).
- Font: Instrument Sans ([license](public/licenses/instrument-sans.txt)).
- Interactive pages: Chart.js ([license](public/licenses/chart.js.txt)), three.js ([license](public/licenses/three.txt)) and KaTeX ([license](public/licenses/katex.txt)).

The speech models aren't shipped with Blitz. They're downloaded when you first set speech up, or, for Chatterbox Turbo, when you choose one of its voices.

## License

[MIT](LICENSE)
