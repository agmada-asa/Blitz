# Generation evals

Evals run real course files through the source pipeline and score what
survives, so changes to extraction and splitting can be compared against a
recorded baseline instead of judged by eye.

## Ingestion eval

`node --experimental-strip-types scripts/eval-ingestion.ts` runs each file through the two
stages `prepareStoredSource` uses for uploads (`extractNormalizedStoredSource`
and `segmentPreparedDocument` in `lib/server/source-ingestion/prepare.ts`) and
reports:

- **Outcome**: whether the file ends up with passages to teach from, or where it
  stops: an extraction limit such as the PDF page cap, an unreadable file, the
  25 MB preparation bound, or the 6,000 passage limit. The upload route saves a
  stopped file without text or passages, so lessons can't use it.
- **Page density**: page count, pages with fewer than 150 characters of text,
  and median characters per page. Low-text pages are usually diagrams,
  equations or figures, where text extraction alone loses teaching content.
- **Passage quality**: passage count and sizes, the share of passage ends that
  cut through a sentence, the share of text repeated by overlap, and the share
  of passages with a structural title. The report calls passages sections.

It sends nothing to a model and writes nothing to Convex. It takes seconds.
Pass `--suite <id>` to run one suite, or `--manifest <path>` to use another
manifest.

## Suites

Suites live in `evals/suites.local.json`, which is gitignored because it names
personal files. Copy `evals/suites.example.json` to start. Each suite lists
files or directories relative to `root`, optional `exclude` file names, and
optional `reference` file names for supporting material such as a textbook
that should add evidence and depth without setting what is taught.

## Reports

Each run writes a JSON report to the gitignored `.eval/` directory. Reports
contain file names, counts and ratios, never source text. Keep the baseline
report from before a change to compare against the run after it.
