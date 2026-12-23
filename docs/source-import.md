# Adding material

`Add material` (`components/learn/add-material.tsx`) adds files, pasted notes and public links to a module, filed under a new or existing unit. Every route in goes through `POST /api/sources/upload`, so each source gets the same extraction, passages and citations. A source is ready to teach once its text is extracted; see [Teach](teach.md).

## Entry points

- **Files** upload one at a time, so a file that fails leaves a row with its error while the rest carry on. The picker accepts PDF, PowerPoint `.pptx`, Word `.docx`, Markdown, plain text, `.vtt` and `.srt` subtitles, HTML, CSV, JSON and common code files.
- **Pasted notes** are saved as a Markdown file named after their first line (up to 60 characters), or `Pasted notes.md`.
- **Links** go through `POST /api/sources/fetch`, which downloads the page with the pinned public URL transport (5 MB, 15 seconds, three redirects; see [source ingestion](source-ingestion.md#public-urls)) and returns the bytes. Word links are refused with 415. Links to `.vtt` and `.srt` subtitles come back as plain text. The browser then extracts the text with `extractSourceResponse` (`lib/client/extract-source.ts`): PDFs go through the browser PDF reader, PowerPoint decks through a small ZIP reader that emits `[Slide N]` markers, and HTML through the browser's `DOMParser`, which prefers the first `main`, `article` or `[role="main"]` region, drops navigation, scripts and styles, and keeps headings. Whatever the format, the result is uploaded as a `.md` file, with the final URL in `x-blitz-source-url` so citations can link back to the page.

## The upload route

`POST /api/sources/upload` takes the body as a stream with `x-blitz-project-id` and `x-blitz-filename` headers, plus optional `x-blitz-unit-id` and `x-blitz-source-url`. It:

1. Streams the original into the project folder (`BLITZ_DATA_DIR`, default `~/Documents/Blitz`) with no size limit, hashing it as it goes.
2. Creates the source record. A file with the same content hash in the project is reported as a duplicate, with the unit it already belongs to.
3. Claims the ingestion job with a lease, extracts the text with `prepareStoredSource` (see [source extraction](source-extraction.md)), and writes its passages to `sourceChunks` in batches of 200.
4. Marks a source over 600,000 extracted characters (about 250 dense pages) as a **reference**: Teach searches it instead of teaching it as one unit.
5. Saves up to 450,000 bytes of the text on the source record. The full text stays searchable through its passages.

The upload route returns `ready`, `unsupported` or `pending` in `SourceUploadResult`. If another upload is still reading the same file, the route returns HTTP 202 with its source ID. The dialog keeps the rows from earlier adds and follows pending IDs in batches of 16. It offers **Start learning** when the last read settles and at least one teachable source belongs to the selected unit. A source moved away, deleted or classified as a reference while being read does not qualify.

If an upload leaves a newly created unit empty, the dialog or MCP can ask `units.removeIfEmpty` to remove it. Cleanup is best effort. It skips edited, started or populated units and units over an hour old. Closing the dialog while a file is pending can leave an empty unit.

A file Blitz can't read (a scanned PDF, an unknown format) stays saved and is marked unreadable, so an agent can still open the original. Other failures mark the job failed and can be retried. `POST /api/sources/retry` re-reads the stored original through the same extraction; the worker's `ingestion` loop calls it to finish uploads cut off by a restart.

## The Sources page

The Sources page reads placement and status with `sources.listForManager` and returns only the fields the list draws. This avoids a separate list of status IDs capped at 500. The query still reads the project's source records and is subject to database transaction limits. Uploaded originals use their newest ingestion job. Text sources that are already ready skip the extra preparation job read because research checkpoints duplicate their text. Older unfinished text sources use the latest job for progress. Source detail and Add material use `preparation.sourceStates` for individual sources and batches.

Sources can be renamed (the original file keeps its name), placed in units and deleted.

A source can belong to several units. It keeps one home unit in `sources.unitId`, and each further unit is a row in `sourceUnitLinks`; reference books have neither. Code that needs a unit's sources reads them through `sourcesInUnit` in `convex/sourceUnits.ts`, which returns home and shared sources once each, so Teach, practice, mock exams and lesson updates all see a shared file. **Change units…** saves the file's place (units, reference books, or no unit) with `units.setSourcePlacement`, which refuses the save with a `placement-changed` error if the file moved after the dialog opened; `units.moveSource` puts a source in exactly one unit and drops its shares. When the home unit is taken away, the next chosen unit becomes home and keeps the time the file was shared into it (`sources.unitAddedAt`). A file counts as new to a unit from when it joined that unit, so lesson updates and recent material pick up a file moved or shared in later. A lesson update whose files leave or rejoin the unit while it runs fails instead of merging. Deleting a unit keeps a shared source in its other units, and uploading a file that's already in the module to another unit shares the existing source instead of copying it. `POST /api/sources/delete` removes the records through Convex, clears the source's passages in batches, then deletes the original from the project folder.

The Library lists projects without counting their sources or cards, so it never shows a partial count.
