# Local speech

All speech runs on the computer hosting Blitz, in worker processes from the [voice-engines](https://github.com/agmada-asa/voice-engines) package that Next.js starts on demand.

| Model | Used for | Runs on |
| --- | --- | --- |
| [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) | Read aloud, podcasts, audiobooks | macOS and Linux |
| [Chatterbox Turbo](https://huggingface.co/ResembleAI/chatterbox-turbo) | The two [lifelike voices](#lifelike-voices) | Apple silicon Macs |
| [Parakeet Ultra](https://huggingface.co/FluidInference/parakeet-ultra-coreml) | Spoken questions and dictation | Apple silicon Macs |
| [Whisper large-v3-turbo](https://huggingface.co/openai/whisper-large-v3-turbo) | The same, when Parakeet Ultra isn't sure or isn't installed | Apple silicon Macs |

[Voice](voice.md) covers how dictation and voice mode use them.

## What shows where

`lib/server/speech-support.ts` says what the computer running Blitz can do, whichever device is showing it. Controls read it through `useSpeech` (`components/voice/speech-setup.tsx`) and leave themselves out where they can't work.

| Computer running Blitz | Read aloud, podcasts and audiobooks | Dictation, Talk and voice lessons |
| --- | --- | --- |
| Apple silicon Mac | Shown | Shown |
| Intel Mac, Linux | Shown | Hidden |
| Windows | Hidden, with the Listen tabs and **Settings › Audio** | Hidden |

The models need macOS 14 or later. On an older one the controls still show, and setup stops with that message.

Until the first answer arrives, controls show as they do on an Apple silicon Mac, so they don't shift the ones beside them. A new voice control should call `useSpeech`, check `speak` or `listen`, and start through `whenReady`, which offers the setup.

## Setup

Press any voice control and choose **Set up**. It needs no Python on the computer, and 7 GB of free space on an Apple silicon Mac or 2 GB elsewhere, which includes room to unpack. `POST /api/audio/setup` starts it and `lib/server/speech-setup.ts` does the work in the background:

1. Downloads a pinned build of [uv](https://docs.astral.sh/uv/) and checks its SHA-256.
2. uv installs its own Python 3.12 and an environment with the packages voice-engines lists. Packages released after the setup was last tested are ignored.
3. The finished environment replaces `venv` in the speech folder. Until then it's in a temporary folder, so a setup that stops early leaves speech as it was.
4. Downloads the models and loads each once. On Apple silicon that includes Whisper (1.6 GB).

`GET /api/audio/setup` says how far it has got. Setup is offered again when the packages voice-engines asks for change, or when the last setup stopped before every model had loaded (a `speech-unfinished` file marks that).

**Parakeet Ultra** installs in the background after that: a 600 MB download, then a few minutes building its worker, which needs Xcode's command line tools (`xcode-select --install`). Whisper does everything until it's ready, and for good on a Mac without those tools. It's kept, with the two small listening models, in `~/Library/Application Support/voice-engines`, shared with any other app that uses the package.

The speech folder is `~/Library/Application Support/Blitz/kokoro` on macOS and `~/.local/share/blitz/kokoro` on Linux. [Configuration](configuration.md#speech) has the variables that move it or pick another Python.

### With your own Python

Run `sh scripts/setup-kokoro.sh` after `npm ci`, with Python 3.10 to 3.13 installed. Debian and Ubuntu first need `sudo apt install python3-venv`. It installs the same pinned packages into an isolated environment in the speech folder. On macOS with Homebrew it also asks you to run `brew install espeak-ng`, for English phonemes.

## Kokoro

On Apple silicon the worker loads `mlx-community/Kokoro-82M-bf16` through MLX, from the Hugging Face cache. Elsewhere, or without MLX, it uses the ONNX model in the speech folder. The server warms the worker at startup only when the ONNX files are there, so an MLX install loads on the first request.

British voices get British pronunciations. The silence around each piece is cut to a natural pause: 0.05 seconds before, and 0.25 after a sentence or 0.12 after a clause.

Kokoro needs a few abbreviations respelt, such as `AI` as "eigh eye". Chatterbox reads them better as written, so text keeps its normal spelling until `textForVoice` (`lib/spoken-audio.ts`) spells it for the voice about to speak.

## Lifelike voices

Young and American (`young` and `american` in `lib/voices.ts`) are spoken by Chatterbox Turbo, in a worker of its own. They sound more like a person and take about five times as long as Kokoro: 2 to 3 seconds for ten seconds of speech on an M3 Pro. The worker uses about 1 GB of memory.

The model is about 0.7 GB, so setup leaves it out. Choosing one of the voices in **Settings › Audio** downloads it (`POST /api/audio/voices`, `lib/server/lifelike-voices.ts`), and needs 2 GB free. A `blitz-ready` file beside the model says the whole of it is there. If Blitz closes part way, or the cache is cleared, Settings offers it again.

Until it's there:

- Anything read aloud is in Heart. The speech route names the voice that spoke in `x-spoken-voice`, so the browser doesn't keep Heart's speech as the chosen voice's.
- A recording waits for the model, because recordings are kept. It waits before its script is written, so a failed download costs no AI use.
- After a failed download, read aloud waits ten minutes before starting another. Settings and recordings try at once.

Heart speaks for a lifelike voice that was chosen on another computer and can't run on this one.

## Workers

- **Starting** may take up to ten minutes, or 20 for Whisper, which covers a first download.
- **Each request** has two minutes, starting once the worker is ready. A timeout kills the worker, and the next request waits for it to exit before starting another. A failed request leaves it running, and is never retried by itself.
- **Idle** workers stop after ten minutes.
- **Ahead of need**: starting a voice conversation or voice lesson, turning on **Read replies aloud**, or a reply starting to be written while it's on begins loading Kokoro (`POST /api/audio/speech?warm=1`), so the first sentence doesn't wait for it. Opening a page doesn't, and nothing is loaded while a lifelike voice will speak or speech isn't set up.
- **Exit**: Node kills its workers as it exits, and each one checks its parent every second, in case the server was killed outright.
- **Threads**: numerical libraries get two, to keep heat down. That limits threads, not total CPU use.

After switching branches under `npm run dev`, restart the whole launcher so its servers use the same code.

## Read aloud

`POST /api/audio/speech` takes up to 12,000 characters, or 360 for a preparation request. Recordings split their text into short pieces and call `synthesizeToFile` for each.

**Starting quickly.** A reply is spoken a sentence at a time, in the pieces described in [voice](voice.md#how-a-reply-is-spoken). The newest chat reply has its first piece made ahead of time, 250 ms after it comes into view. Older replies and lesson sections prepare on hover or focus. What's prepared is exactly what playback asks for first (`openingPiece` in `lib/client/streaming-speech.ts`). Preparing never plays anything, sends nothing off the computer, and is dropped when the content or the learner moves on. Text that wasn't prepared or cached still has to be spoken first.

**Priority.** The queue serves playback first, then recordings, then preparation. The same text and voice share one synthesis. Work nobody wants any more is removed unless it has started, so playback can still wait for one recording piece to finish.

**Caches.** The browser keeps up to 24 recent sections, 8 MiB, for ten minutes. The disk cache holds 500 MiB, for seven days since last use. Its keys are hashes of the voice, its version and the text, so it stores no source text beside the audio.

A reply still being written, and voice mode, use the sentence-based pieces described in [voice](voice.md#how-a-reply-is-spoken).

## Speech to text

The voice service sends each finished stretch to `POST /api/audio/transcribe` as 16 kHz mono 16-bit WAV (`lib/speech-wav.ts`), so the server needs no audio decoder. `lib/server/speech-to-text.ts` tries Parakeet Ultra on the Neural Engine, then Whisper through `mlx_whisper`, dropping segments that look invented from silence. The worker gets a private temporary file, deleted straight after. Anywhere but an Apple silicon Mac, transcription is refused.
