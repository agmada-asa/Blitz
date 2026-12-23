# Podcasts and audiobooks

A project's **Listen** tab makes two kinds of recording. An **audiobook** reads one source from start to finish. A **podcast** is a conversation written from a project's sources, or one unit's, lasting about 15, 30, 60 or 90 minutes.

Writing the script uses the **Finding sources** model, so both use the learner's AI plan. Speaking it is free and happens on the computer hosting Blitz (see [local speech](local-speech.md)).

## Voices

**Settings › Audio** offers five Kokoro voices, and two [lifelike voices](local-speech.md#lifelike-voices) on an Apple silicon Mac. **Podcast hosts** is one or two of them, in order: with two, they alternate. **Narrator** reads audiobooks, lessons and chat replies. Until one is picked, the first host narrates (`resolveAudioVoices` in `lib/voices.ts`).

## Making one

`POST /api/projects/[projectId]/audio` starts a background job, and `GET` lists them. The browser polls while one is active. An audiobook's progress is counted in pieces spoken, and a podcast's in audio made against the length asked for.

**An audiobook's script** (`lib/server/audiobook-script.ts`) is a light spoken edit of the source, section by section. The model restores sentence flow and skips page furniture and access codes. For a PDF it re-reads the original first, so better extraction reaches older imports too. It never sees images, so it describes a diagram only when the text has a caption or label for it.

**A podcast's script** (`lib/server/podcast-script.ts`) starts from the sources, summarised in sections when there are many. The model writes an outline, then sections of about five minutes, and each must pass a dialogue and word-count check before it's spoken.

In both, source text and the optional focus are treated as data. Scripts keep words, names and acronyms in their normal spelling, and any pronunciation the model adds is discarded, because it made familiar words come out in syllables. Blitz [respells a few abbreviations](local-speech.md#kokoro) itself as each piece is spoken.

Everything is saved in the project's `Audio/<id>/` folder: the script, the timed transcript and a WAV file. WAV isn't compressed, so long recordings take real space. `/api/projects/[projectId]/audio/[audioId]/file` serves it with byte ranges, for seeking.

## Playing a podcast while it's made

An audiobook plays once it's finished. A podcast plays from its first half minute:

1. Each section is handed over as soon as it passes its checks (`onSection`, `hand-off.ts`), so one is spoken while the next is written.
2. Each spoken passage goes onto the end of `episode.unfinished.wav` (`growing-wav.ts`), which is renamed to `episode.wav` when the last one is in. What plays early is the start of the file that's kept.
3. Until then, the item's `audioUrl` is `…/file?through=<audio bytes>&retry=<attempt>`. The route serves the file as it was at that length, with a header to match, so every copy is a complete WAV that any browser can seek in.
4. The listening room asks for the transcript every 5 seconds, or every 1.5 when playback has caught up. `RecordingPlayback` (`lib/client/recording-playback.ts`) plays the copy it has and moves to the newest at its end, which is always the end of a passage.

One `<audio>` element is used throughout, because phones only let a page start one the listener has already played. The seek bar covers the length asked for and shades what's ready. **Download when finished** starts the download once the last part is in, if the page is still open.

If a section can't be written, the ones before it are still spoken, and the podcast fails with that audio playable. **Try again** starts over and discards it. The new one keeps its ID but has a higher `retries`, so saved positions and old copies aren't used for it.

## Listening

The listening room (`/projects/[projectId]/listen/[audioId]`) follows the transcript and can seek to any passage. Passage times are measured for each audio part, then shared out by text length inside it, so they're approximate.

Asking about the current passage, or up to twelve selected ones, pauses playback and opens [Ask Blitz](practice.md#ask-blitz) beside the transcript. Only the chosen text, speakers and times are attached, not the whole recording.

`components/ui/audio-player.tsx` draws the player. Speed is kept in the browser for every recording, and position for each one. Neither syncs between devices.

## Jobs

One recording per project is made at a time. A job whose process has gone, or that's over 24 hours old, is listed as failed. Listing never writes, so a poll can't race a delete.

- **Try again** (`POST …/audio/[audioId]/retry`) uses the same source, unit, length and focus, with the voices saved now. It's refused while another job in the project is running.
- **Delete** (`DELETE …/audio/[audioId]`) removes the whole `Audio/<id>/` folder after a confirmation, and is refused while that recording is being made.

Start, retry and delete share one lock per project.

## Shared recordings

A recording from a [`.blitz` file](sharing.md) has its script but no audio, and the status `script`. **Make audio** goes through the retry route and speaks it with this computer's voices, so it uses none of the learner's AI plan.
