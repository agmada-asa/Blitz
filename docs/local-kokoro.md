# Local speech

Read aloud, podcasts and audiobooks use [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) on the computer hosting Blitz, on macOS or Linux. Two [lifelike voices](#lifelike-voices), on Apple silicon Macs only, use [Chatterbox Turbo](https://huggingface.co/ResembleAI/chatterbox-turbo) instead. Spoken questions use Parakeet Ultra and Whisper, on Apple silicon Macs only. The [voice-engines](https://github.com/agmada-asa/voice-engines) package runs each model in a worker process that Next.js starts on demand. How voice mode and dictation use them is in [voice](voice.md).

## Setup

Press any voice control and choose **Set up**. It needs no Python on the computer. `POST /api/audio/setup` starts it, and `lib/server/speech-setup.ts` does the work in the background:

1. It downloads a pinned build of [uv](https://docs.astral.sh/uv/) and checks its SHA-256.
2. uv installs its own copy of Python 3.12 into `python` in the data directory, and makes an environment with the packages voice-engines lists. Packages released after the setup was last tested are ignored.
3. The finished environment replaces `venv` in the data directory. Until then it's in a temporary folder there, so a setup that stops early leaves speech as it was.
4. It downloads the models, for as long as that takes, and loads each once.

`GET /api/audio/setup` says how far it has got. An environment counts as set up when it holds the packages voice-engines asks for, at their versions, so one made for an older Blitz is offered setup again. So is one whose setup stopped before every model had loaded, which a `speech-unfinished` file in the data directory marks.

To use your own Python instead, run `sh scripts/setup-kokoro.sh` from the repository after `npm install`, with Python 3.10 to 3.13 installed (Debian and Ubuntu first need `sudo apt install python3-venv`). The script creates an isolated environment in the speech data directory and installs the pinned Python packages voice-engines lists; on Apple silicon these include `mlx-audio` for Kokoro and `mlx-whisper` for transcription. On macOS with Homebrew it also asks you to install `espeak-ng` (`brew install espeak-ng`) for English phonemes.

The data directory is `~/Library/Application Support/Blitz/kokoro` on macOS, or `~/.local/share/blitz/kokoro` on Linux (under `$XDG_DATA_HOME` when it is set). Set `BLITZ_KOKORO_DIR` to move it, and `BLITZ_KOKORO_PYTHON` to pick the interpreter; by default Blitz uses `venv/bin/python3` inside the data directory. With `BLITZ_KOKORO_PYTHON` set, Blitz takes it to be ready and never offers setup.

## What shows where

`lib/server/speech-support.ts` says what the computer running Blitz can do, whichever device is showing it. Voice controls read it through `useSpeech` in `components/voice/speech-setup.tsx`, and leave themselves out where they can't work.

| Computer running Blitz | Read aloud, podcasts and audiobooks | Dictation, Talk and voice lessons |
| --- | --- | --- |
| Apple silicon Mac (macOS 14 or later) | Shown | Shown |
| Intel Mac, Linux | Shown | Hidden |
| Windows | Hidden, with the Listen tabs and **Settings › Audio** | Hidden |

Until the first answer arrives, controls show as they do on an Apple silicon Mac, so they don't move the ones beside them on most computers. A new voice control should call `useSpeech`, check `speak` or `listen`, and start through `whenReady`, which offers the setup.

## Kokoro

On Apple silicon, the package's worker loads `mlx-community/Kokoro-82M-bf16` through MLX, which downloads it into the Hugging Face cache on first use. Elsewhere, or if MLX isn't installed, it uses the ONNX model and voice file, downloaded into the data directory on first use. Server startup warms the worker in the background only when the ONNX files are already there, so an MLX-only install loads on the first speech request instead. The worker runs a tiny inference before it reports ready, and shuts down after ten minutes without inference.

British voices get British pronunciations. The silence around each piece is cut to a natural pause: 0.05 s before, and 0.25 s after a sentence or 0.12 s after a clause. Podcasts and audiobooks are made of the same pieces, so they pause the same way.

## Lifelike voices

Young and American (`young` and `american` in `lib/voices.ts`) are spoken by Chatterbox Turbo, in a worker of its own. They sound more like a person than Kokoro and take about five times as long: 0.3 to 0.5 seconds for a short line on an M3 Pro, and 2 to 3 seconds for ten seconds of speech. The worker uses about 1 GB of memory, and shuts down after ten minutes without inference like Kokoro's.

The model is about 0.7 GB, so setup leaves it out. Choosing one of the voices in **Settings › Audio** downloads it: `POST /api/audio/voices` starts that, `GET` says how it's going, and `lib/server/lifelike-voices.ts` does it, leaving a `blitz-ready` file beside the model in Hugging Face's cache once the whole of it is there. It needs 2 GB free, since the database and uploads share the disk. If Blitz closes part way, or the cache is cleared, Settings offers it again and the next thing spoken in the voice starts it. After a failed download, reading aloud waits ten minutes before starting another; Settings and recordings try at once.

Until the model is there, anything read aloud is in Heart. The speech route names the voice that spoke in `x-spoken-voice`, so the browser doesn't keep Heart's speech as the chosen voice's. A recording waits for the model instead, because it's kept. It does that before its script is written, so a download that fails doesn't cost any AI use. On a computer that can't run the model the voices aren't offered, and Heart speaks for one that was chosen elsewhere.

Kokoro needs a few abbreviations respelt, such as `AI` as "eigh eye", and Chatterbox reads them better as written. So text keeps its normal spelling until `textForVoice` in `lib/spoken-audio.ts` spells it for the voice about to speak.

## CPU and worker lifetime

Numerical libraries get a two-thread limit before import. On the ONNX path, inference also uses two threads, sequential operator execution and no thread-pool spinning. These reduce CPU use and power; they are thread limits, not a cap on total CPU usage.

Startup has a ten-minute deadline, including any first-use model download. Each inference has a two-minute deadline, beginning after the worker is ready. A timeout rejects the caller and kills the worker; one failed request leaves it running. The next request waits for the old process to exit before starting another, preventing overlapping replacement workers. A later request can start a fresh worker; a failed inference is never retried automatically. Idle shutdown does not interrupt an active inference.

Node force-kills owned speech processes on exit. Python also checks its parent every second and exits if the owning server disappears, covering abrupt server termination that bypasses Node exit hooks. After switching Git branches, stop and restart the full `npm run dev` launcher so its servers use the same checkout (the background server runs from its own releases and is unaffected); stopping one supervised server alone causes the launcher to restart it.

The speech route (`POST /api/audio/speech`) accepts up to 12,000 characters per request, and 120 for a preparation request. Audiobook and podcast jobs split their text into short pieces and call `synthesizeToFile` for each.

## Read aloud latency

Chat and Learn share a browser player and the local speech queue. Read aloud uses an opening of at most 120 characters, another short section, then sections of at most 360 characters. It splits at sentence or word boundaries and preserves Unicode characters. Web Audio schedules adjacent sections on the same clock with at most two decoded sections buffered ahead. The audio context resumes directly from the playback click so delayed synthesis does not lose browser user activation.

Only the visible current lesson or latest completed chat reply prepares an opening automatically, after a 250 ms delay. Hover and keyboard focus prepare older replies on demand. Preparation waits for saved voice settings, sends only the opening to the local host, and never plays audio. One speculative request is active per browser; changing content, leaving a control, or starting playback cancels obsolete preparation. The browser keeps up to 24 recent sections within an 8 MiB limit for ten minutes. Voice changes use separate cache keys and stop existing playback.

The server queue gives active playback priority over audiobook and podcast recording sections, then speculative preparation. Matching text and voice requests share synthesis, and a playback request promotes matching pending preparation. Cancelling one consumer leaves other consumers intact. Cancelling all consumers removes unstarted work; an inference already running finishes and can populate the cache. This avoids killing the shared model or interrupting a recording job. A playback request can therefore still wait for one recording section already in progress.

Generated read aloud WAVs remain in a private disk cache capped at 500 MiB and seven days without access. Cache keys contain hashes of voice, text and the voice's version, so a change to how it sounds takes effect at once; the cache does not save source text. Disk eviction runs after generation without delaying the response. Fresh text still needs inference time; near-instant playback depends on its opening being prepared or cached. Full audiobook and podcast playback still begins after script preparation, recording, and final assembly complete.

## Speech to text

`lib/server/speech-to-text.ts` transcribes with Parakeet Ultra on the Neural Engine, and with Whisper when Parakeet Ultra isn't sure or isn't installed (see [voice](voice.md#runtime)). Whisper runs through `mlx_whisper` in the same Python environment as Kokoro, using `mlx-community/whisper-large-v3-turbo` unless `BLITZ_WHISPER_MODEL` names another, and drops segments that look invented from silence. It needs an Apple silicon Mac; elsewhere transcription is refused and the rest of Blitz works as usual.

The voice service sends each finished stretch of speech to `POST /api/audio/transcribe` as 16 kHz mono 16-bit PCM WAV (the format in `lib/speech-wav.ts`), so the server needs no audio decoder. The worker gets a private temporary file that is deleted straight after, even if the caller has gone. Nothing leaves the computer.

The first use downloads the models, so Whisper's startup is allowed 20 minutes. Each transcription has a deadline, and the workers stay loaded for ten idle minutes. macOS asks for microphone access the first time.
