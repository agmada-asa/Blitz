# Local voice

Voice input and speech synthesis run on the host Mac. No cloud speech API or other application is required. Spoken questions use the same chat provider and saved history as typed questions. The configured reply provider receives the transcript and source context.

## Setup

Use an Apple silicon Mac. Press Talk or the microphone and choose **Set up**; [local speech](local-kokoro.md#setup) says what that installs.

The desktop app and LAN runner supervise the voice service automatically. If starting Next separately, also run `node --experimental-strip-types scripts/voice-service.ts` with the same `BLITZ_PORT`. The service binds only to loopback, using the app port plus 100: 3107 for the LAN runner, 3108 for the default desktop app. Set `BLITZ_VOICE_PORT` to change it.

The models and the processes that run them come from the [voice-engines](https://github.com/agmada-asa/voice-engines) package. Setup downloads Whisper large-v3-turbo (1.6 GB); the first microphone use downloads the two small listening models, Silero VAD and Smart Turn v3.2. Setup also starts installing Parakeet Ultra in the background: a 600 MB download, then a few minutes building its worker, which needs Xcode's command line tools (`xcode-select --install`). Whisper does everything until Parakeet Ultra is ready, and for good on a Mac without those tools. Speech uses MLX Kokoro on Apple silicon, with ONNX elsewhere, or Chatterbox Turbo for the two [lifelike voices](local-kokoro.md#lifelike-voices). Model downloads require a network connection; subsequent recognition and synthesis run locally. Initial startup can take several minutes. Cancel microphone or End voice releases a pending session.

Parakeet Ultra and the listening models are kept in `~/Library/Application Support/voice-engines`, shared with any other app that uses the package. Parakeet Ultra's model is by FluidInference and Moondream, licensed CC BY 4.0.

Intel Macs and other operating systems do not currently have a speech to text backend, so Talk, dictation and voice lessons are left out there (see [what shows where](local-kokoro.md#what-shows-where)). The rest of the app still works without installing speech dependencies.

## Phone access

Microphone capture needs HTTPS, or localhost on the Mac. With Tailscale installed and connected:

```sh
tailscale serve --bg --https=8443 http://127.0.0.1:3007
tailscale serve --bg --https=8443 --set-path=/voice http://127.0.0.1:3107/voice
tailscale serve --bg --https=8443 --set-path=/convex http://127.0.0.1:3220
```

These ports are for the background server or `npm run dev:lan`. For the desktop app running its own copy, use 3008 and 3108 (see [local desktop host](local-desktop-host.md#ports)).

Open the Mac's tailnet HTTPS hostname on port 8443. This leaves other HTTPS ports alone. An HTTPS page cannot open plain `ws://` to local Convex, so it reaches Convex through `/convex` on its own origin (`lib/client/convex-url.ts`); use the Convex port from `.convex/local/default/config.json` if it is not 3220. The voice service discovers this Mac's exact tailnet hostname and allows that origin. For another proxy, set `BLITZ_VOICE_ORIGINS` to the exact comma-separated origins; this replaces the localhost defaults, so include them if you still need them. Proxy `/voice` to the loopback voice service and `/convex` to local Convex. Set `BLITZ_VOICE_HTTPS_PORT` if using a different tailnet port.

## Controls

- The composer microphone starts dictation. Words appear in the box as you talk; tap again to stop, then edit or send. Dictation never sends a message by itself.
- Read aloud is available while a reply is being written. Stop reading stops playback. The microphone does not interrupt ordinary read aloud.
- **Read replies aloud** in Teach's Unit options reads each new tutor reply once it finishes, starting with the section title. Only replies written while the screen is open are read, so returning to a unit doesn't read its history. The choice is kept in the browser, and it's off while voice mode is on. Starting a section's own Read aloud stops it.
- Talk, beside the composer's microphone, starts a hands-free conversation in chat. A voice bar takes the composer's place: the bolt, in your accent colour, has a spark running round it that moves with your voice and with the reply and speeds up while Blitz thinks; the label says whether Blitz is listening, hearing you, thinking or speaking, and the caption shows your words as you say them, then the sentence being spoken. Finished turns send automatically. Talking over a reply stops it; the words you didn't hear are struck through, and the model is told privately how much you heard, so your message stays exactly what you said. Speaking again before a reply begins stops it and answers both messages together; the stopped reply shows as "Stopped". Mute prevents audio packets leaving the browser and discards a turn still being transcribed, so words spoken before muting are never sent. On a keyboard, Space mutes and Escape ends voice.
- **Voice lesson**, in Teach's Unit options, reads the lesson aloud as it is written. The lesson holds only lesson content: anything you say goes to the side chat, which opens with your question, and its answer is read aloud. The lesson then carries on from the sentence it was stopped at, while it keeps writing in the meantime. While the side chat shows, the voice bar sits under it; on a phone the side chat closes again when the lesson resumes, unless you had opened it yourself. The next button, N, or saying "next", "go on" or "continue" moves to the next section once the current one has finished writing.
- A hidden page ends the microphone session, including while models warm or the permission prompt is open, so the microphone never starts in a background tab. Stopping dictation before any audio arrives reports that nothing was heard. Voice mode requests a screen wake lock when the browser supports it. A failed or lost session offers Try again or Type instead; saved chat history remains available.

## Runtime

The browser streams echo-cancelled mono PCM16 at 16 kHz in 512-sample packets. Both modes use Silero and Smart Turn in a per-connection listening worker. While you speak, the current stretch of speech is transcribed about every 300 ms (one transcription at a time, at most the last 20 s) and sent as a `caption`, or every 900 ms while only Whisper is available. Dictation commits each finished stretch at a turn boundary, or after 25 s without a pause, and joins the stretches when you stop. Transcription starts speculatively at a pause; resumed speech invalidates that transcript. End-of-turn probability is 0.5, checked after 200 ms silence and every 400 ms afterwards, with a 1400 ms silence limit.

Parakeet Ultra writes a sentence down in about 0.05 s. Whisper, at about 0.7 s, takes over when Parakeet Ultra is under 85% sure, hears nothing, or hears a lone word that isn't an everyday one. Only Whisper can be given the lesson's words to expect, so a term Parakeet Ultra is confident about but has misheard ("mutax") stays as it is.

The reply coming back through the speaker is told apart from you by its sound. The browser says which piece of the reply it is about to play (`piece`), when it starts (`playing`) and if it stops early (`quiet`); the service fetches the same audio from the speech route's cache, and the listening worker compares the microphone with it. `playing` is placed on the microphone's clock as soon as it arrives, even when that audio is still on its way, so the reply's first words line up with their echo. Sending a question ends dictation, so the reply isn't written into the box. While a reply plays, speech is held for up to 0.9 s until it is known not to be that echo, so an echo never turns the reply down, stops it or becomes a turn. Speech then counts from when it really started, so no words are lost. Muted time is filled with silence so the comparison stays in step. The browser's echo cancellation takes about a second to settle each time a reply starts, and lets scraps through that no longer sound like it. So words heard while a reply plays are also compared with what it was saying in the last second or so: if they are only its own, they never show as a caption, stop the reply or become a turn. Commands such as "stop" and "wait" always count as yours, and so does anything you say once the reply has finished, such as "a queue" after "is it a stack or a queue?". The turn log records an ignored echo as `echo`.

What you say while a turn's last words are being transcribed is kept and heard next.

In voice mode, detected speech only turns the reply down. It stops once a caption or the finished turn holds real words, so a cough, a door or people talking nearby only dip it. A transcript of punctuation alone, or one of the phrases Whisper writes for noise when it stands alone ("Thank you.", "you", "Thanks for watching"), is dropped and listening carries on. A turn that is only an opener ("Okay.", "Um, so") waits a second for the rest of the thought and joins it; if nothing follows, it is sent alone. When words stopped a reply but no turn went out (they were dropped, the learner muted, or the turn failed to send), the reply carries on from the sentence it was stopped at, and a failed send shows in the bar for a few seconds. The listening worker stamps its events with the turn they belong to, so a detector event still on its way when a turn is taken can't open an empty one. A conversation turn longer than two minutes is taken as it stands rather than ending the session. A session closes after 30 minutes without microphone audio, for example when left muted, and the bar says so.

`GET /api/audio/voice` gives the browser the socket address (`wss://<host>/voice` behind an HTTPS proxy). The service accepts at most two connections and 32 kB frames.

The browser posts recognized turns through the existing chat UI and route, with `spoken: true`. Teach keeps its selected model and lesson Markdown. Spoken chat replies are only heard, so they carry no Markdown and no quizzes, steps, diagrams or other blocks. Pressing Talk opens the chat's agent while the microphone starts, and it stays open between turns, so replies start sooner (see [agent engines](agent-engines.md#lifetime)). Spoken chat uses Haiku on Claude Code and the newest Luna, mini or Spark model on Codex, unless the chat is already on one of those, or the current provider's selection otherwise. `BLITZ_VOICE_MODEL` overrides the spoken chat model on the same provider. No extra provider account is required.

Growing replies pass through Markdown-safe piece boundaries into the existing priority speech queue and Web Audio player. Unread metadata can change as a lesson streams; changing already consumed text stops playback. Every piece is a whole sentence or block, the first included, because a cut mid-sentence makes the voice restart its intonation. A sentence over 360 characters is split at its clearest break: a semicolon, colon or dash, then a comma, and a word boundary only as a last resort. Code and other nonspoken blocks stay silent. Each piece ends with a natural pause: 0.25 s after a sentence, 0.12 s after a clause. The player schedules at most two pieces ahead and highlights exact prose matches in browsers supporting CSS Custom Highlight. Maths spoken as words may not have a matching visual highlight. Interrupted conversations include an estimate of the words actually heard, based on piece playback position.

Next owns the shared Parakeet Ultra, Whisper, Kokoro and Chatterbox processes, so dictation, voice mode and read aloud reuse the same loaded models within this app. The socket service owns only listening workers. This avoids a second synthesis queue or a second persistence path. Models unload after idle time; listening workers exit with their socket or parent process.

## Local logs and privacy

As requested, voice logging includes recognized words and reply text, plus detection, transcription, synthesis-request and playback timing records. Files are private to the OS user, in `~/Library/Application Support/Blitz/voice/turns.jsonl` (`BLITZ_VOICE_DIR` moves it, as a test host does; `BLITZ_DATA_DIR` doesn't). A 10 MiB log rotates to one previous file. Individual replies are bounded to keep socket messages small. Delete both files to clear diagnostics.

Raw recordings are kept in memory for at most one turn. The recognisers receive a private temporary file, removed after inference even if the caller cancels. The audio cache for read aloud has its own existing size and age limits. Logs and cached audio are local data, separate from the saved chat history.

## Tests

Automated coverage checks structured Markdown boundaries, audio scheduling and cancellation, resuming a stopped reply, and supervision of the voice service. `tests/voice-echo.test.ts` covers speech reported late and echoes that leave nothing behind; worker lifetimes and the echo check itself are tested in voice-engines. `tests/voice-lifecycle.test.ts` covers hidden-page startup, muting during transcription and empty dictation; `tests/voice-turn-taking.test.ts` covers dropped noise, held openers and interrupting only on words. Synthetic speech has been exercised through MLX Kokoro, Silero, Smart Turn and Whisper, and through browser dictation without sending a chat. Physical phone microphone quality, echo cancellation in a room, and perceived interruption latency require listening on the target device; synthetic tests do not establish those results.
