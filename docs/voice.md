# Voice

Dictation, spoken conversations and voice lessons. Speech is recognised and made on the computer running Blitz, with no cloud speech service. A spoken question goes through the same chat, provider and saved history as a typed one, so the provider sees the transcript and the sources, never the audio.

Listening needs an Apple silicon Mac on macOS 14 or later. On other computers its buttons are left out, and on an older macOS setup says what it needs (see [what shows where](local-speech.md#what-shows-where)). [Local speech](local-speech.md) covers setup, the models and their workers.

## Controls

| Control | What it does |
| --- | --- |
| Microphone, in the composer | Dictation. Words appear as you talk. Tap again to stop, then edit or send. It never sends by itself |
| **Talk**, beside it | A hands-free conversation. Finished turns send themselves, and talking over a reply stops it |
| **Read aloud**, on a reply | Reads it, even while it's still being written. The microphone doesn't interrupt it |
| **Read replies aloud**, in a lesson's ⋯ menu | Reads each new reply once it finishes, starting with the section title. Kept in the browser, and off during voice mode |
| **Voice lesson**, in the same menu | Reads the lesson aloud as it's written |

**In a conversation**, a voice bar replaces the composer. Its label says whether Blitz is listening, hearing you, thinking or speaking, and the caption shows your words, then the sentence being spoken.

- When you talk over a reply, the words you didn't hear are struck through, and the model is told privately how much you heard. Your message stays exactly what you said.
- Speaking again before a reply begins stops it and answers both messages together. The stopped reply shows as "Stopped".
- Muting stops audio leaving the browser and drops a turn still being transcribed, so words said before muting are never sent. Space mutes and Escape ends voice.

**In a voice lesson**, anything you ask goes to the side chat, whose answer is read aloud. The lesson keeps writing meanwhile, then carries on from the sentence it stopped at. The next button, N, or saying "next", "go on", "continue" or "carry on" moves on once the section has finished writing. On a phone the side chat closes when the lesson resumes, unless you opened it yourself.

Hiding the page ends the microphone session, even while models load or the permission prompt is open, so it never starts in a background tab. A session that fails offers **Try again** or **Type instead**.

## Phone access

Browsers only allow the microphone over HTTPS, or on localhost. With Tailscale connected on both devices, run this on the Mac:

```sh
tailscale serve --bg --https=8443 http://127.0.0.1:3007
tailscale serve --bg --https=8443 --set-path=/voice http://127.0.0.1:3107/voice
tailscale serve --bg --https=8443 --set-path=/convex http://127.0.0.1:3220
```

Then open the Mac's Tailscale name on port 8443. An HTTPS page can't open a plain `ws://` connection, so it reaches the voice service and Convex through `/voice` and `/convex` on its own address (`lib/client/convex-url.ts`).

- If Convex isn't on 3220, use the port in `.convex/local/default/config.json`.
- These ports are for the background server or `npm run dev:lan`. The desktop app's own copy uses 3008 and 3108 (see [what it opens](desktop-app.md#what-it-opens)).
- The voice service allows this Mac's Tailscale name on port 8443. For another port or proxy, set `BLITZ_VOICE_HTTPS_PORT` or `BLITZ_VOICE_ORIGINS` (see [configuration](configuration.md#speech)).

## How a turn is heard

The browser streams echo-cancelled 16 kHz mono audio over a web socket to `scripts/voice-service.ts`, which listens on loopback only, on the web port plus 100. `GET /api/audio/voice` gives the browser its address. It takes at most two connections, and 32 kB a frame.

A listening worker per connection runs Silero VAD, which finds speech, and Smart Turn, which decides whether you've finished. It asks after 200 ms of silence and every 400 ms after that, and takes the turn at a probability of 0.5 or after 1,400 ms.

- **Captions**: the current stretch is transcribed about every 300 ms, or every 900 ms while only Whisper is available.
- **Dictation** opens the microphone straight away and loads the models meanwhile. The browser keeps up to a minute of audio, then sends it in one go after a `held` message, so the service doesn't trim or split it before the listening worker has caught up. A conversation loads the models first.
- **Dictation** commits each stretch at a pause, or after 25 seconds without one.
- **A head start**: transcription begins at a pause, and is thrown away if you carry on.
- **Two recognisers**: Parakeet Ultra takes about 0.05 seconds a sentence. Whisper, at about 0.7, takes over when Parakeet Ultra is under 85% sure, hears nothing, or hears a lone word that isn't an everyday one. Only Whisper can be told which of the lesson's words to expect, so a term Parakeet Ultra confidently mishears stays wrong.
- **Openers**: a turn that's only "Okay." or "Um, so" waits a second for the rest.
- **Limits**: a turn over two minutes is taken as it stands. A session closes after 30 minutes with no audio.

Words said while a turn is still being transcribed are kept and heard next.

### Telling you from the reply

The reply comes back through the speaker, so the microphone hears it too. Browser echo cancellation takes about a second to settle at the start of each reply and lets scraps through. Three checks cover that:

1. The browser says which piece of the reply it's playing (`piece`, `playing`, `quiet`). The worker compares the microphone with that same audio, holding speech for up to 0.9 seconds until it's known not to be an echo. Held speech counts from when it started, so nothing is lost.
2. Recognised words are compared with what the reply said in the last second or so. If they're only its own, they never become a caption or a turn. "Stop" and "wait" always count as yours.
3. Detected speech only turns the reply down. It stops once there are real words, so a cough or a door doesn't end it. Phrases Whisper writes for noise ("Thank you.", "you", "Thanks for watching") are dropped when they stand alone.

If a reply was stopped but no turn went out, it carries on from the sentence it stopped at. The turn log marks an ignored echo as `echo`.

## How a reply is spoken

Spoken chat uses a fast model: Haiku on Claude Code, and on Codex the first Luna, mini or Spark model in the catalogue, unless the chat is already on one. Other providers keep their model. `BLITZ_VOICE_MODEL` overrides it. The prompt asks for plain speech, with no Markdown, quizzes or diagrams. A voice lesson keeps the lesson's own model and Markdown.

`lib/speech-pieces.ts` cuts a growing reply into whole sentences, because a cut inside one makes the voice restart its intonation. A sentence over 360 characters splits at a semicolon, colon or dash, then a comma, then a space. Code and other blocks are skipped. The player schedules at most two pieces ahead and highlights the words where the browser can.

Next owns the speech and recognition processes, so dictation, voice mode and read aloud share the same loaded models and queue. The socket service owns only the listening workers, which exit with their connection.

## Logs and privacy

Voice turns are logged to `~/Library/Application Support/Blitz/voice/turns.jsonl` (`BLITZ_VOICE_DIR` moves it), readable only by your user. **The log holds the words you said and the replies**, with timings for finding problems. At 10 MiB it rotates to one older file. Delete both to clear it.

Audio is held in memory for one turn. The recognisers get a private temporary file, deleted straight after, even when the turn is cancelled.

## Tests

`tests/voice-echo.test.ts`, `tests/voice-lifecycle.test.ts` and `tests/voice-turn-taking.test.ts` cover echoes, hidden pages, muting, dropped noise and interruptions. The echo check itself is tested in [voice-engines](https://github.com/agmada-asa/voice-engines). Tests use synthetic speech, so try a change to turn-taking or echo handling on a real phone, in a room.
