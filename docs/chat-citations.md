# Chat citations

Chat replies and lessons link to the passages they rest on. Opening a citation shows the source beside the reply, or full screen on a phone, scrolled to the highlighted passage in the original's own view. It can also open in a new tab.

## Source storage

Project sources go through the usual [ingestion](source-ingestion.md). Files attached to a chat go through `POST /api/chat/files` instead, which saves the original, extracts text where it can, and records it in `chatDocuments`. They're never taught.

| Attached file | What the model gets |
| --- | --- |
| Text and code | Up to 480,000 characters are saved, read from the first 500,000 bytes |
| PDF, Office, HTML, Markdown | The extracted text. Over 500,000 bytes, a 100,000 character preview is saved, with the full text in a file beside it |
| Images | The image, up to 50 MB, or [a smaller copy](#images) |
| Anything else | A line naming the file, which the agent can open with its own tools |

A message sends at most 96,000 characters of attachment text. Every file is also copied into the agent's `attachments/` folder, with its paths in the prompt. There's no size limit except for images. A public PDF or PowerPoint link keeps its downloaded original too. Other links keep their text and the address.

Sending a message uses the saved document, never text supplied by the browser. A branch gets its own document records, pointing at the same originals. Deleting a chat removes the records it owned without a project. Project uploads stay until the project is deleted. The files on disk are kept either way.

### Images

Providers limit the size of a request, so `lib/server/chat-turn/fit-images.ts` keeps a turn's images within 14 MB together and 3.7 MB each. That suits the strictest of them: Gemini and Amazon Bedrock take 20 MB a request, counted in base64, which adds a third.

- Images that fit are sent untouched. Otherwise the largest are sent as smaller WebP copies, made with `sharp`, until everything fits. The saved original and the copy in `attachments/` don't change.
- The model is told which images are smaller copies, by their place in the message, with the path of each original in `attachments/`, so it can open one, or crop it, when it needs finer detail.
- A copy has at least 1.25 million pixels, unless the original has fewer. Small text in a full-screen Retina screenshot is still readable at that size.
- Codex is given its images as files in a temporary folder (`lib/server/providers/turn-images.ts`), because agent-engines limits one message to it to 8 MB. The others get them inside the request.
- When a session is rebuilt, earlier images are fitted together with the new message's.
- This happens after the message is saved, and stops if the reply is paused.
- An image that still can't be shown is named in a notice on the reply, and the model is told it hasn't seen it. That covers a damaged image, too many to fit, and earlier images a new provider refuses when a chat moves to it.

## Choosing and checking passages

Before a reply starts, `chatCitations.prepare` builds a manifest from attachments, card snapshots and the project's search results. For a lesson, it uses the unit's passages from `units.teachContext` and matches from the module's reference books.

- **Splitting**: `sourcePassages` (`lib/citations.ts`) cuts at markers and at sentence or paragraph breaks, at most 1,800 characters each.
- **Labels**: a page, slide or timestamp if there is one, else the nearest heading, else `Section N`. A heading never replaces a page or slide, so a `# comment` in lecture code keeps its page. Times are read only outside pages and slides.
- **Limits**: 80 passages and 48,000 characters. Passages matching the question come first, with one kept for each source, and previously cited ones are kept for follow-ups. A lesson ranks by the section being taught (`citationFocus`), because "Next section" says nothing about the topic. Only the latest 32 attachments and 24 messages are considered.
- **Books**: a source row stores at most 450 KB of text. Past that, a passage comes from its own chunk (`chunkPassages`), which knows its page.

The model gets the manifest as untrusted JSON and cites `citation:ID` links. Only IDs in that reply's manifest become links, so the model can't invent a file, path or address. This proves where a citation points, not that the passage supports the claim. That's for the reader to check, which is why it's shown.

The manifest is saved before the reply streams, so reloads, retries and branches keep it. When the material can't answer a question about what it says, the prompt tells the model to say so.

## The reader

`chatCitations.read` returns the source's text and the exact range to highlight. If the source has since been deleted or changed, the saved passage is still shown. Only PDFs and text open inline, and other originals download.

`originalViewer` (`lib/source-viewers.ts`) picks the view:

- **PDF** renders the cited page and highlights matching text (`pdfHighlightItems`), sentence by sentence when the whole passage doesn't match. Fonts and layout can still stop a match, so the **Passage** tab always has the exact text. Pages are physical ones, which can differ from the printed numbers.
- **Slides** draws a PowerPoint deck in the browser (`lib/client/pptx-slides.ts`). See [showing the original](source-extraction.md#showing-the-original) for what it leaves out.
- **Document** draws a Word file with `docx-preview`, in a shadow root because it writes values from the file into CSS unescaped.
- **Formatted** draws Markdown, and Word files whose original wasn't kept.

Slides, documents and Markdown find the passage with `quoteMatchSpans`, which ignores spacing, case and Markdown syntax. The highlight uses the CSS Custom Highlight API, so the original is never edited.

`Open original` (`citationOriginalUrl`) goes to the right place where it can: a PDF at its page, a YouTube video at the moment, and a web page at the passage, through a `#:~:text=` link that depends on the browser and on the page still having those words.

## By type

| Source | Label | Where it opens |
| --- | --- | --- |
| PDF, including slides saved as PDF | `Page N` | The PDF at that page |
| Whole textbook | `Page N` | The PDF at that page. The Passage tab shows the text around it |
| PowerPoint | `Slide N` | Slides, at that slide |
| Word | Heading, else `Section N` | Document |
| Markdown | Heading, else `Section N` | Formatted |
| Plain text, pasted notes, code | Heading, else `Section N` | Passage |
| Subtitles and timestamped text | `m:ss` or `h:mm:ss` | Passage. A YouTube source opens at that moment |
| Web page | Heading, else `Section N` | Passage. `Open original` scrolls the live page |
| PDF link | `Page N` | Passage. `Open original` opens the live PDF at the page |
| Imported with Find sources | As its format above | As a link |
| Chat attachment | As its format above | As its format above |

A saved HTML page is shown as text only, because drawing untrusted HTML in the app would need a sanitiser.

## Tests

`tests/citations.test.ts` covers passages, labels and matching for each type. `tests/citation-persistence.test.ts` runs the Convex handlers for attachments, ownership, branches and deleted sources. `tests/research-units.test.ts` checks that an imported page can be cited as soon as it lands.
