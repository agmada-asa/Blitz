# Interactive blocks

Tutor and chat replies embed quizzes, worked examples, graphs, visualisations and follow-up questions as fenced code blocks. `lib/interactive-blocks.ts` defines the protocol once, for the prompt, the server and the renderer: it parses and validates fences, finds quizzes in saved replies for scoring, and summarises blocks for read-aloud. It has no React or browser dependencies, so routes and Node tests use it directly.

| Fence | What it shows | Renderer |
| --- | --- | --- |
| `quiz` | One question: single choice, multiple answer, true/false, cloze, ordering, matching or code output | `quiz-block.tsx` |
| `steps` | A worked example revealed one step at a time (1–12 steps) | `steps-block.tsx` |
| `graph` | Functions and data on axes, with optional sliders | `graph-block.tsx` |
| `viz` | An interactive page: any HTML, or changes to a page made earlier | `viz-block.tsx` |
| `followups` | One to four suggested next questions (the prompt asks for at most three) | `followups-block.tsx` |
| `lab` | A lab the chat can make, with the button that starts it. Only chats are told about it (see [Labs](labs.md#from-a-chat)) | `lab-block.tsx` |

Renderers live in `components/ui/interactive-blocks/`. Mermaid diagrams are ordinary Markdown fences; see [Markdown display](markdown.md).

## Prompting

`INTERACTIVE_BLOCKS_PROMPT` describes every format with an example and its limits. Teach always includes it. Its rules require one or two quizzes in each section, at least one applying the idea to a new case, with question types varied across the lesson. They also ask for a visual wherever the idea has a shape and a steps block only for a trace through three or more dependent steps. Follow-ups appear only when the section leaves questions open. Each block type's guidance says when not to use it as well as when to: a mermaid diagram needs branching or several stages, and data is shown as a code block.

Typed chat follows the formats with `CHAT_INTERACTIVE_BLOCKS_GUIDANCE`, which overrides that advice: most replies need no block. A quiz needs the learner to ask for one or ask to be taught a whole topic, a steps block needs a problem or worked example to work through, a visual goes in when seeing or trying the idea teaches more than reading about it, and follow-ups need a question about what to do next. It also describes what a page can do in a chat (`CHAT_PAGES_GUIDANCE`). Both are in the chat's thread instructions, sent once. `CHAT_INTERACTIVE_BLOCKS_REMINDER` repeats the rule beside each message, since long sources and earlier replies outweigh it otherwise. Spoken chat is sent none of this and is told to write only what should be heard.

## Validation

`parseInteractiveBlock` validates a fence against `INTERACTIVE_BLOCK_LIMITS`. Some of the limits: quiz IDs of letters, digits, `_` or `-`; 2–6 choice options; 3–8 ordering items; 2–6 matching pairs with up to 2 extras; up to 6 cloze blanks; step bodies up to 4,000 characters; up to 6 graph series, 4 sliders and 500 points per series. A block that fails validation is shown as its source code, and a fence still streaming waits until it closes.

Ordering and matching options are shuffled with `stableShuffle`, seeded from the block, so the browser and server always agree on the order shown.

## Quizzes and scoring

A quiz's answer key is in the reply, but the learner's answer is scored on the server. Teach answers go to `POST /api/teach/answer`, which finds the quiz in the saved reply with `findQuizBlocks`, saves it as a learning item and records the answer; see [learning core](learning-core.md#scoring-an-answer). The browser grades with `gradeQuizAnswer` for immediate feedback, using the same rules through `structuredQuestion`. A chat quiz can be saved to a unit's question bank with **Save to practice** (see [practice](practice.md#saving-chat-quizzes)).

## Graphs

Graph expressions are never run as JavaScript. `lib/graph-expression.ts` parses them into a small syntax tree supporting numbers, `+ - * / ^`, brackets, `pi`, `e`, a fixed list of maths functions, `x` and declared slider names, and evaluates the tree itself. `lib/graph-plot.ts` samples curves, fits the y range and picks axis ticks, so the maths can be tested without a browser.

## Interactive pages

A `viz` block is any HTML page (up to 150,000 characters), drawn in a card in the reply: `viz-block.tsx` is the card and `viz-frame.tsx` the frame. The frame grows with the page up to 1,400px, then scrolls. **Open larger** fills the screen with the same running frame, because loading it again would lose what the learner did.

### The sandbox

The HTML was written by a model that has read the learner's files and web pages, so `lib/viz-document.ts` treats it as untrusted. It runs in a `sandbox="allow-scripts"` frame, which can't reach the app, its storage or the network, inside another frame of Blitz's own. The policy in both (`VIZ_CONTENT_SECURITY_POLICY`) allows scripts and styles written in the page and `data:`/`blob:` images, fonts and media. Those scripts are marked with a nonce, so the page can't go to a `javascript:` address: Safari would run it and put the HTML it returns in the same frame, without any of the protections below. A nonce also lets a marked script load from any address, so a second policy (`VIZ_INLINE_SCRIPTS_POLICY`) allows only scripts written in the page, and a script has to pass both. The outer frame is there because a page can send itself to another address, with whatever it knows in the link, and only the frame around it can refuse that. WebRTC isn't covered by any policy, so the bridge script takes it away and removes frames a page adds, which would have it back. It keeps its own copies of the browser functions it relies on, since a page can replace them. It couldn't see a frame inside a shadow root, so a page can't have one: `attachShadow`, `document.write` and `shadowrootmode` in the page's HTML are taken away, and so is every function with "HTML" in its name other than `innerHTML`, `outerHTML`, `insertAdjacentHTML` and `getHTML`, which don't make one. `history.back`, `forward` and `go` are taken away because in Safari and Firefox they move the whole tab. `tests/viz-sandbox.test.ts` tries the ways round this in each real browser it finds: Chromium or Chrome, plus Playwright's WebKit and Firefox when they are installed. CI has only Chrome, so when you change the sandbox, run `npx playwright-core install webkit firefox` first.

The policy doesn't cover every `link` either: Chrome requests a `prerender` one, and Safari connects to a `preconnect` one, as soon as it is added. So `<link` in the page's HTML is renamed, and everything that can make the element as the page runs refuses to. If you find another way to make one, add it to `LINKS` in the same test. Playwright's Chromium doesn't act on `prerender`, so try that in Chrome itself.

This part works by taking things away, so treat it as weaker than the policy. One gap is left: when a page tries to open another address, Chrome, and Safari for a link, can connect to its server before the frames refuse. No request is sent, but the page chooses the server's name.

A page knows only what Blitz gives it: the theme, its own state and, if it asks, the learner's progress as names and counts (`vizStudy`). It can't act either. It can suggest buttons, which Blitz draws and the learner presses.

A new browser feature that reaches the network on its own could still get those names out, so don't give pages anything more private without thinking about that.

### Look and libraries

Theme colours are passed in as CSS variables (`VIZ_TOKENS`) and updated by message when the theme changes. The app font (Instrument Sans, Latin, variable weight) is embedded as a `data:` URL: `lib/viz-font.ts`, generated by `node scripts/build-viz-font.mjs`. Base styles give plain buttons, inputs, sliders, tables and focus rings the app's look, and `button.primary` the main one. The prompt tells models to use a few classes instead of their own styles: `row`, `cell` (with `on` and `off`) and `note`. They all sit in `:where()`, so a page's own rules still win.

`<script src="blitz:chart"></script>`, `blitz:three` and `blitz:katex` add Chart.js, three.js and KaTeX. Blitz puts the code inside the page, since the page can't fetch it. The files are in `public/viz/`; run `node scripts/build-viz-libraries.mjs` after upgrading one. Licenses for these and the font are in `public/licenses/`.

### State

`blitz.start(defaults, draw)` draws a page from its state, and `blitz.save(state, note)` keeps it and draws the page again. `components/chat/use-saved-pages.ts` saves it in `vizStates` (up to 8,000 characters for each page and 100 pages for each chat), in chats and lessons alike. Nothing is saved until the learner uses the page, which the browser vouches for and the bridge proves with a key the page can't read.

A page with an id, as in <code>```viz #paths Shortest paths</code>, can be changed by a later reply. Without a title, it is named from its id. A JSON object under the same id changes those parts of its state and keeps the rest. HTML under the same id replaces the page and starts it afresh, unless its closing fence is missing: a reply stopped with **Send now** counts as finished, wherever it had got to, so the whole page and its progress are kept. Either way the page moves to that reply and its earlier place links to it. `lib/viz-pages.ts` works this out from the messages. Each write or change is a version, and saved state notes the version it was made on, so a change a reply made is applied once.

### In a chat

`components/chat/use-chat-pages.ts` adds what only a chat has:

- A page used since the last message goes with the next one as an attachment with its state, shown as a chip the learner can take off. When a chat is rebuilt for the tutor, only the latest state of each page is recalled, and it doesn't take the place of a file.
- `blitz.offer({ask})` shows a button that sends exactly the text on it, leaving whatever is in the message box. `{open: "drill" | "review" | "practice" | "lesson"}` shows a link that Blitz names. Beside a lesson the links are left out, since they would lead away from it.
- The draw function's second argument is the learner's progress in the chat's module.
- A page that reports an error shows **Ask Blitz to fix it**, which sends the error along.

Teach pages only keep their state. The side chat is where a lesson's questions go.
