# Sharing

A project, unit, exam paper, lab or recording can be saved as one `.blitz` file, sent any way people send files, and added to another Blitz. Nothing is hosted, so there are no links, accounts or expiry.

## The file

A `.blitz` file is a zip with a `manifest.json` that says what is in it (`lib/share/format.ts`):

| Entry | Holds |
| --- | --- |
| `units/<key>.json` | A unit's lesson, practice questions, section recaps and cards |
| `text/<key>.txt` | A course file's extracted text |
| `originals/<key>/original` | The course file itself, when it was ticked |
| `exams/<key>.json` | A paper with its answers and mark scheme |
| `labs/<key>/…` | A lab's folder, without installed packages, saved work or secrets |
| `recordings/<key>.json` | A recording's script |

`SHARE_VERSION` goes up only when an older Blitz would add the file wrongly. That Blitz then asks for an update instead. Fields a Blitz doesn't know are ignored.

## Making one

**Share** in a menu calls `openShare` (`lib/client/share.ts`), and `ShareHost` shows the dialog over whatever page is open. `POST /api/share/contents` lists what there is, `POST /api/share/export` writes what was ticked, and `GET /api/share/export/<token>` downloads it. Finished files wait in `Exports/<token>/` in the data folder and are deleted within a day or so.

What goes in is picked field by field, not copied from the database, so answers, progress, chats and marks stay behind. A lesson travels as its outline, its opening and the newest finished reply for each section (`lib/share/lesson.ts`). The outline is always whole, so the other person's agent knows what the missing sections are about. Refresher cards are written from everything the tutor said, answers to questions included, so they go only from a lesson where the learner asked nothing. A course file's web address goes without its query, where sign-in tokens are.

In the Mac app, **Share** opens the system's share menu (`desktop:share-file` in `electron/main.mjs`). A browser can only download.

## Adding one

`POST /api/share/import` keeps a copy in `Imports/<token>/` and reads only its manifest, for the dialog. `POST /api/share/import/<token>` adds it, to a project or to a new one. Everything added is taken out again if any part fails (`lib/server/share/undo.ts`). What has been added is noted in `Imports/<token>/undo.jsonl` as it goes, so an import that Blitz was closed in the middle of is taken out as it next starts, once the database answers. Notes are never kept for a later start than that, when the learner could be using what was added. No model is called and nothing in the file is run.

On a computer, **Import** offers only `.blitz` files. On a phone or tablet it offers every file, because those go by the type an app gives a file and could grey out a real one (`importAccept` in `lib/client/share.ts`). Whatever is picked, the route decides from what's inside whether Blitz made it.

The Mac app opens `.blitz` files from Finder: it sends the file to the same route, then loads `/?import=<token>` (`electron/shared-files.mjs`). Their icon is drawn from the app's as each Mac app is built (`renderFileIcon` in `scripts/desktop-icons.mjs`).

### A shared lesson

The lesson is an ordinary Teach session (see [Teach](teach.md)) with `teachReceivedSectionIds` set, and its written sections wait in `receivedLessonParts`. It opens on its contents with **Quick check** and **Skip**.

1. The learner's own agent marks the check and plans the lesson, as in any other. This is what decides which sections they need.
2. For each section, `receivedReply` (`lib/server/chat-turn/received.ts`) runs before the chat route starts a turn. If that section came with the file it is shown at once, with no model call. Otherwise the agent writes it.
3. A section the plan would have made shorter is shown in full when it came with the file, since that costs nothing. A question or **Teach again** always goes to the agent.

A turn that failed doesn't hold up the sections that came with the file. They need no agent.

### Labs

A shared lab's folder has a `.shared.json` marker until the learner agrees to run it. Everything that starts a lab checks it, and so does the agent's check of its own work. See [Labs](labs.md#shared-labs).

### Recordings

A recording is added with the status `script`. See [Project audio](project-audio.md#shared-recordings).

## What this trusts

The file is someone else's, so:

- Every entry's name, size and checksum is checked, and files that would unpack to more than 2 GB are refused (`lib/server/share/archive.ts`). Every JSON part goes through a schema with limits.
- Lesson text is shown like any other reply. It is also part of the dialogue the learner's agent reads, so a file could try to give the agent instructions there. A lesson's agent has read-only access to the unit's folder.
- Course text is marked as reference material in prompts, like the learner's own.
- A lab is a program. The warning is the only thing between it and the learner's files, which is a decision and not an oversight.
